// Service worker: the router. Decides privacy for every frame, enforces it on every request,
// owns the offscreen document (where the models run), and keeps per-tab counts for the popup.

import { chromeStore, LabelCache } from "./shared/cache";
import {
  CLOUD_LOG_KEY,
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_SITE_SETTINGS,
  PROMPT_VERSION,
  RC_DEFAULTS,
  RC_KEY,
  SETTINGS_KEY,
  siteKey,
  type CloudLogEntry,
  type GlobalSettings,
  type LabelResponse,
  type Message,
  type RemoteConfigValues,
  type SiteSettings,
} from "./shared/contracts";
import { PUBLIC, REASONS, stricter, type PrivacyVerdict } from "./rules/privacy";
import {
  appendCloudLog,
  currentRecord,
  enforceRequest,
  originOf,
  voteAllowed,
  frameVerdict,
  hostOf,
  markPrivate,
  newTab,
  pageKey,
  pageVerdict,
  recordCounts,
  recordFrame,
  recordResponse,
  tabState,
  wholeTabPublic,
  type FrameRecord,
  type TabRecord,
} from "./sw/state";

// ------------------------------------------------------------------ storage helpers

async function getLocal<T>(key: string, fallback: T): Promise<T> {
  const got = await chrome.storage.local.get(key);
  return { ...fallback, ...(got[key] as Partial<T> | undefined) } as T;
}

const globalSettings = () => getLocal<GlobalSettings>(SETTINGS_KEY, DEFAULT_GLOBAL_SETTINGS);
const siteSettings = (host: string) => getLocal<SiteSettings>(siteKey(host), DEFAULT_SITE_SETTINGS);
const rcValues = () => getLocal<RemoteConfigValues>(RC_KEY, RC_DEFAULTS);

// Tab records live in storage.session so they survive the service worker going to sleep.
const tabKey = (tabId: number) => `tab:${tabId}`;
const frameKey = (tabId: number, frameId: number) => `frame:${tabId}:${frameId}`;

/** The tab's record for the page it shows now; a new page starts fresh. */
async function loadTab(tabId: number, url: string | undefined): Promise<TabRecord> {
  const got = await chrome.storage.session.get(tabKey(tabId));
  const tab = got[tabKey(tabId)] as TabRecord | undefined;
  return tab && tab.url === pageKey(url) ? tab : newTab(url ?? "");
}

const saveTab = (tabId: number, tab: TabRecord) => chrome.storage.session.set({ [tabKey(tabId)]: tab });

// Serialize updates per tab so concurrent frame messages do not overwrite each other.
const tabLocks = new Map<number, Promise<unknown>>();
function updateTab(tabId: number, url: string | undefined, fn: (t: TabRecord) => TabRecord): Promise<TabRecord> {
  return withTabLock(tabId, async () => {
    const tab = fn(await loadTab(tabId, url));
    await saveTab(tabId, tab);
    return tab;
  });
}

function withTabLock<T>(tabId: number, fn: () => Promise<T>): Promise<T> {
  const prev = tabLocks.get(tabId) ?? Promise.resolve();
  const next = prev.then(fn);
  tabLocks.set(tabId, next.catch(() => {}));
  return next;
}

async function loadFrame(tabId: number, frameId: number, frameUrl: string | undefined): Promise<FrameRecord | undefined> {
  const got = await chrome.storage.session.get(frameKey(tabId, frameId));
  return currentRecord(got[frameKey(tabId, frameId)] as FrameRecord | undefined, frameUrl);
}

/**
 * Crops from a screenshot may reach the cloud only if every frame in the tab is public by the service
 * worker's own records. Any frame it cannot account for keeps the crops on the device.
 */
async function tabIsWhollyPublic(tabId: number): Promise<boolean> {
  try {
    const frames = await chrome.webNavigation.getAllFrames({ tabId });
    if (!frames?.length) return false;
    const records = new Map<number, FrameRecord | undefined>();
    await Promise.all(frames.map(async (f) => records.set(f.frameId, await loadFrame(tabId, f.frameId, f.url))));
    return wholeTabPublic(frames, records);
  } catch (err) {
    console.info("[Sayable] could not list frames; screenshot crops stay on the device", err);
    return false;
  }
}

async function clearTab(tabId: number): Promise<void> {
  const all = await chrome.storage.session.get(null);
  const keys = Object.keys(all).filter((k) => k === tabKey(tabId) || k.startsWith(`frame:${tabId}:`));
  if (keys.length) await chrome.storage.session.remove(keys);
}

// ------------------------------------------------------------------ offscreen document

let creating: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  const url = chrome.runtime.getURL("offscreen.html");
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  });
  if (existing.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: "offscreen.html",
      reasons: [chrome.offscreen.Reason.DOM_PARSER],
      justification: "Runs the on-device model and the Firebase AI Logic SDK, which need a window.",
    })
    .finally(() => {
      creating = null;
    });
  await creating;
}

// ------------------------------------------------------------------ handlers

async function onPageReport(msg: Extract<Message, { type: "page-report" }>, sender: chrome.runtime.MessageSender) {
  const tab = sender.tab;
  const frameId = sender.frameId ?? 0;
  const frameUrl = sender.url ?? "";
  const topUrl = tab?.url ?? frameUrl;
  const [settings, rc, site, topSite] = await Promise.all([
    globalSettings(),
    rcValues(),
    siteSettings(hostOf(frameUrl)),
    siteSettings(hostOf(topUrl)),
  ]);
  const reported: PrivacyVerdict = { isPrivate: msg.domPrivate === true, reason: String(msg.domReason ?? "") };
  const build = (dom: PrivacyVerdict) => {
    const privacy = frameVerdict(
      { frameUrl, topUrl, isTop: frameId === 0, domPrivate: dom.isPrivate, domReason: dom.reason, incognito: !!tab?.incognito },
      site,
      topSite,
      rc,
    );
    return { privacy, verdict: pageVerdict(privacy, settings, rc) };
  };
  let { privacy, verdict } = build(reported);
  if (tab?.id !== undefined) {
    const tabId = tab.id;
    // A page that showed a private signal stays private until it navigates, even if it reports in again.
    await withTabLock(tabId, async () => {
      const prev = await loadFrame(tabId, frameId, frameUrl);
      const dom = stricter(prev?.dom ?? PUBLIC, reported);
      ({ privacy, verdict } = build(dom));
      await chrome.storage.session.set({ [frameKey(tabId, frameId)]: { url: pageKey(frameUrl), dom, verdict } satisfies FrameRecord });
    });
    await updateTab(tabId, topUrl, (t) => recordFrame(t, privacy));
  }
  // An iframe inherits the top page's on/off switch too.
  return { verdict, settings, site: { ...site, enabled: site.enabled && topSite.enabled } };
}

/** A private signal that appeared after load. It can only make the frame stricter, so it is always accepted. */
async function onPrivacySignal(msg: Extract<Message, { type: "privacy-signal" }>, sender: chrome.runtime.MessageSender) {
  const tab = sender.tab;
  if (tab?.id === undefined) return;
  const tabId = tab.id;
  const frameId = sender.frameId ?? 0;
  const frameUrl = sender.url ?? "";
  const reason = typeof msg.reason === "string" && msg.reason ? msg.reason.slice(0, 200) : REASONS.unknown;
  await withTabLock(tabId, async () => {
    const got = await chrome.storage.session.get(frameKey(tabId, frameId));
    const rec = markPrivate(got[frameKey(tabId, frameId)] as FrameRecord | undefined, frameUrl, reason);
    await chrome.storage.session.set({ [frameKey(tabId, frameId)]: rec });
  });
  await updateTab(tabId, tab.url, (t) => recordFrame(t, { isPrivate: true, reason }));
}

/** True while `tab` is still the active tab of its window and still shows the same page. */
async function stillActive(tab: chrome.tabs.Tab): Promise<boolean> {
  try {
    const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    return !!active && active.id === tab.id && pageKey(active.url) === pageKey(tab.url);
  } catch {
    return false;
  }
}

/**
 * captureVisibleTab shoots whatever tab is in front, so the screenshot is kept only if the asking tab
 * was in front, on the same page, both before and after the capture.
 */
async function captureTab(tab: chrome.tabs.Tab): Promise<string | undefined> {
  if (!(await stillActive(tab))) return undefined;
  const shot = await capture(tab.windowId);
  if (!shot || !(await stillActive(tab))) return undefined;
  return shot;
}

async function capture(windowId: number): Promise<string | undefined> {
  try {
    return await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
  } catch (err) {
    // Fails on some pages (for example the Web Store) and when the tab is in the background. Text-only is fine.
    console.info("[Sayable] screenshot not available; naming from text only", err);
    return undefined;
  }
}

async function onLabelRequest(msg: Extract<Message, { type: "label-request" }>, sender: chrome.runtime.MessageSender) {
  const tab = sender.tab;
  if (tab?.id === undefined) return { labels: [] };
  const tabId = tab.id;
  const frameId = sender.frameId ?? 0;
  // The request's own privacy flags are never trusted: this frame's record decides.
  // The origin comes from the sender's URL, never from the page, so a frame cannot key another site's names.
  const origin = originOf(sender.url);
  const enforce = async () => ({
    ...enforceRequest(msg.request, (await loadFrame(tabId, frameId, sender.url))?.verdict),
    origin,
  });
  let request = await enforce();
  const rc = await rcValues();
  const wantsImages = rc.max_ladder_step >= 4 && frameId === 0 && request.controls.some((c) => c.rect);
  // Crops of a private request stay on the device. A public request gets crops only if no frame is private.
  const imagesAllowed = async () => request.isPrivate || (await tabIsWhollyPublic(tabId));
  let screenshot = wantsImages && (await imagesAllowed()) ? await captureTab(tab) : undefined;
  if (screenshot) {
    // Privacy may have changed while the screenshot was taken.
    request = await enforce();
    if (!(await imagesAllowed())) screenshot = undefined;
  }
  await ensureOffscreen();
  let res: LabelResponse;
  try {
    res = (await chrome.runtime.sendMessage({
      type: "offscreen-label",
      target: "offscreen",
      request,
      screenshot,
      enforcedBy: "service-worker",
    } satisfies Message)) as LabelResponse;
  } catch (err) {
    console.warn("[Sayable] offscreen naming failed", err);
    res = { labels: [] };
  }
  res ??= { labels: [] };
  await updateTab(tabId, tab.url, (t) => recordResponse(t, res));
  if (res.cloudLog) {
    const log = ((await chrome.storage.local.get(CLOUD_LOG_KEY))[CLOUD_LOG_KEY] as CloudLogEntry[] | undefined) ?? [];
    await chrome.storage.local.set({
      [CLOUD_LOG_KEY]: appendCloudLog(log, { ts: Date.now(), host: request.host, ...res.cloudLog }),
    });
    void refreshRemoteConfig();
  }
  // The log text stays in the service worker; the page gets only the names.
  return { labels: res.labels, skipped: res.skipped } satisfies LabelResponse;
}

/** "Wrong" in a public frame: one vote in the shared cache. A private or unknown frame sends nothing. */
async function onSharedVote(msg: Extract<Message, { type: "shared-vote" }>, sender: chrome.runtime.MessageSender) {
  const tabId = sender.tab?.id;
  const origin = originOf(sender.url);
  if (tabId === undefined || !origin || typeof msg.sig !== "string" || (msg.field !== "right" && msg.field !== "wrong")) return false;
  const verdict = (await loadFrame(tabId, sender.frameId ?? 0, sender.url))?.verdict;
  if (!voteAllowed(verdict)) return false;
  await ensureOffscreen();
  return chrome.runtime.sendMessage({
    type: "offscreen-vote",
    target: "offscreen",
    origin,
    sig: msg.sig,
    field: msg.field,
    enforcedBy: "service-worker",
  } satisfies Message);
}

/** Remote Config is only ever fetched on the public path, so ask the offscreen document what it has. */
async function refreshRemoteConfig(): Promise<void> {
  try {
    const values = (await chrome.runtime.sendMessage({ type: "offscreen-rc", target: "offscreen" } satisfies Message)) as
      | RemoteConfigValues
      | undefined;
    if (values) await chrome.storage.local.set({ [RC_KEY]: values });
  } catch {
    // Offscreen document gone; defaults stay.
  }
}

/** The extension's own popup, and nothing else (content scripts carry `sender.tab`). There is no options page. */
function isPopupSender(sender: chrome.runtime.MessageSender): boolean {
  if (sender.tab || sender.id !== chrome.runtime.id || !sender.url) return false;
  return sender.url.split(/[?#]/)[0] === chrome.runtime.getURL("popup.html");
}

chrome.runtime.onMessage.addListener((msg: Message, sender, sendResponse) => {
  if ("target" in msg) return false; // For the offscreen document.
  const reply = (p: Promise<unknown>) => {
    p.then(sendResponse, (err) => {
      console.warn("[Sayable]", msg.type, err);
      sendResponse(undefined);
    });
    return true;
  };
  switch (msg.type) {
    case "page-report":
      return reply(onPageReport(msg, sender));
    case "label-request":
      return reply(onLabelRequest(msg, sender));
    case "labels-applied": {
      const tab = sender.tab;
      if (tab?.id === undefined) return false;
      return reply(updateTab(tab.id, tab.url, (t) => recordCounts(t, sender.frameId ?? 0, msg.counts, msg.unnamed, msg.pending)));
    }
    case "privacy-signal":
      return reply(onPrivacySignal(msg, sender));
    case "shared-vote":
      return reply(onSharedVote(msg, sender));
    case "get-tab-state":
      // Only the popup may read a tab's state: never a content script, never another extension page.
      if (!isPopupSender(sender) || typeof msg.tabId !== "number") {
        console.warn("[Sayable] refused get-tab-state from", sender.url ?? "unknown sender");
        return false;
      }
      return reply(chrome.tabs.get(msg.tabId).then(async (t) => tabState(await loadTab(msg.tabId, t.url))));
    default:
      return false;
  }
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== "rename-focused" || tab?.id === undefined) return;
  void chrome.tabs.sendMessage(tab.id, { type: "rename-focused" } satisfies Message, { frameId: 0 }).catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => void clearTab(tabId));
// A new page in the tab starts with fresh counts and fresh frame verdicts.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === "loading" && info.url) void clearTab(tabId);
});

async function evictCache(): Promise<void> {
  const removed = await new LabelCache(chromeStore(), PROMPT_VERSION).evict();
  if (removed) console.info(`[Sayable] removed ${removed} old cached names`);
}

chrome.runtime.onInstalled.addListener(() => void evictCache());
chrome.runtime.onStartup.addListener(() => void evictCache());
