// "Try it, no install": the hosted demo pages load this bundle (test-site/tryit.js, built by scripts/build.mjs)
// and a switch runs the same naming engine in the page itself, with no extension. What the extension splits
// across the content script, service worker and offscreen document runs here in one place:
//
//   - the page verdict: the same five privacy rules (classifyPage), from this page's DOM and URL;
//   - the Namer (steps 0-2 and the batches), with an in-memory cache that is gone when the page closes;
//   - the ladder (labelBatch): Gemini Nano if this Chrome has it, then the cloud on a public page only.
//
// Private pages (the bank and form demos, or any localhost page) stay rules and on-device only, and Remote
// Config is not even fetched for them. Step 4 image crops need the extension's tab screenshot, so in the page
// the model steps use text only.
//
// App Check: reCAPTCHA Enterprise on the hosted origin. On localhost the extension's debug provider is used,
// which in a release build installs nothing (the page is private there anyway, so no cloud call is made).
//
// Page API, used by the demo pages' switch:
//   window.SayableTryIt.start(): Promise<void>, .stop(): void, .running: boolean
//   a "sayable-tryit" CustomEvent on window, detail TryItStatus, whenever the state or the counts change.

import { getAuth, signInAnonymously } from "firebase/auth";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import type { FirebaseApp } from "firebase/app";
import { classifyPage, domPrivacy } from "../rules/privacy";
import { LabelCache, memoryStore } from "../shared/cache";
import {
  DEFAULT_GLOBAL_SETTINGS,
  RC_DEFAULTS,
  type LabelSource,
  type PageVerdict,
  type RemoteConfigValues,
} from "../shared/contracts";
import { Namer } from "../content/namer";
import type { ScanOptions } from "../content/scan";
import {
  installDebugAppCheck,
  isCloudConfigured,
  labelBatch,
  loadRemoteConfigValues,
  setAppCheckInstaller,
  useSharedStore,
  voteShared,
} from "../offscreen/ai";
import { firestoreStore } from "../offscreen/shared-store";
import { pageVerdict } from "../sw/state";

/** The sayable-hybrid reCAPTCHA Enterprise site key (public by design; allowed on the hosted domains). */
export const RECAPTCHA_SITE_KEY = "6Lf_HTkuAAAAADAIyAQ43gNpE7atoYm9Q4wFZ8k9";
const HOSTED = /(^|\.)sayable-hybrid\.(web\.app|firebaseapp\.com)$/;

export type TryItState = "loading" | "on" | "off" | "error";
export interface TryItStatus {
  state: TryItState;
  counts: Record<LabelSource, number>;
  unnamed: number;
  /** Why this page stays on the device, in plain words; empty on a public page. */
  privateReason: string;
}

export interface TryIt {
  start(): Promise<void>;
  stop(): void;
  readonly running: boolean;
}

/** How the page's Firebase app proves it is the real site: reCAPTCHA on the hosted origin, else debug. */
export function appCheckFor(host: string): (app: FirebaseApp) => void {
  if (!HOSTED.test(host)) return installDebugAppCheck;
  return (app) => {
    initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY), isTokenAutoRefreshEnabled: true });
  };
}

/** The page's verdict. Remote Config is fetched only once the DOM and URL already say public. */
export async function verdictFor(doc: Document, url: string, loadRc: () => Promise<RemoteConfigValues>): Promise<PageVerdict> {
  const dom = domPrivacy(doc);
  const first = classifyPage({ url, dom, keepOnDevice: false, incognito: false });
  // Without a Firebase config labelBatch stays on the device whatever the verdict says.
  if (first.isPrivate || !isCloudConfigured()) return pageVerdict(first, DEFAULT_GLOBAL_SETTINGS, RC_DEFAULTS);
  const rc = await loadRc();
  const privacy = classifyPage({ url, dom: domPrivacy(doc), keepOnDevice: false, incognito: false, extraHosts: rc.extra_private_hosts });
  return pageVerdict(privacy, DEFAULT_GLOBAL_SETTINGS, rc);
}

let wired = false;
/** Firebase pieces the extension sets up in its offscreen document: App Check and the shared-name store. */
function wireFirebase(win: Window): void {
  if (wired) return;
  wired = true;
  setAppCheckInstaller(appCheckFor(win.location.hostname));
  useSharedStore((app) =>
    firestoreStore(app, async () => {
      const auth = getAuth(app);
      await auth.authStateReady();
      return auth.currentUser?.uid ?? (await signInAnonymously(auth)).user.uid;
    }),
  );
}

/** `scan` is only for tests: jsdom has no layout, so they turn the visibility check off. */
export function createTryIt(win: Window = window, scan: ScanOptions = { checkLayout: true }): TryIt {
  const doc = win.document;
  let namer: Namer | null = null;
  let generation = 0;
  let status: TryItStatus = { state: "off", counts: { rule: 0, device: 0, cloud: 0, cache: 0, user: 0, shared: 0 }, unnamed: 0, privateReason: "" };

  const emit = (next: Partial<TryItStatus>) => {
    status = { ...status, ...next };
    win.dispatchEvent(new (win as Window & typeof globalThis).CustomEvent<TryItStatus>("sayable-tryit", { detail: status }));
  };

  return {
    get running() {
      return namer !== null;
    },
    async start() {
      if (namer) return;
      const gen = ++generation;
      emit({ state: "loading" });
      try {
        wireFirebase(win);
        const verdict = await verdictFor(doc, win.location.href, loadRemoteConfigValues);
        if (gen !== generation) return; // stopped while loading
        // Only ever gets stricter, like the service worker's record of the frame.
        let isPrivate = verdict.isPrivate;
        const origin = win.location.origin;
        const n = new Namer(doc, {
          origin,
          host: win.location.hostname,
          isTop: false, // no tab screenshot in the page, so no crops: text-only model steps
          verdict,
          settings: DEFAULT_GLOBAL_SETTINGS,
          cache: new LabelCache(memoryStore(), verdict.promptVersion),
          scan,
          requestLabels: (request) => {
            const priv = isPrivate || request.isPrivate === true;
            // The origin is this page's own, never one the request carries.
            return labelBatch({ ...request, isPrivate: priv, cloudAllowed: !priv && verdict.cloudAllowed && request.cloudAllowed === true, origin });
          },
          report: (counts, unnamed) => emit({ counts, unnamed }),
          notifyPrivate: async (reason) => {
            isPrivate = true;
            emit({ privateReason: reason });
          },
          voteWrong: (sig) => {
            if (!isPrivate) void voteShared(origin, sig, "wrong").catch(() => {});
          },
        });
        namer = n;
        emit({ state: "on", privateReason: verdict.isPrivate ? verdict.reason : "" });
        await n.start();
      } catch (err) {
        console.warn("[Sayable] Try it could not start", err);
        namer?.stop();
        namer = null;
        emit({ state: "error" });
      }
    },
    stop() {
      generation++;
      namer?.stop();
      namer = null;
      emit({ state: "off" });
    },
  };
}

declare global {
  interface Window {
    SayableTryIt?: TryIt;
  }
}

if (typeof window !== "undefined" && !window.SayableTryIt) window.SayableTryIt = createTryIt(window);
