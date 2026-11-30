// Options page: the switches for every site, where names are made, and the lists people may want to check
// or clear. Reads and writes chrome.storage.local only; it sends no runtime messages. The popup can change the
// same keys, so every section re-renders when storage.onChanged touches its keys.

import chevronIcon from "lucide-static/icons/chevron-down.svg";
import helpIcon from "lucide-static/icons/circle-help.svg";
import cloudIcon from "lucide-static/icons/cloud.svg";
import cpuIcon from "lucide-static/icons/cpu.svg";
import downloadIcon from "lucide-static/icons/download.svg";
import infoIcon from "lucide-static/icons/info.svg";
import keyboardIcon from "lucide-static/icons/keyboard.svg";
import listChecksIcon from "lucide-static/icons/list-checks.svg";
import lockIcon from "lucide-static/icons/lock.svg";
import pencilIcon from "lucide-static/icons/pencil.svg";
import rotateIcon from "lucide-static/icons/rotate-ccw.svg";
import tagIcon from "lucide-static/icons/tag.svg";
import { CLOUD_LOG_KEY, SETTINGS_KEY, siteKey, type DeviceStatus } from "../shared/contracts";
import { CACHE_PREFIX } from "../shared/cache";
import {
  SITE_PREFIX,
  canDownload,
  downloadText,
  inlineIcon,
  keptSites,
  logCountLine,
  logRowParts,
  modelMessage,
  nameStats,
  namingOn,
  nextFocusIndex,
  percent,
  readSettings,
  readable,
  shownLog,
  typedNames,
  unkeep,
  withSetting,
  type ModelView,
  type PageSettings,
} from "./logic";

/** Must match the options the offscreen document checks, or availability can differ. */
const LM_OPTS = {
  expectedInputs: [{ type: "text" as const, languages: ["en"] }, { type: "image" as const }],
  expectedOutputs: [{ type: "text" as const, languages: ["en"] }],
};

const ICONS: Record<string, string> = {
  cloud: cloudIcon,
  cpu: cpuIcon,
  download: downloadIcon,
  info: infoIcon,
  keyboard: keyboardIcon,
  "circle-help": helpIcon,
  "list-checks": listChecksIcon,
  lock: lockIcon,
  pencil: pencilIcon,
  "rotate-ccw": rotateIcon,
  tag: tagIcon,
};

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const store = chrome.storage.local;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

/** Rows stagger in 40ms apart on first load (options.css, `.entering`); past the eighth they all come together. */
const STAGGER_MAX = 8;
/** The longest entrance: the last panel or row delay plus its 320ms spring, with room to spare. */
const ENTRANCE_MS = 1200;

function stagger(li: HTMLElement, index: number): void {
  li.style.setProperty("--row", String(Math.min(index, STAGGER_MAX)));
}

/** Says the result of an action. Cleared first so the same words twice are still read out. */
function announce(id: string, text: string): void {
  const line = $(id);
  line.textContent = "";
  window.setTimeout(() => (line.textContent = text), 50);
}

function calmError(text: string, err: unknown): void {
  console.warn("[Sayable options]", err);
  $("load-error").textContent = text;
}

// ---------------------------------------------------------------- switches

const SWITCHES: Array<keyof PageSettings> = ["enabled", "showTags", "suggestedInName", "cloudAllowed"];

function renderSwitches(raw: unknown): void {
  const s = readSettings(raw);
  for (const key of SWITCHES) {
    const input = $<HTMLInputElement>(key);
    input.checked = key === "enabled" ? namingOn(s) : s[key] === true;
    input.disabled = false;
  }
  renderHero(namingOn(s));
}

function bindSwitches(): void {
  for (const key of SWITCHES) {
    const input = $<HTMLInputElement>(key);
    input.addEventListener("change", () => {
      const value = input.checked;
      void (async () => {
        try {
          const got = await store.get(SETTINGS_KEY);
          await store.set({ [SETTINGS_KEY]: withSetting(got[SETTINGS_KEY], key, value) });
        } catch (err) {
          input.checked = !value;
          calmError("Sayable couldn't save that change. Try again.", err);
        }
      })();
    });
  }
}

// ------------------------------------------------------- lists with Remove

interface RowSpec {
  key: string;
  title: string;
  meta?: string;
  removeName: string;
}

/** Rebuilds a list of rows, and puts focus back on the same row's button if it had focus. */
function renderRows(listId: string, emptyId: string, rows: RowSpec[], onRemove: (row: RowSpec, index: number) => void): void {
  const list = $(listId);
  const focusedKey = (document.activeElement as HTMLElement | null)?.closest(`#${listId} [data-key]`)?.getAttribute("data-key");
  list.replaceChildren(
    ...rows.map((row, i) => {
      const li = el("li", "row");
      li.dataset.key = row.key;
      stagger(li, i);
      const main = el("span", "row-main");
      main.append(el("span", "row-title", row.title));
      if (row.meta) main.append(el("span", "hint", row.meta));
      const btn = el("button", "btn btn-quiet");
      btn.type = "button";
      btn.append("Remove", el("span", "sr-only", ` ${row.removeName}`));
      btn.addEventListener("click", () => onRemove(row, i));
      li.append(main, btn);
      return li;
    }),
  );
  list.hidden = rows.length === 0;
  $(emptyId).hidden = rows.length > 0;
  if (focusedKey) list.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusedKey)}"] button`)?.focus();
}

/** After a Remove: the row now at the same place, the one above it, or the section heading. */
function focusAfterRemove(listId: string, headingId: string, index: number): void {
  const buttons = $(listId).querySelectorAll<HTMLButtonElement>("button");
  const next = nextFocusIndex(index, buttons.length);
  (next < 0 ? $(headingId) : buttons[next])?.focus();
}

function renderSites(all: Record<string, unknown>): void {
  const rows = keptSites(all).map((host) => ({ key: host, title: host, removeName: host }));
  renderRows("sites", "sites-empty", rows, (row, i) => {
    void (async () => {
      try {
        const key = siteKey(row.key);
        const got = await store.get(key);
        await store.set({ [key]: unkeep(got[key]) });
        renderSites(await store.get(null));
        focusAfterRemove("sites", "sites-h", i);
        announce("sites-status", `Removed ${row.key}.`);
      } catch (err) {
        calmError("Sayable couldn't remove that site. Try again.", err);
      }
    })();
  });
}

function renderNames(all: Record<string, unknown>): void {
  const names = typedNames(all);
  const rows = names.map((n) => ({ key: n.key, title: n.label, meta: n.host, removeName: `the name ${n.label}` }));
  renderRows("names", "names-empty", rows, (row, i) => {
    void (async () => {
      try {
        await store.remove(row.key);
        renderNames(await store.get(null));
        focusAfterRemove("names", "names-h", i);
        announce("names-status", `Removed the name ${row.title}.`);
      } catch (err) {
        calmError("Sayable couldn't remove that name. Try again.", err);
      }
    })();
  });
  $("names-hint").hidden = names.length === 0;
}

// ------------------------------------------------------ sent to the cloud

/** "Sent" or "Answer": a Mono block that shows its first lines under a fade, with "Show all" when it is long. */
function block(label: string, text: string, id: string, entryId: string): HTMLElement {
  const wrap = el("div", "block-wrap");
  const name = el("p", "block-label", label);
  name.id = `${id}-label`;
  const pre = el("pre", "block", readable(text));
  pre.id = id;
  pre.setAttribute("role", "group");
  pre.setAttribute("aria-labelledby", `${name.id} ${entryId}`);
  const more = el("button", "btn-text", "Show all");
  more.type = "button";
  more.hidden = true;
  more.setAttribute("aria-expanded", "false");
  more.setAttribute("aria-controls", id);
  more.addEventListener("click", () => {
    const open = pre.classList.toggle("full");
    more.setAttribute("aria-expanded", String(open));
    more.textContent = open ? "Show less" : "Show all";
  });
  wrap.append(name, pre, more);
  return wrap;
}

/** Only a block taller than its preview gets the fade and "Show all". Measured once it is visible. */
function measureBlocks(root: HTMLElement): void {
  for (const wrap of root.querySelectorAll<HTMLElement>(".block-wrap")) {
    const pre = wrap.querySelector("pre");
    const more = wrap.querySelector<HTMLButtonElement>(".btn-text");
    if (!pre || !more || pre.classList.contains("full")) continue;
    const long = pre.scrollHeight > pre.clientHeight + 1;
    pre.classList.toggle("clipped", long);
    more.hidden = !long;
  }
}

function sep(): DocumentFragment {
  const f = document.createDocumentFragment();
  f.append(el("span", "sep", " · "), el("span", "sr-only", ", "));
  (f.firstChild as HTMLElement).setAttribute("aria-hidden", "true");
  return f;
}

function renderLog(raw: unknown): void {
  const { total, entries } = shownLog(raw);
  $("sent-count").textContent = total ? logCountLine(total) : "";
  $("sent-count").hidden = total === 0;
  const list = $("sent-list");
  list.replaceChildren(
    ...entries.map((e, i) => {
      const li = el("li", "entry");
      stagger(li, i);
      const date = new Date(e.ts);
      const parts = logRowParts(e, date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
      const h = el("h3", "entry-h");
      const toggle = el("button", "entry-toggle");
      toggle.type = "button";
      toggle.id = `entry-${i}`;
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-controls", `entry-${i}-body`);
      const line = el("span", "entry-line");
      parts.forEach((p, j) => {
        if (j > 0) line.append(sep());
        if (j === parts.length - 1) {
          const when = el("time", "", p);
          when.dateTime = date.toISOString();
          when.title = date.toLocaleString();
          line.append(when);
        } else {
          line.append(el("span", j === 0 ? "entry-name" : "", p));
        }
      });
      toggle.append(line);
      toggle.insertAdjacentHTML("beforeend", inlineIcon(chevronIcon));
      h.append(toggle);
      const body = el("div", "entry-body");
      body.id = `entry-${i}-body`;
      body.hidden = true;
      body.append(block("Sent", e.request, `entry-${i}-sent`, toggle.id), block("Answer", e.response, `entry-${i}-answer`, toggle.id));
      toggle.addEventListener("click", () => {
        const open = toggle.getAttribute("aria-expanded") !== "true";
        toggle.setAttribute("aria-expanded", String(open));
        body.hidden = !open;
        if (open) measureBlocks(body);
      });
      li.append(h, body);
      return li;
    }),
  );
  list.hidden = total === 0;
  $("sent-empty").hidden = total > 0;
  $("sent-clear").hidden = total === 0;
}

function bindClear(): void {
  $("sent-clear").addEventListener("click", () => {
    void (async () => {
      try {
        await store.remove(CLOUD_LOG_KEY);
        renderLog([]);
        $("sent-h").focus();
        announce("sent-status", "List cleared.");
      } catch (err) {
        calmError("Sayable couldn't clear the list. Try again.", err);
      }
    })();
  });
}

// ------------------------------------------------------- the built-in model

let downloading = false;

function showModel(view: ModelView): void {
  const text = $("model-text");
  const btn = $<HTMLButtonElement>("model-download");
  const failed = view === "failed";
  text.classList.toggle("alert", failed);
  if (failed) {
    text.innerHTML = ICONS.info ? inlineIcon(ICONS.info) : "";
    text.append(el("span", "", modelMessage(view)));
  } else {
    text.textContent = modelMessage(view);
  }
  $("model-progress-row").hidden = view !== "downloading";
  btn.hidden = !canDownload(view);
  btn.disabled = false;
}

async function modelStatus(): Promise<DeviceStatus> {
  if (!("LanguageModel" in self)) return "unavailable";
  try {
    return await LanguageModel.availability(LM_OPTS);
  } catch (err) {
    console.warn("[Sayable options] model availability", err);
    return "unknown";
  }
}

async function checkModel(): Promise<void> {
  const status = await modelStatus();
  if (status === "downloading") return download(false);
  showModel(status);
}

/** Starts the download, or follows one already running. The text changes once per whole percent. */
async function download(fromButton: boolean): Promise<void> {
  if (downloading) return;
  downloading = true;
  const bar = $<HTMLProgressElement>("model-progress");
  bar.value = 0;
  showModel("downloading");
  if (fromButton) $("model-text").focus();
  let shown = -1;
  const progress = (loaded: number) => {
    bar.value = Math.max(0, Math.min(1, loaded));
    const p = percent(loaded);
    // The ring's circle has pathLength 100, so the dash length is the percent.
    $("model-ring").style.strokeDasharray = `${p} 100`;
    if (p !== shown) {
      shown = p;
      $("model-text").textContent = downloadText(loaded);
    }
  };
  progress(0);
  try {
    const session = await LanguageModel.create({
      ...LM_OPTS,
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => progress((e as ProgressEvent).loaded));
      },
    });
    session.destroy();
    downloading = false;
    await checkModel();
  } catch (err) {
    downloading = false;
    console.warn("[Sayable options] model download failed", err);
    showModel("failed");
    if (fromButton) $("model-download").focus();
  }
}

// ------------------------------------------------------------------- hero

function renderHero(on: boolean): void {
  $("hero-h").textContent = on ? "Sayable is on" : "Sayable is off";
  $("hero-sub").textContent = on
    ? "Unnamed buttons get a name your screen reader can say."
    : "Turn on \u201cName unlabeled controls\u201d below to start.";
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Long enough to see the numbers climb, short enough not to hold up reading. */
const COUNT_MS = 700;

const STAT_WORDS: Record<keyof ReturnType<typeof nameStats>, string> = {
  local: "made on this computer",
  cloud: "from Google's cloud",
  typed: "typed by you",
};

function renderStats(all: Record<string, unknown>): void {
  const stats = nameStats(all);
  for (const key of Object.keys(stats) as Array<keyof typeof stats>) {
    const target = stats[key];
    const node = document.querySelector<HTMLElement>(`[data-stat="${key}"]`);
    if (!node) continue;
    $(`stat-${key}`).textContent = `${target} ${target === 1 ? "name" : "names"} ${STAT_WORDS[key]}`;
    const from = Number(node.textContent) || 0;
    if (from === target || reducedMotion()) {
      node.textContent = String(target);
      continue;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / COUNT_MS);
      const eased = 1 - Math.pow(1 - t, 3);
      node.textContent = String(Math.round(from + (target - from) * eased));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

// -------------------------------------------------------------------- nav

/** The wide-screen nav: the pill slides to the last section whose top has passed the upper part of the window. */
function bindNav(): void {
  const links = [...document.querySelectorAll<HTMLAnchorElement>(".side-list a")];
  const pill = document.querySelector<HTMLElement>(".side-pill");
  const sections = links.map((a) => document.getElementById(a.hash.slice(1)));
  let current = -1;
  const pick = () => {
    const nav = document.querySelector<HTMLElement>(".side");
    if (!nav || nav.offsetParent === null) return;
    let index = 0;
    const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    sections.forEach((sec, i) => {
      if (sec && sec.getBoundingClientRect().top <= window.innerHeight * 0.3) index = i;
    });
    if (atEnd) index = sections.length - 1;
    if (index === current) return;
    current = index;
    links.forEach((a, i) => (i === index ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
    const a = links[index];
    if (pill && a) {
      pill.style.transform = `translateY(${a.offsetTop}px)`;
      pill.style.height = `${a.offsetHeight}px`;
      pill.classList.add("shown");
    }
  };
  let queued = false;
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      pick();
    });
  };
  window.addEventListener("scroll", queue, { passive: true });
  window.addEventListener("resize", () => {
    current = -1;
    queue();
  });
  pick();
}

// --------------------------------------------------------------------- start

function fillIcons(): void {
  for (const slot of document.querySelectorAll<HTMLElement>("[data-icon]")) {
    const svg = ICONS[slot.dataset.icon ?? ""];
    if (svg) slot.outerHTML = inlineIcon(svg);
  }
}

async function start(): Promise<void> {
  // Entrances play once; later re-renders (Remove, a change from the popup) must not replay them.
  window.setTimeout(() => document.body.classList.remove("entering"), ENTRANCE_MS);
  fillIcons();
  bindNav();
  bindSwitches();
  bindClear();
  $("model-download").addEventListener("click", () => void download(true));
  $("shortcut").addEventListener("click", () => {
    // A plain link to a chrome:// page does nothing, so open it as a tab.
    chrome.tabs.create({ url: "chrome://extensions/shortcuts" }).catch((err: unknown) => console.warn("[Sayable options] shortcut page", err));
  });
  void checkModel();

  try {
    const all = await store.get(null);
    renderSwitches(all[SETTINGS_KEY]);
    renderSites(all);
    renderLog(all[CLOUD_LOG_KEY]);
    renderNames(all);
    renderStats(all);
  } catch (err) {
    calmError("Sayable couldn't load your settings. Reload this tab.", err);
    return;
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const keys = Object.keys(changes);
    if (SETTINGS_KEY in changes) renderSwitches(changes[SETTINGS_KEY]?.newValue);
    if (CLOUD_LOG_KEY in changes) renderLog(changes[CLOUD_LOG_KEY]?.newValue);
    const sites = keys.some((k) => k.startsWith(SITE_PREFIX));
    const names = keys.some((k) => k.startsWith(CACHE_PREFIX));
    if (!sites && !names) return;
    store
      .get(null)
      .then((all) => {
        if (sites) renderSites(all);
        if (names) {
          renderNames(all);
          renderStats(all);
        }
      })
      .catch((err: unknown) => console.warn("[Sayable options] storage refresh", err));
  });
  window.addEventListener("resize", () => measureBlocks($("sent-list")));
}

void start();
