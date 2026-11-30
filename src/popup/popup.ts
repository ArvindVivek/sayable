// Popup: what happened on this page, where the names were made, and the switches. Plain English, no jargon.
// The words come from view.ts (pure, unit tested). This file reads the page's state, puts those words on
// the screen and animates what changes. popup.html ships in its final layout with shimmer blocks, so the
// first render fills it in without moving anything.

import checkIcon from "lucide-static/icons/check.svg";
import chevronIcon from "lucide-static/icons/chevron-down.svg";
import cloudIcon from "lucide-static/icons/cloud.svg";
import cpuIcon from "lucide-static/icons/cpu.svg";
import historyIcon from "lucide-static/icons/history.svg";
import listChecksIcon from "lucide-static/icons/list-checks.svg";
import lockIcon from "lucide-static/icons/lock.svg";
import pencilIcon from "lucide-static/icons/pencil.svg";
import settingsIcon from "lucide-static/icons/settings.svg";
import usersIcon from "lucide-static/icons/users.svg";
import {
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_SITE_SETTINGS,
  SETTINGS_KEY,
  siteKey,
  type DeviceStatus,
  type GlobalSettings,
  type LabelSource,
  type Message,
  type SiteSettings,
  type TabState,
} from "../shared/contracts";
import { onWrongName } from "./hooks";
import {
  WRONG_NAME_HINT,
  framesLine,
  inlineIcon,
  nameCount,
  namesInFrames,
  needsSetup,
  onEverywhere,
  pageInfo,
  parseNames,
  readGlobal,
  readSite,
  sourceGroups,
  statusView,
  tickValue,
  whereView,
  withoutName,
  wrongNameLabel,
  type NameEntry,
  type PageInfo,
  type PopupInput,
  type SourceGroup,
  type StatusView,
  type WhereIcon,
  type WhereView,
} from "./view";

/** Must match the options the offscreen document checks, or availability can differ. */
const LM_OPTS = {
  expectedInputs: [{ type: "text" as const, languages: ["en"] }, { type: "image" as const }],
  expectedOutputs: [{ type: "text" as const, languages: ["en"] }],
};

const ICONS: Record<string, string> = {
  check: checkIcon,
  "chevron-down": chevronIcon,
  cloud: cloudIcon,
  cpu: cpuIcon,
  history: historyIcon,
  "list-checks": listChecksIcon,
  lock: lockIcon,
  pencil: pencilIcon,
  settings: settingsIcon,
  users: usersIcon,
};

const SOURCE_ICONS: Record<LabelSource, string> = {
  rule: listChecksIcon,
  device: cpuIcon,
  cloud: cloudIcon,
  cache: historyIcon,
  user: pencilIcon,
  shared: usersIcon,
};

/** Chrome caps a popup at 600px tall. Past this height the names list scrolls inside itself. */
const MAX_POPUP_PX = 580;
/** A group's heading and most of a row stay in view even when little room is left for the list. */
const MIN_LIST_PX = 64;
/** Long enough to see a count climb, short enough not to hold up reading. */
const TICK_MS = 600;
/** Rows come in 35ms apart (popup.css); past the tenth they arrive together. */
const STAGGER_MAX = 10;
const STAGGER_CLEAR_MS = 900;
/** The service worker may have to wake up first. After this the popup says it could not load. */
const STATE_WAIT_MS = 4000;
/** The names list and the model check are extras: the popup does not wait long for them. */
const EXTRA_WAIT_MS = 600;
/** While the popup is open the page may still be getting names, so the counts are read again. */
const REFRESH_MS = 2000;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const store = chrome.storage.local;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([work, new Promise<T>((resolve) => window.setTimeout(() => resolve(fallback), ms))]);
}

// ------------------------------------------------------------------- state

interface Model {
  page: PageInfo;
  tabId: number | undefined;
  /** Loading threw, or the tab's state never came. */
  failed: boolean;
  state: TabState | null;
  /** The top frame's names, or null when the page gave no list. */
  names: NameEntry[] | null;
  site: SiteSettings;
  settings: GlobalSettings;
  device: DeviceStatus;
  /** False when even the settings could not be read: the switches stay off limits. */
  canSave: boolean;
}

let model: Model | null = null;
/** The id of the row that shows the "To fix it now" hint. */
let hintId = "";
/** Set once this popup removed a name itself: from then on its own counts are the newest. */
let edited = false;
/** What is on the screen, so a render only touches what changed. */
const shown = { sentence: "", where: "", icon: "", sources: "", nums: [] as number[] };

// ----------------------------------------------------------------- loading

async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  // ?tabId= lets the check script open the popup as a normal page for a given tab.
  const forced = Number(new URLSearchParams(location.search).get("tabId"));
  if (forced) return chrome.tabs.get(forced);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function tabState(tabId: number): Promise<TabState | null> {
  try {
    const ask = chrome.runtime.sendMessage({ type: "get-tab-state", tabId } satisfies Message) as Promise<TabState | undefined>;
    const got = await withTimeout(ask, STATE_WAIT_MS, undefined);
    return got && typeof got === "object" && typeof got.counts === "object" ? got : null;
  } catch (err) {
    console.warn("[Sayable] tab state not available", err);
    return null;
  }
}

/** The top frame's names. An old content script or a page it cannot run on gives none: counts only. */
async function listNames(tabId: number): Promise<NameEntry[] | null> {
  try {
    const ask = chrome.tabs.sendMessage(tabId, { type: "sayable:list-names" }, { frameId: 0 }) as Promise<unknown>;
    return parseNames(await withTimeout(ask, EXTRA_WAIT_MS, undefined));
  } catch {
    return null;
  }
}

async function modelStatus(): Promise<DeviceStatus> {
  if (!("LanguageModel" in self)) return "unavailable";
  try {
    return await LanguageModel.availability(LM_OPTS);
  } catch (err) {
    console.warn("[Sayable] model availability", err);
    return "unknown";
  }
}

async function load(): Promise<Model> {
  const tab = await activeTab();
  const page = pageInfo(tab?.url);
  const tabId = tab?.id;
  const key = siteKey(page.siteHost);
  const reach = page.supported && tabId !== undefined;
  const device = modelStatus();
  const [state, names, stored, deviceNow] = await Promise.all([
    reach ? tabState(tabId) : null,
    reach ? listNames(tabId) : null,
    store.get([SETTINGS_KEY, key]),
    withTimeout<DeviceStatus>(device, EXTRA_WAIT_MS, "unknown"),
    // The sentence is laid out once, in its real font.
    document.fonts.ready,
  ]);
  // A slow model check still shows the setup row when it lands.
  void device.then((late) => {
    if (!model || late === model.device) return;
    model.device = late;
    render();
  });
  return {
    page,
    tabId,
    failed: reach && !state,
    state,
    names,
    site: page.supported ? readSite(stored[key]) : DEFAULT_SITE_SETTINGS,
    settings: readGlobal(stored[SETTINGS_KEY]),
    device: deviceNow,
    canSave: page.supported,
  };
}

/** Reads the counts again while the popup is open. A page that is still being named keeps counting up. */
async function refresh(): Promise<void> {
  const m = model;
  if (!m || edited || document.hidden || !m.page.supported || m.tabId === undefined) return;
  const [state, names] = await Promise.all([tabState(m.tabId), listNames(m.tabId)]);
  if (model !== m || edited || !state) return;
  m.state = state;
  // One missed answer from the page does not empty a list that is already on the screen.
  m.names = names ?? m.names;
  m.failed = false;
  render();
}

// ------------------------------------------------------------------ motion

/** Counts up (or down) to `to`. The box is as wide as the final number, so the line never re-wraps. */
function tick(node: HTMLElement, from: number, to: number): void {
  if (from === to || reducedMotion()) {
    node.textContent = String(to);
    return;
  }
  node.textContent = String(from);
  const t0 = performance.now();
  const step = (now: number) => {
    if (!node.isConnected) return;
    const t = Math.min(1, (now - t0) / TICK_MS);
    node.textContent = String(tickValue(from, to, t));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

const swaps = new WeakMap<HTMLElement, number>();

/** Changes a node's content with a short fade out and in. Only the newest change for a node lands. */
function swap(node: HTMLElement, apply: () => void, fresh: boolean): void {
  const turn = (swaps.get(node) ?? 0) + 1;
  swaps.set(node, turn);
  const show = () => {
    if (swaps.get(node) !== turn) return;
    apply();
    node.classList.remove("swap-in");
    void node.offsetWidth; // Restarts the fade.
    node.classList.add("swap-in");
  };
  if (fresh || reducedMotion()) {
    show();
    return;
  }
  node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 90, easing: "ease-in" }).finished.then(show, show);
}

// ------------------------------------------------------------------ render

function paintSentence(view: StatusView, countUp: boolean): void {
  const before = shown.nums;
  shown.nums = [];
  const nodes: Array<string | HTMLElement> = [];
  for (const part of view.parts) {
    if (typeof part === "string") {
      nodes.push(part);
      continue;
    }
    const index = shown.nums.length;
    shown.nums.push(part);
    // Two layers in one grid cell: a hidden one holds the final number's width, the other counts up.
    const box = el("span", index === 0 && view.kind === "named" ? "num num-mark" : "num");
    const live = el("span", "num-live");
    box.append(el("span", "num-ghost", String(part)), live);
    if (countUp && before.length === 0 && box.classList.contains("num-mark")) box.classList.add("pop");
    tick(live, countUp ? (before[index] ?? 0) : part, part);
    nodes.push(box);
  }
  $("sentence").replaceChildren(...nodes);
}

function renderStatus(view: StatusView, host: string, sparse: boolean, fresh: boolean): void {
  const card = $("page");
  card.dataset.kind = view.kind;
  card.toggleAttribute("data-sparse", sparse);
  $("host").textContent = host;
  $("detail").textContent = view.detail;
  $("detail").hidden = !view.detail;
  $("action").hidden = view.action !== "open-settings";
  if (view.text === shown.sentence) return;
  // Only counts tick: a sentence of a different kind fades in whole.
  const sameKind = shown.sentence !== "" && shown.nums.length > 0 && view.parts.some((p) => typeof p === "number");
  shown.sentence = view.text;
  if (sameKind) paintSentence(view, true);
  else swap($("sentence"), () => paintSentence(view, true), fresh);
  // Screen readers hear the finished sentence, once per change.
  $("status").textContent = view.text;
}

function swapIcon(name: WhereIcon, fresh: boolean): void {
  if (shown.icon === name) return;
  shown.icon = name;
  const tile = $("where-icon");
  const old = [...tile.children];
  tile.insertAdjacentHTML("beforeend", inlineIcon(ICONS[name] ?? ""));
  if (fresh || reducedMotion()) {
    for (const node of old) node.remove();
    if (!reducedMotion()) tile.lastElementChild?.classList.add("in");
    return;
  }
  tile.lastElementChild?.classList.add("in");
  for (const node of old) {
    node.classList.remove("in");
    node.classList.add("out");
    window.setTimeout(() => node.remove(), 150);
  }
}

function renderWhere(where: WhereView | null, fresh: boolean): void {
  $("where").hidden = !where;
  const key = JSON.stringify(where);
  if (key === shown.where) return;
  shown.where = key;
  if (!where) return;
  const isPrivate = where.kind === "private";
  const show = () => {
    $("where-line").hidden = isPrivate;
    $("where-private").hidden = !isPrivate;
  };
  if (isPrivate) {
    swap($("where"), () => {
      show();
      $("private-text").textContent = where.text;
      $("private-reason").textContent = where.reason;
    }, fresh);
    shown.icon = "";
    return;
  }
  show();
  swapIcon(where.icon, fresh);
  swap($("where-text"), () => {
    const text = $("where-text");
    text.replaceChildren(where.text);
    if (!where.link) return;
    // A real link: it opens the options page in a new tab, on the list of what was sent.
    const link = el("a", "", where.link.text);
    link.href = where.link.href;
    link.target = "_blank";
    link.rel = "noopener";
    text.append(" ", link);
  }, fresh);
}

/** Keeps the popup under 580px: the open list gets the room that is left and scrolls inside itself. */
function fitList(): void {
  const list = $("names");
  const details = $<HTMLDetailsElement>("sources");
  if (!details.open || details.hidden) return;
  // Everything but the list. The list's own height is taken as it is now: lifting its cap to measure
  // would throw away how far it is scrolled.
  const rest = document.body.getBoundingClientRect().height - list.getBoundingClientRect().height;
  list.style.maxHeight = `${Math.max(MIN_LIST_PX, Math.floor(MAX_POPUP_PX - rest))}px`;
  // A list that scrolls with no button inside it still has to be reachable with the keyboard.
  const needsStop = list.scrollHeight > list.clientHeight + 1 && !list.querySelector("button");
  if (needsStop) {
    list.tabIndex = 0;
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", "Names on this page");
  } else {
    list.removeAttribute("tabindex");
    list.removeAttribute("role");
    list.removeAttribute("aria-label");
  }
}

function hintNodes(): Array<string | HTMLElement> {
  // The same words as WRONG_NAME_HINT, with the three keys drawn as keycaps.
  const [before = "", after = ""] = WRONG_NAME_HINT.split("Alt+Shift+N");
  return [before, el("kbd", "", "Alt"), "+", el("kbd", "", "Shift"), "+", el("kbd", "", "N"), after];
}

function showHint(row: HTMLElement, announce: boolean): void {
  for (const other of document.querySelectorAll<HTMLElement>("#names .name-hint")) {
    if (!row.contains(other)) other.replaceChildren();
  }
  const hint = row.querySelector<HTMLElement>(".name-hint");
  if (!hint) return;
  row.querySelector("button")?.setAttribute("aria-describedby", hint.id);
  if (!announce) {
    hint.replaceChildren(...hintNodes());
    return;
  }
  // Cleared first, so pressing the same button twice is read out twice.
  hint.replaceChildren();
  window.setTimeout(() => {
    hint.replaceChildren(...hintNodes());
    revealHint(row, hint);
  }, 50);
}

/** Scrolls the list so a row and the hint under it show together; if both cannot fit, the hint wins. */
function revealHint(row: HTMLElement, hint: HTMLElement): void {
  const list = $("names");
  // Both offsets are measured from the list, which is the rows' positioned ancestor (popup.css).
  const top = row.offsetTop - 2;
  const bottom = hint.offsetTop + hint.offsetHeight + 2;
  if (top >= list.scrollTop && bottom <= list.scrollTop + list.clientHeight) return;
  const fits = bottom - top <= list.clientHeight;
  list.scrollTo({ top: fits ? top : bottom - list.clientHeight, behavior: reducedMotion() ? "auto" : "smooth" });
}

function focusAfterRemove(index: number): void {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>("#names .wrong")];
  const next = buttons[Math.min(index, buttons.length - 1)];
  (next ?? document.querySelector<HTMLElement>("#sources > summary"))?.focus();
}

async function markWrong(entry: NameEntry, row: HTMLElement): Promise<void> {
  if (row.dataset.busy) return;
  row.dataset.busy = "1";
  let removed = false;
  try {
    removed = await onWrongName(entry.id);
  } catch (err) {
    console.warn("[Sayable] wrong name", err);
  }
  delete row.dataset.busy;
  const m = model;
  if (!removed || !m?.state) {
    hintId = entry.id;
    showHint(row, true);
    return;
  }
  // The name is gone from the page: the row slides out and the counts go down by one.
  edited = true;
  const index = [...document.querySelectorAll("#names .wrong")].indexOf(row.querySelector(".wrong") as Element);
  const next = withoutName(m.state.counts, m.names, entry.id);
  const finish = () => {
    if (model !== m || !m.state) return;
    m.state = { ...m.state, counts: next.counts };
    m.names = next.names;
    if (hintId === entry.id) hintId = "";
    render();
    focusAfterRemove(index);
    $("names-status").textContent = `Removed the name ${entry.label}.`;
  };
  if (reducedMotion()) {
    finish();
    return;
  }
  row.classList.add("leaving");
  window.setTimeout(finish, 160);
}

function nameRow(entry: NameEntry, group: SourceGroup, order: number): HTMLElement {
  const row = el("li", "name");
  row.dataset.id = entry.id;
  row.style.setProperty("--i", String(Math.min(order, STAGGER_MAX)));
  row.append(el("span", "name-text", entry.label));
  if (group.canMarkWrong) {
    const button = el("button", "wrong", "Wrong name");
    button.type = "button";
    button.setAttribute("aria-label", wrongNameLabel(entry.label));
    button.addEventListener("click", () => void markWrong(entry, row));
    // The hint's box is here before its words, so a screen reader reads them out when they arrive.
    const hint = el("p", "name-hint");
    hint.id = `hint-${order}`;
    hint.setAttribute("aria-live", "polite");
    row.append(button, hint);
  }
  return row;
}

function renderSources(groups: SourceGroup[], more: number): void {
  const details = $<HTMLDetailsElement>("sources");
  const has = groups.length > 0;
  details.hidden = !has;
  details.inert = !has;
  if (!has) details.open = false;
  const key = JSON.stringify([groups, more]);
  if (key === shown.sources) return;
  shown.sources = key;

  const list = $("names");
  const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("#names [data-id]")?.dataset.id;
  let order = 0;
  list.replaceChildren(
    ...groups.map((group) => {
      const box = el("div", "group");
      const head = el("h2", "group-head");
      head.id = `group-${group.source}`;
      head.style.setProperty("--i", String(Math.min(order++, STAGGER_MAX)));
      head.insertAdjacentHTML("beforeend", inlineIcon(SOURCE_ICONS[group.source]));
      const n = el("span", "group-count");
      const digits = el("span", "", String(group.count));
      digits.setAttribute("aria-hidden", "true");
      n.append(digits, el("span", "sr-only", `, ${nameCount(group.count)}`));
      head.append(el("span", "", group.label), n);
      box.append(head);
      if (group.names.length > 0) {
        const rows = el("ul", "group-names");
        rows.setAttribute("aria-labelledby", head.id);
        rows.append(...group.names.map((entry) => nameRow(entry, group, order++)));
        box.append(rows);
      }
      return box;
    }),
  );
  if (more > 0) {
    const line = el("p", "hint frames", framesLine(more));
    line.style.setProperty("--i", String(Math.min(order, STAGGER_MAX)));
    list.append(line);
  }
  const hinted = hintId ? list.querySelector<HTMLElement>(`[data-id="${CSS.escape(hintId)}"]`) : null;
  if (hinted) showHint(hinted, false);
  if (focused) list.querySelector<HTMLElement>(`[data-id="${CSS.escape(focused)}"] button`)?.focus();
  fitList();
}

function renderSwitches(m: Model): void {
  const set = (id: string, on: boolean) => {
    const input = $<HTMLInputElement>(id);
    input.checked = on;
    input.disabled = !m.canSave;
  };
  // Where Sayable cannot run there is no site setting to show: those two switches rest at off.
  set("s-enabled", m.canSave && m.site.enabled);
  set("s-tags", m.settings.showTags);
  set("s-keep", m.canSave && m.site.keepOnDevice);
}

function render(): void {
  const m = model;
  if (!m) return;
  const app = $("app");
  const fresh = app.dataset.view === "loading";
  const input: PopupInput = { supported: m.page.supported, failed: m.failed, state: m.state, site: m.site, settings: m.settings };
  const status = statusView(input);
  const where = whereView(input);
  const groups = where ? sourceGroups(m.state?.counts, m.names) : [];
  const more = where ? namesInFrames(m.state?.counts, m.names) : 0;

  renderStatus(status, m.page.host, groups.length === 0, fresh);
  renderWhere(where, fresh);
  renderSources(groups, more);
  renderSwitches(m);
  // Setting the model up only matters while Sayable is on and can run here.
  $("setup").hidden = !(needsSetup(m.device) && m.page.supported && !m.failed && onEverywhere(m.settings));
  fitList();

  // A part this state hides never got words: its loading block goes with the rest.
  if (fresh) for (const block of document.querySelectorAll(".skeleton")) block.remove();
  app.dataset.view = "ready";
  $("main").setAttribute("aria-busy", "false");
}

// ---------------------------------------------------------------- controls

function saveFailed(err: unknown): void {
  console.warn("[Sayable] could not save a setting", err);
  const line = $("save-error");
  line.textContent = "";
  window.setTimeout(() => (line.textContent = "Sayable couldn't save that change. Try again."), 50);
}

/** A switch changes the popup at once, then saves. A failed save puts the switch back and says so. */
function bindSwitch(id: string, change: (m: Model, on: boolean) => Promise<void>): void {
  const input = $<HTMLInputElement>(id);
  input.addEventListener("change", () => {
    const m = model;
    if (!m) return;
    const before = { site: m.site, settings: m.settings };
    const saved = change(m, input.checked);
    render();
    saved.then(
      () => ($("save-error").textContent = ""),
      (err: unknown) => {
        m.site = before.site;
        m.settings = before.settings;
        render();
        saveFailed(err);
      },
    );
  });
}

function saveSite(m: Model, patch: Partial<SiteSettings>): Promise<void> {
  m.site = { ...m.site, ...patch };
  return store.set({ [siteKey(m.page.siteHost)]: m.site });
}

function openOptions(hash = ""): void {
  // openOptionsPage goes to an options tab that is already open; a section link needs a tab of its own.
  const opened = hash ? chrome.tabs.create({ url: chrome.runtime.getURL(`options.html${hash}`) }) : chrome.runtime.openOptionsPage();
  Promise.resolve(opened).catch((err: unknown) => console.warn("[Sayable] options page", err));
}

function setOpen(open: boolean): void {
  const details = $<HTMLDetailsElement>("sources");
  const list = $("names");
  details.open = open;
  if (!open) return;
  // Sized in the same turn as the opening, so the popup never shows one frame at full length.
  fitList();
  list.scrollTop = 0;
  list.classList.add("stagger");
  window.setTimeout(() => list.classList.remove("stagger"), STAGGER_CLEAR_MS);
}

function bind(): void {
  for (const slot of document.querySelectorAll<HTMLElement>("[data-icon]")) {
    const svg = ICONS[slot.dataset.icon ?? ""];
    if (svg) slot.outerHTML = inlineIcon(svg);
  }
  $("settings").addEventListener("click", () => openOptions());
  $("open-settings").addEventListener("click", () => openOptions());
  $("setup-go").addEventListener("click", () => openOptions("#where"));
  $("all-settings").addEventListener("click", (e) => {
    // A plain click reuses an open options tab; a modified click keeps the link's own behavior.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openOptions();
  });
  document.querySelector<HTMLElement>("#sources > summary")?.addEventListener("click", (e) => {
    e.preventDefault();
    setOpen(!$<HTMLDetailsElement>("sources").open);
  });
  bindSwitch("s-enabled", (m, on) => saveSite(m, { enabled: on }));
  bindSwitch("s-keep", (m, on) => saveSite(m, { keepOnDevice: on }));
  bindSwitch("s-tags", async (m, on) => {
    m.settings = { ...m.settings, showTags: on };
    // Read again before writing, so a change made on the options page is kept.
    const got = await store.get(SETTINGS_KEY);
    m.settings = { ...readGlobal(got[SETTINGS_KEY]), showTags: on };
    await store.set({ [SETTINGS_KEY]: m.settings });
  });
}

async function start(): Promise<void> {
  bind();
  // The card keeps its loading height, so a state that hides the names list does not move the switches
  // below. The computed height is the laid-out one: the opening animation's scale does not change it.
  const card = $("page");
  card.style.minHeight = getComputedStyle(card).height;
  try {
    model = await load();
  } catch (err) {
    // Technical detail goes to the console; the popup says it in plain words.
    console.error("[Sayable] popup failed", err);
    model = {
      page: { supported: true, host: "", siteHost: "" },
      tabId: undefined,
      failed: true,
      state: null,
      names: null,
      site: DEFAULT_SITE_SETTINGS,
      settings: DEFAULT_GLOBAL_SETTINGS,
      device: "unknown",
      canSave: false,
    };
  }
  render();
  window.setInterval(() => void refresh().catch((err: unknown) => console.warn("[Sayable] refresh", err)), REFRESH_MS);
}

void start();
