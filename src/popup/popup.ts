// Popup: what happened on this page, where it ran, and the switches. Plain English, no jargon.

import cloudIcon from "lucide-static/icons/cloud.svg";
import cpuIcon from "lucide-static/icons/cpu.svg";
import lockIcon from "lucide-static/icons/lock.svg";
import downloadIcon from "lucide-static/icons/download.svg";
import infoIcon from "lucide-static/icons/info.svg";
import {
  CLOUD_LOG_KEY,
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_SITE_SETTINGS,
  SETTINGS_KEY,
  siteKey,
  type CloudLogEntry,
  type DeviceStatus,
  type GlobalSettings,
  type LabelSource,
  type Message,
  type SiteSettings,
  type TabState,
} from "../shared/contracts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Must match the options the offscreen document checks, or availability can differ. */
const LM_OPTS = {
  expectedInputs: [{ type: "text" as const, languages: ["en"] }, { type: "image" as const }],
  expectedOutputs: [{ type: "text" as const, languages: ["en"] }],
};

const SOURCE_NAMES: Record<LabelSource, string> = {
  rule: "Built-in rules",
  device: "On-device AI",
  cloud: "Google's cloud AI",
  cache: "Remembered",
  user: "Named by you",
};

async function getLocal<T>(key: string, fallback: T): Promise<T> {
  const got = await chrome.storage.local.get(key);
  return { ...fallback, ...(got[key] as Partial<T> | undefined) } as T;
}

function badge(state: TabState | null): void {
  const el = $("badge");
  if (!state) {
    el.className = "badge badge-idle";
    el.textContent = "";
    return;
  }
  if (state.isPrivate) {
    el.className = "badge badge-private";
    el.innerHTML = `${lockIcon}<span>On this device only</span>`;
  } else if (state.lastModelSource === "cloud") {
    el.className = "badge badge-cloud";
    el.innerHTML = `${cloudIcon}<span>Used Google's cloud</span>`;
  } else if (state.lastModelSource === "device") {
    el.className = "badge badge-device";
    el.innerHTML = `${cpuIcon}<span>On this device</span>`;
  } else {
    el.className = "badge badge-idle";
    el.textContent = "No AI needed yet";
  }
}

function counts(state: TabState): void {
  const list = $("counts");
  list.replaceChildren();
  const total = Object.values(state.counts).reduce((a, b) => a + b, 0);
  const add = (label: string, n: number, cls = "") => {
    const li = document.createElement("li");
    if (cls) li.className = cls;
    const name = document.createElement("span");
    name.textContent = label;
    const num = document.createElement("span");
    num.className = "n";
    num.textContent = String(n);
    li.append(name, num);
    list.append(li);
  };
  add("Controls named", total, "total");
  for (const k of Object.keys(SOURCE_NAMES) as LabelSource[]) add(SOURCE_NAMES[k], state.counts[k]);
  add("No name found", state.unnamed);
}

async function deviceSection(): Promise<void> {
  const text = $("device-text");
  const btn = $<HTMLButtonElement>("device-get");
  const bar = $<HTMLProgressElement>("device-progress");
  let status: DeviceStatus = "unavailable";
  if ("LanguageModel" in self) {
    try {
      status = await LanguageModel.availability(LM_OPTS);
    } catch {
      status = "unknown";
    }
  }
  btn.hidden = true;
  bar.hidden = true;
  switch (status) {
    case "available":
      text.textContent = "Ready. Names are made on this computer first.";
      return;
    case "downloadable":
    case "downloading":
      text.textContent =
        "Chrome's built-in AI model is not on this computer yet. It is a one-time download of about 2 GB. Until then, Sayable uses its built-in rules.";
      btn.hidden = false;
      btn.innerHTML = `${downloadIcon}<span>Get the on-device model</span>`;
      btn.onclick = () => void download(btn, bar, text);
      return;
    default:
      text.textContent =
        "This computer can't run Chrome's built-in AI. Sayable still names many controls with its built-in rules, and with Google's cloud on public pages if you allow it.";
  }
}

async function download(btn: HTMLButtonElement, bar: HTMLProgressElement, text: HTMLElement): Promise<void> {
  btn.disabled = true;
  bar.hidden = false;
  text.textContent = "Downloading. You can close this window; the download keeps going.";
  try {
    const session = await LanguageModel.create({
      ...LM_OPTS,
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => {
          bar.value = (e as ProgressEvent).loaded;
        });
      },
    });
    session.destroy();
    void deviceSection();
  } catch (err) {
    console.warn("[Sayable] model download failed", err);
    text.textContent = "The download didn't finish. Check your connection and free disk space, then try again.";
    btn.disabled = false;
    bar.hidden = true;
  }
}

function cloudLog(log: CloudLogEntry[]): void {
  $("log-count").textContent = `(${log.length})`;
  const list = $("log-list");
  list.replaceChildren();
  if (log.length === 0) {
    const li = document.createElement("li");
    li.textContent = "Nothing has been sent.";
    list.append(li);
    return;
  }
  for (const e of log.slice(0, 50)) {
    const li = document.createElement("li");
    const head = document.createElement("strong");
    head.textContent = `${e.host}, ${new Date(e.ts).toLocaleString()}`;
    const req = document.createElement("pre");
    req.textContent = e.request;
    const res = document.createElement("pre");
    res.textContent = e.response;
    li.append(head, req, res);
    list.append(li);
  }
}

function bindSwitch(id: string, value: boolean, save: (v: boolean) => Promise<void>): void {
  const input = $<HTMLInputElement>(id);
  input.checked = value;
  input.onchange = () => void save(input.checked);
}

async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  // ?tabId= lets the screenshot script open the popup as a normal page for a given tab.
  const forced = Number(new URLSearchParams(location.search).get("tabId"));
  if (forced) return chrome.tabs.get(forced);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function render(): Promise<void> {
  const tab = await activeTab();
  const url = tab?.url ?? "";
  const supported = /^https?:|^file:/.test(url);
  const host = supported ? new URL(url).hostname || "Local file" : "";
  let state: TabState | null = null;
  if (supported && tab?.id !== undefined) {
    try {
      state = (await chrome.runtime.sendMessage({ type: "get-tab-state", tabId: tab.id } satisfies Message)) as TabState;
    } catch (err) {
      console.warn("[Sayable] tab state not available", err);
    }
  }
  const [settings, site, log] = await Promise.all([
    getLocal<GlobalSettings>(SETTINGS_KEY, DEFAULT_GLOBAL_SETTINGS),
    getLocal<SiteSettings>(siteKey(new URL(url || "about:blank").hostname), DEFAULT_SITE_SETTINGS),
    chrome.storage.local.get(CLOUD_LOG_KEY).then((g) => (g[CLOUD_LOG_KEY] as CloudLogEntry[] | undefined) ?? []),
  ]);

  $("host").textContent = host;
  $("unsupported").hidden = supported;
  badge(state);
  const priv = $("private");
  priv.hidden = !state?.isPrivate;
  if (state?.isPrivate) {
    priv.innerHTML = `${infoIcon}<span></span>`;
    priv.querySelector("span")!.textContent = `${state.privateReason} Nothing from this page leaves your computer.`;
  }
  counts(state ?? { host, isPrivate: false, privateReason: "", counts: { rule: 0, device: 0, cloud: 0, cache: 0, user: 0 }, unnamed: 0, lastModelSource: "none", deviceStatus: "unknown" });

  const siteHost = new URL(url || "about:blank").hostname;
  bindSwitch("s-enabled", site.enabled, (v) => chrome.storage.local.set({ [siteKey(siteHost)]: { ...site, enabled: (site.enabled = v) } }));
  bindSwitch("s-keep", site.keepOnDevice, (v) => chrome.storage.local.set({ [siteKey(siteHost)]: { ...site, keepOnDevice: (site.keepOnDevice = v) } }));
  for (const id of ["s-enabled", "s-keep"]) $<HTMLInputElement>(id).disabled = !supported;
  bindSwitch("s-cloud", settings.cloudAllowed, (v) => chrome.storage.local.set({ [SETTINGS_KEY]: { ...settings, cloudAllowed: (settings.cloudAllowed = v) } }));
  bindSwitch("s-tags", settings.showTags, (v) => chrome.storage.local.set({ [SETTINGS_KEY]: { ...settings, showTags: (settings.showTags = v) } }));
  bindSwitch("s-suggested", settings.suggestedInName, (v) =>
    chrome.storage.local.set({ [SETTINGS_KEY]: { ...settings, suggestedInName: (settings.suggestedInName = v) } }),
  );

  cloudLog(log);
  await deviceSection();

  $("loading").hidden = true;
  $("content").hidden = false;
  $("app").setAttribute("aria-busy", "false");
}

render().catch((err) => {
  console.error("[Sayable] popup failed", err);
  $("loading").hidden = true;
  $("content").hidden = false;
  $("host").textContent = "Something went wrong loading Sayable. Close and reopen this window.";
});
