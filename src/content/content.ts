// Content script entry. Runs in every frame: checks the page for private signals, asks the service
// worker for the verdict, then names unnamed controls and keeps them named as the page changes.

import { domPrivacy } from "../rules/privacy";
import { chromeStore, LabelCache } from "../shared/cache";
import {
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_SITE_SETTINGS,
  SETTINGS_KEY,
  siteKey,
  type GlobalSettings,
  type LabelResponse,
  type Message,
  type PageVerdict,
  type SiteSettings,
} from "../shared/contracts";
import { isOurs } from "./inject";
import { Namer } from "./namer";
import { serveNames } from "./names";
import { clearTags, drawTags } from "./tags";

interface ReportReply {
  verdict: PageVerdict;
  settings: GlobalSettings;
  site: SiteSettings;
}

const send = <T>(msg: Message): Promise<T> => chrome.runtime.sendMessage(msg) as Promise<T>;

/** The focused element, looking through open shadow roots. */
function deepActiveElement(doc: Document): Element | null {
  let el: Element | null = doc.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

let namer: Namer | null = null;
let settings: GlobalSettings = DEFAULT_GLOBAL_SETTINGS;
let tagTimer: ReturnType<typeof setInterval> | null = null;

function syncTags(): void {
  if (tagTimer) clearInterval(tagTimer);
  tagTimer = null;
  clearTags();
  if (!settings.showTags || !namer || window !== window.top) return;
  drawTags(document);
  // The tags redraw themselves on scroll, resize and new names. This slow timer is the safety net for
  // layout changes nothing reports, like a menu that slides open over a named control.
  tagTimer = setInterval(() => drawTags(document), 1000);
}

async function start(): Promise<void> {
  const dom = domPrivacy(document);
  let reply: ReportReply;
  try {
    reply = await send<ReportReply>({ type: "page-report", domPrivate: dom.isPrivate, domReason: dom.reason });
  } catch (err) {
    console.warn("[Sayable] service worker not reachable", err);
    return;
  }
  settings = reply.settings;
  // Off for every site (the options page) or off for this site (the popup): nothing is named.
  if (settings.enabled === false || !reply.site.enabled) return;

  const isTop = window === window.top;
  namer = new Namer(document, {
    origin: location.origin,
    host: location.hostname,
    isTop,
    verdict: reply.verdict,
    settings,
    cache: new LabelCache(chromeStore(), reply.verdict.promptVersion),
    scan: { checkLayout: true },
    requestLabels: (request) => send<LabelResponse>({ type: "label-request", request }),
    report: (counts, unnamed, pending) => void send({ type: "labels-applied", counts, unnamed, pending }).catch(() => {}),
    notifyPrivate: (reason) => send<void>({ type: "privacy-signal", reason }),
  });
  await namer.start();
  syncTags();
}

function stop(): void {
  namer?.stop();
  namer = null;
  syncTags();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const site = changes[siteKey(location.hostname)];
  if (site) {
    const next = { ...DEFAULT_SITE_SETTINGS, ...(site.newValue as Partial<SiteSettings> | undefined) };
    const prev = { ...DEFAULT_SITE_SETTINGS, ...(site.oldValue as Partial<SiteSettings> | undefined) };
    // Rule 6: off means every name is removed right away. Privacy changes restart with the new verdict.
    if (!next.enabled) stop();
    else if (!namer || next.keepOnDevice !== prev.keepOnDevice) {
      stop();
      void start();
    }
  }
  const global = changes[SETTINGS_KEY];
  if (global) {
    const wasOn = settings.enabled !== false;
    settings = { ...DEFAULT_GLOBAL_SETTINGS, ...(global.newValue as Partial<GlobalSettings> | undefined) };
    const isOn = settings.enabled !== false;
    // The switch for every site: off removes every name right away, on names the page again.
    if (wasOn && !isOn) stop();
    else if (!wasOn && isOn && !namer) void start();
    else syncTags();
  }
});

chrome.runtime.onMessage.addListener((msg: Message) => {
  if (msg.type !== "rename-focused" || !namer || window !== window.top) return;
  const el = deepActiveElement(document);
  if (!el || el === document.body) return;
  const current = el.getAttribute("aria-label") ?? "";
  const ours = isOurs(el);
  const ask = ours
    ? "Name this control. Your name stays on this computer and always wins. Clear the box to remove Sayable's name."
    : "Name this control. Your name stays on this computer and always wins.";
  const label = window.prompt(ask, current);
  if (label === null) return; // Cancel
  if (label.trim()) void namer.rename(el, label.trim().slice(0, 40));
  else if (ours) void namer.markWrong(el);
});

// The popup's list of names. Only the top frame answers, so the popup gets exactly one reply.
if (window === window.top) serveNames(document, location.origin);
void start();
