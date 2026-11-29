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
  type PageVerdict,
  type RemoteConfigValues,
  type SiteSettings,
} from "./shared/contracts";
import {
  appendCloudLog,
  enforceRequest,
  frameVerdict,
  hostOf,
  newTab,
  pageVerdict,
  recordCounts,
  recordFrame,
  recordResponse,
  tabState,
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

async function loadTab(tabId: number, host: string): Promise<TabRecord> {
  const got = await chrome.storage.session.get(tabKey(tabId));
  const tab = got[tabKey(tabId)] as TabRecord | undefined;
  return tab && tab.host === host ? tab : newTab(host);
}

const saveTab = (tabId: number, tab: TabRecord) => chrome.storage.session.set({ [tabKey(tabId)]: tab });

// Serialize updates per tab so concurrent frame messages do not overwrite each other.
const tabLocks = new Map<number, Promise<unknown>>();
function updateTab(tabId: number, host: string, fn: (t: TabRecord) => TabRecord): Promise<TabRecord> {
  const prev = tabLocks.get(tabId) ?? Promise.resolve();
  const next = prev.then(async () => {
    const tab = fn(await loadTab(tabId, host));
    await saveTab(tabId, tab);
    return tab;
  });
  tabLocks.set(tabId, next.catch(() => {}));
  return next;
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
  const privacy = frameVerdict(
    { frameUrl, topUrl, isTop: frameId === 0, domPrivate: msg.domPrivate, domReason: msg.domReason, incognito: !!tab?.incognito },
    site,
    topSite,
    rc,
  );
  const verdict = pageVerdict(privacy, settings, rc);
  if (tab?.id !== undefined) {
    await chrome.storage.session.set({ [frameKey(tab.id, frameId)]: verdict });
    await updateTab(tab.id, hostOf(topUrl), (t) => recordFrame(t, privacy));
  }
  // An iframe inherits the top page's on/off switch too.
  return { verdict, settings, site: { ...site, enabled: site.enabled && topSite.enabled } };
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
  const frameId = sender.frameId ?? 0;
  const stored = await chrome.storage.session.get(frameKey(tab.id, frameId));
  const request = enforceRequest(msg.request, stored[frameKey(tab.id, frameId)] as PageVerdict | undefined);
  const rc = await rcValues();
  const wantsImages = rc.max_ladder_step >= 4 && frameId === 0 && tab.active && request.controls.some((c) => c.rect);
  const screenshot = wantsImages ? await capture(tab.windowId) : undefined;
  await ensureOffscreen();
  let res: LabelResponse;
  try {
    res = (await chrome.runtime.sendMessage({
      type: "offscreen-label",
      target: "offscreen",
      request,
      screenshot,
    } satisfies Message)) as LabelResponse;
  } catch (err) {
    console.warn("[Sayable] offscreen naming failed", err);
    res = { labels: [] };
  }
  res ??= { labels: [] };
  const host = hostOf(tab.url);
  await updateTab(tab.id, host, (t) => recordResponse(t, res));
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
      return reply(updateTab(tab.id, hostOf(tab.url), (t) => recordCounts(t, sender.frameId ?? 0, msg.counts, msg.unnamed)));
    }
    case "get-tab-state":
      return reply(
        chrome.tabs.get(msg.tabId).then(async (t) => tabState(await loadTab(msg.tabId, hostOf(t.url)))),
      );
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
