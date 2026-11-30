// The content-script side of the ladder: step 0 (local cache), step 1 (already named), step 2 (rules),
// then batches for steps 3-5, plus the MutationObserver that keeps names right on single-page apps.

import type { CacheEntry, LabelCache } from "../shared/cache";
import { signatureOf } from "../shared/cache";
import type {
  ControlContext,
  GlobalSettings,
  LabelRequest,
  LabelResponse,
  LabelSource,
  PageVerdict,
} from "../shared/contracts";
import { meetsFloor } from "../shared/labels";
import { nameByRules } from "../rules/ladder-rules";
import { domPrivacy, elementPrivacy, type PrivacyVerdict } from "../rules/privacy";
import { buildContext, signatureParts } from "./context";
import { applyName, BN_ATTR, isOurs, removeAll, removeName } from "./inject";
import { findUnnamed, hasAuthorName, isTarget, type ScanOptions } from "./scan";

export interface NamerDeps {
  origin: string;
  host: string;
  isTop: boolean;
  verdict: PageVerdict;
  settings: GlobalSettings;
  cache: LabelCache;
  scan: ScanOptions;
  requestLabels: (req: LabelRequest) => Promise<LabelResponse>;
  /** `pending`: controls taken for naming that have no answer yet (the model is still working on them). */
  report: (counts: Record<LabelSource, number>, unnamed: number, pending: number) => void;
  /**
   * Called once, the first time a private signal shows up after load. No label request is sent
   * until it settles, so the service worker always hears about it first.
   */
  notifyPrivate: (reason: string) => Promise<void>;
  /**
   * "Wrong" on a public page: one vote against the name in the shared cache. Never called on a private page,
   * and the service worker checks again before anything leaves the device.
   */
  voteWrong?: (sig: string) => void;
}

/** Wait this long after the last DOM change before naming, so a burst of re-renders is handled once. */
const DEBOUNCE_MS = 300;
/** At most this many controls per pass, so a huge page never blocks the main thread for long. */
const MAX_PER_PASS = 50;

const emptyCounts = (): Record<LabelSource, number> => ({ rule: 0, device: 0, cloud: 0, cache: 0, user: 0, shared: 0 });

export class Namer {
  readonly counts = emptyCounts();
  unnamed = 0;
  /** Controls in the current batch that are neither named nor given up on yet. */
  inFlight = 0;
  private readonly handled = new WeakSet<Element>();
  private readonly signatures = new WeakMap<Element, string>();
  private pending = new Set<Element>();
  private observer: MutationObserver | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> = Promise.resolve();
  /** Starts as the service worker's verdict; only ever gets stricter. */
  private verdict: PageVerdict;
  /** Settles once the service worker has heard about a late private signal. */
  private privacyNotice: Promise<void> = Promise.resolve();

  constructor(
    private readonly doc: Document,
    private readonly deps: NamerDeps,
  ) {
    this.verdict = deps.verdict;
  }

  get isPrivate(): boolean {
    return this.verdict.isPrivate;
  }

  /** Turns this frame private for good. Later label requests wait for the service worker to hear it. */
  private goPrivate(v: PrivacyVerdict | null): void {
    if (!v?.isPrivate || this.verdict.isPrivate) return;
    this.verdict = { ...this.verdict, isPrivate: true, reason: v.reason, cloudAllowed: false };
    this.privacyNotice = this.deps.notifyPrivate(v.reason).catch((err: unknown) => {
      console.warn("[Sayable] could not report a private signal", err);
    });
  }

  /** Re-checks the whole frame, shadow roots and same-origin frames included, while it is still public. */
  private recheckPrivacy(root: ParentNode = this.doc): void {
    if (!this.verdict.isPrivate) this.goPrivate(domPrivacy(root));
  }

  /** Names everything currently on the page, then watches for changes. */
  async start(): Promise<void> {
    await this.pass(this.doc);
    this.observe();
  }

  /** Rule 6: removes every name right away and stops watching. */
  stop(): number {
    this.observer?.disconnect();
    this.observer = null;
    if (this.timer) clearTimeout(this.timer);
    return removeAll(this.doc);
  }

  /** One pass: up to MAX_PER_PASS unnamed controls; schedules another pass if more are left. */
  pass(root: ParentNode): Promise<void> {
    this.running = this.running.then(async () => {
      const found = findUnnamed(root, this.deps.scan).filter((el) => !this.handled.has(el));
      const batch = found.slice(0, MAX_PER_PASS);
      batch.forEach((el) => this.handled.add(el));
      this.inFlight = batch.length;
      await this.nameAll(batch);
      this.inFlight = 0;
      this.sendReport();
      if (found.length > MAX_PER_PASS) this.schedule(root);
    });
    return this.running;
  }

  private sendReport(): void {
    this.deps.report({ ...this.counts }, this.unnamed, this.inFlight);
  }

  private async signatureFor(el: Element): Promise<string> {
    const known = this.signatures.get(el);
    if (known) return known;
    const sig = await signatureOf(signatureParts(el, this.deps.origin));
    this.signatures.set(el, sig);
    return sig;
  }

  private apply(el: Element, label: string, source: LabelSource): void {
    if (applyName(el, label, source, { suggestedInName: this.deps.settings.suggestedInName })) this.counts[source]++;
  }

  private async nameAll(els: Element[]): Promise<void> {
    if (els.length === 0) return;
    const sigs = await Promise.all(els.map((el) => this.signatureFor(el)));
    const cached = await this.deps.cache.getMany(sigs);
    const floor = this.verdict.minConfidence;
    const forModel: Array<{ el: Element; sig: string }> = [];

    els.forEach((el, i) => {
      const sig = sigs[i]!;
      const hit: CacheEntry | undefined = cached.get(sig);
      if (hit?.wrong) return; // The user said our name was wrong: leave this control alone.
      if (hit && (hit.source === "user" || meetsFloor(hit, floor))) {
        this.apply(el, hit.label, hit.source === "user" ? "user" : "cache");
        return;
      }
      const rule = nameByRules(el);
      if (rule && meetsFloor(rule, floor)) {
        this.apply(el, rule.label, "rule");
        void this.deps.cache.put(sig, { label: rule.label, confidence: rule.confidence, source: "rule" });
        return;
      }
      forModel.push({ el, sig });
    });
    this.inFlight = forModel.length;
    // The model can take many seconds, so the popup hears about the cache and rule names (and what is
    // still being worked on) now, not after the last answer.
    if (forModel.length > 0) this.sendReport();

    const size = Math.max(1, Math.min(8, this.verdict.batchSize));
    for (let i = 0; i < forModel.length; i += size) {
      await this.askModel(forModel.slice(i, i + size));
    }
  }

  private async askModel(items: Array<{ el: Element; sig: string }>): Promise<void> {
    // The observer cannot see inside shadow roots, so check the whole frame again before anything leaves it.
    this.recheckPrivacy();
    await this.privacyNotice;
    const view = this.doc.defaultView;
    const controls: ControlContext[] = items.map(({ el, sig }, i) => {
      const ctx = buildContext(el, `c${i + 1}`);
      // Keys the shared cache on public pages. The offscreen document never puts it in a prompt.
      ctx.sig = sig;
      // Step 4 crops come from captureVisibleTab, which only sees the top frame's viewport.
      if (this.deps.isTop && view) {
        const r = el.getBoundingClientRect();
        const inView = r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < view.innerHeight && r.left < view.innerWidth;
        if (inView) ctx.rect = { x: r.left, y: r.top, width: r.width, height: r.height };
      }
      return ctx;
    });
    const request: LabelRequest = {
      host: this.deps.host,
      pageTitle: this.doc.title,
      isPrivate: this.verdict.isPrivate,
      cloudAllowed: this.verdict.cloudAllowed,
      dpr: view?.devicePixelRatio ?? 1,
      controls,
    };
    let response: LabelResponse;
    try {
      response = await this.deps.requestLabels(request);
    } catch (err) {
      console.warn("[Sayable] naming request failed", err);
      response = { labels: [] };
    }
    items.forEach(({ el, sig }, i) => {
      const result = response.labels.find((l) => l.id === `c${i + 1}`);
      if (result && meetsFloor(result, this.verdict.minConfidence) && !hasAuthorName(el)) {
        this.apply(el, result.label, result.source);
        void this.deps.cache.put(sig, { label: result.label, confidence: result.confidence, source: result.source });
      } else {
        this.unnamed++;
      }
      if (this.inFlight > 0) this.inFlight--;
    });
  }

  /** Records a name the user typed. It always wins and never expires. */
  async rename(el: Element, label: string): Promise<boolean> {
    if (hasAuthorName(el) && !isOurs(el)) return false;
    const sig = await this.signatureFor(el);
    removeName(el);
    this.apply(el, label, "user");
    await this.deps.cache.setUserName(sig, label, this.deps.host);
    this.sendReport();
    return true;
  }

  /** "Wrong": removes our name and never names this control again. */
  async markWrong(el: Element): Promise<void> {
    const sig = await this.signatureFor(el);
    removeName(el);
    await this.deps.cache.markWrong(sig);
    if (!this.verdict.isPrivate) this.deps.voteWrong?.(sig);
  }

  // ------------------------------------------------------------- watching the page

  private observe(): void {
    const view = this.doc.defaultView;
    if (!view) return;
    this.observer = new view.MutationObserver((records) => this.onMutations(records));
    this.observer.observe(this.doc, {
      subtree: true,
      childList: true,
      attributes: true,
      // "type" and "autocomplete" so a field turned into a password or card field is seen.
      attributeFilter: ["aria-label", "aria-labelledby", "title", "class", "hidden", "type", "autocomplete"],
    });
  }

  /** Exposed for tests: handles mutation records exactly as the observer would. */
  onMutations(records: MutationRecord[]): void {
    // Privacy first, before any naming work is queued: a late password or card field turns the frame private.
    for (const r of records) {
      if (this.verdict.isPrivate) break;
      if (r.type === "childList") {
        r.addedNodes.forEach((n) => {
          if (n.nodeType === 1) this.recheckPrivacy(n as Element);
        });
      } else if (r.target.nodeType === 1) {
        this.goPrivate(elementPrivacy(r.target as Element));
      }
    }
    for (const r of records) {
      const target = r.target as Element;
      // Rule 3: if the site names a control we named, remove ours. The site wins.
      const ours = target.nodeType === 1 ? target.closest(`[${BN_ATTR}]`) : target.parentElement?.closest(`[${BN_ATTR}]`);
      if (ours && hasAuthorName(ours)) {
        const source = ours.getAttribute(BN_ATTR) as LabelSource;
        removeName(ours);
        if (this.counts[source] > 0) this.counts[source]--;
        continue;
      }
      if (r.type === "childList") {
        r.addedNodes.forEach((n) => {
          if (n.nodeType === 1) this.pending.add(n as Element);
        });
      } else if (r.type === "attributes" && target.nodeType === 1 && isTarget(target) && !isOurs(target)) {
        this.handled.delete(target);
        this.pending.add(target.parentElement ?? target);
      }
    }
    if (this.pending.size) this.schedule();
  }

  private schedule(root?: ParentNode): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const view = this.doc.defaultView as (Window & { requestIdleCallback?: (cb: () => void) => void }) | null;
      const run = () => {
        const roots = root ? [root] : [...this.pending];
        this.pending = new Set();
        for (const r of roots) if ((r as Node).isConnected !== false) void this.pass(r);
      };
      if (view?.requestIdleCallback) view.requestIdleCallback(run);
      else run();
    }, DEBOUNCE_MS);
  }
}
