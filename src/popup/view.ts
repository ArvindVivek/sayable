// The popup's words and lists as pure functions: no DOM and no chrome calls, so every sentence is unit tested
// (tests/popup.test.ts). popup.ts only puts what these return on the screen.

import {
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_SITE_SETTINGS,
  type DeviceStatus,
  type GlobalSettings,
  type LabelSource,
  type SiteSettings,
  type TabState,
} from "../shared/contracts";

/** The sources are always listed in this order. */
export const SOURCE_ORDER: readonly LabelSource[] = ["rule", "device", "cloud", "cache", "user", "shared"];

export const SOURCE_LABELS: Record<LabelSource, string> = {
  rule: "Built-in rules",
  device: "AI on this computer",
  cloud: "Google's cloud",
  cache: "Remembered from before",
  user: "Named by you",
  shared: "Named by others on this site",
};

/** Counts as they arrive: a state saved before a source existed may not have its key. */
export type Counts = Partial<Record<LabelSource, number>>;

function count(counts: Counts | undefined, source: LabelSource): number {
  const n = Math.floor(Number(counts?.[source]));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function totalNamed(counts: Counts | undefined): number {
  return SOURCE_ORDER.reduce((sum, s) => sum + count(counts, s), 0);
}

// ------------------------------------------------------------------ the page

export interface PageInfo {
  /** False on a page Chrome keeps extensions out of: its own pages and the Web Store. */
  supported: boolean;
  /** The site name shown above the sentence. Empty on a blocked page. */
  host: string;
  /** The hostname the `site:<host>` settings key uses. Empty for a file. */
  siteHost: string;
}

export function pageInfo(url: string | undefined): PageInfo {
  const blocked: PageInfo = { supported: false, host: "", siteHost: "" };
  let parsed: URL;
  try {
    parsed = new URL(url ?? "");
  } catch {
    return blocked;
  }
  if (parsed.protocol === "file:") return { supported: true, host: "A file on this computer", siteHost: parsed.hostname };
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return blocked;
  const host = parsed.hostname;
  // Content scripts never run on the Web Store, old address or new.
  if (host === "chromewebstore.google.com" || (host === "chrome.google.com" && parsed.pathname.startsWith("/webstore"))) return blocked;
  return { supported: true, host, siteHost: host };
}

// ------------------------------------------------------------------ settings

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The stored `settings` value with every missing field filled in. Fields this page does not know are kept. */
export function readGlobal(raw: unknown): GlobalSettings {
  return { ...DEFAULT_GLOBAL_SETTINGS, ...(isObject(raw) ? (raw as Partial<GlobalSettings>) : {}) };
}

/** The stored `site:<host>` value with every missing field filled in. */
export function readSite(raw: unknown): SiteSettings {
  return { ...DEFAULT_SITE_SETTINGS, ...(isObject(raw) ? (raw as Partial<SiteSettings>) : {}) };
}

/** "Name controls on every site": a missing value means on. */
export function onEverywhere(settings: GlobalSettings): boolean {
  return settings.enabled !== false;
}

/** The setup row shows only when the model can be downloaded and is not here yet. */
export function needsSetup(status: DeviceStatus): boolean {
  return status === "downloadable" || status === "downloading";
}

// -------------------------------------------------------- the status sentence

export interface PopupInput {
  /** From `pageInfo`. */
  supported: boolean;
  /** Loading threw, or the tab's state never came on a page Sayable can run on. */
  failed: boolean;
  state: Pick<TabState, "counts" | "unnamed" | "pending" | "isPrivate" | "privateReason"> | null;
  site: SiteSettings;
  settings: GlobalSettings;
}

export type StatusKind = "named" | "working" | "unnamed-only" | "clear" | "off-site" | "off-all" | "blocked" | "error";

export interface StatusView {
  kind: StatusKind;
  /** The sentence in pieces: a number is a count the popup ticks up to. `text` is the pieces joined. */
  parts: Array<string | number>;
  text: string;
  /** A quiet second line under the sentence, or "". */
  detail: string;
  /** "Open settings" shows only when Sayable is off for every site. */
  action: "open-settings" | "";
}

function status(kind: StatusKind, parts: Array<string | number>, detail = "", action: StatusView["action"] = ""): StatusView {
  return { kind, parts, text: parts.join(""), detail, action };
}

export function statusView(input: PopupInput): StatusView {
  if (!input.supported) {
    return status("blocked", ["Sayable can't run on this page."], "Chrome doesn't let extensions change its own pages or the Web Store.");
  }
  if (!onEverywhere(input.settings)) return status("off-all", ["Sayable is off for every site."], "", "open-settings");
  if (!input.site.enabled) return status("off-site", ["Sayable is off on this site."], "Turn on “Name controls on this site” below to start.");
  if (input.failed || !input.state) return status("error", ["Sayable couldn't load. Close this window and open it again."]);

  const named = totalNamed(input.state.counts);
  const unnamed = Math.max(0, Math.floor(Number(input.state.unnamed)) || 0);
  const pending = Math.max(0, Math.floor(Number(input.state.pending)) || 0);
  // While the model is still answering, nothing is known to be "all named" yet.
  if (named === 0 && pending > 0) {
    return status("working", [pending, pending === 1 ? " control being named…" : " controls being named…"]);
  }
  if (named === 0 && unnamed === 0) return status("clear", ["Every button and link on this page already has a name."]);
  if (named === 0) {
    return status("unnamed-only", [unnamed, unnamed === 1 ? " control on this page still has no name." : " controls on this page still have no name."]);
  }
  const parts: Array<string | number> = [named, named === 1 ? " control named on this page." : " controls named on this page."];
  if (unnamed > 0) parts.push(" ", unnamed, unnamed === 1 ? " still has no name." : " still have no name.");
  return status("named", parts, pending > 0 ? `Still naming ${pending}…` : "");
}

// ----------------------------------------------------------- the "where" line

export type WhereKind = "private" | "cloud" | "shared" | "rules" | "device" | "none";
/** Lucide icon names. */
export type WhereIcon = "lock" | "cloud" | "users" | "list-checks" | "cpu" | "check";

export interface WhereView {
  kind: WhereKind;
  icon: WhereIcon;
  text: string;
  /** "See what was sent", only on the cloud line. */
  link: { text: string; href: string } | null;
  /** Private page only: why the page is private, for example "This page has a password field." */
  reason: string;
}

export const nameCount = (n: number): string => (n === 1 ? "1 name" : `${n} names`);

/** Where this page's names were made. Null when there is nothing to say: Sayable is off, blocked, or failed. */
export function whereView(input: PopupInput): WhereView | null {
  if (!input.supported || input.failed || !input.state) return null;
  if (!onEverywhere(input.settings) || !input.site.enabled) return null;
  const { counts } = input.state;
  const where = (kind: WhereKind, icon: WhereIcon, text: string, link: WhereView["link"] = null, reason = ""): WhereView => ({ kind, icon, text, link, reason });

  if (input.state.isPrivate) {
    return where("private", "lock", "Private page. Nothing from this page leaves this computer.", null, String(input.state.privateReason ?? "").trim());
  }
  const total = totalNamed(counts);
  const cloud = count(counts, "cloud");
  const shared = count(counts, "shared");
  if (cloud > 0) return where("cloud", "cloud", `${nameCount(cloud)} came from Google's cloud.`, { text: "See what was sent", href: "options.html#sent" });
  // A shared name was made by someone else, so "made on this computer" would not be true.
  if (shared > 0) return where("shared", "users", `${nameCount(shared)} came from other people on this site.`);
  if (total === 0) return where("none", "check", "Nothing was added to this page.");
  if (count(counts, "rule") === total) {
    return where("rules", "list-checks", total === 1 ? "The name came from built-in rules. No AI was needed." : "All names came from built-in rules. No AI was needed.");
  }
  return where("device", "cpu", total === 1 ? "The name was made on this computer." : "All names were made on this computer.");
}

// ------------------------------------------------- "Where the names came from"

/** One row of the content script's "sayable:list-names" reply. */
export interface NameEntry {
  id: string;
  label: string;
  source: LabelSource;
}

/**
 * Reads the reply to "sayable:list-names". Null means there is no list (an old content script, a page
 * that cannot be reached): the popup then shows the counts with no rows under them.
 */
export function parseNames(raw: unknown): NameEntry[] | null {
  if (!isObject(raw) || !Array.isArray(raw.names)) return null;
  const out: NameEntry[] = [];
  for (const item of raw.names as unknown[]) {
    if (!isObject(item)) continue;
    const { id, label, source } = item;
    if (typeof id !== "string" || !id || typeof label !== "string" || !label.trim()) continue;
    if (!SOURCE_ORDER.includes(source as LabelSource)) continue;
    out.push({ id, label: label.trim(), source: source as LabelSource });
  }
  return out;
}

export interface SourceGroup {
  source: LabelSource;
  label: string;
  count: number;
  /** The names listed under the group. Empty when there is no list. */
  names: NameEntry[];
  /** False for names the user typed: those have no "Wrong name" button. */
  canMarkWrong: boolean;
}

/** One group per source that was used, in the fixed order. */
export function sourceGroups(counts: Counts | undefined, list: NameEntry[] | null): SourceGroup[] {
  const groups: SourceGroup[] = [];
  for (const source of SOURCE_ORDER) {
    const rows = list ? list.filter((n) => n.source === source) : [];
    const n = Math.max(count(counts, source), rows.length);
    if (n > 0) groups.push({ source, label: SOURCE_LABELS[source], count: n, names: rows, canMarkWrong: source !== "user" });
  }
  return groups;
}

/** How many counted names are missing from the list: they sit in frames the top frame cannot list. */
export function namesInFrames(counts: Counts | undefined, list: NameEntry[] | null): number {
  if (!list) return 0;
  return SOURCE_ORDER.reduce((sum, s) => sum + Math.max(0, count(counts, s) - list.filter((n) => n.source === s).length), 0);
}

export function framesLine(n: number): string {
  return n === 1 ? "1 more is inside an embedded frame." : `${n} more are inside embedded frames.`;
}

/** The accessible name of a row's button: it says which name. */
export function wrongNameLabel(label: string): string {
  return `Wrong name: ${label}`;
}

/** Shown next to a row when "Wrong name" could not remove the name itself. */
export const WRONG_NAME_HINT = "To fix it now, move to that control on the page, press Alt+Shift+N and type the right name.";

/** After a name was removed: the list without it and its source's count lowered by one. */
export function withoutName(counts: Counts | undefined, list: NameEntry[] | null, id: string): { counts: Record<LabelSource, number>; names: NameEntry[] | null } {
  const next = Object.fromEntries(SOURCE_ORDER.map((s) => [s, count(counts, s)])) as Record<LabelSource, number>;
  const gone = list?.find((n) => n.id === id);
  if (!gone) return { counts: next, names: list };
  next[gone.source] = Math.max(0, next[gone.source] - 1);
  return { counts: next, names: (list ?? []).filter((n) => n.id !== id) };
}

// --------------------------------------------------------------------- motion

/** A count on its way from `from` to `to`: fast at first, slowing into place. `t` runs from 0 to 1. */
export function tickValue(from: number, to: number, t: number): number {
  if (t >= 1) return to;
  if (t <= 0) return from;
  return Math.round(from + (to - from) * (1 - Math.pow(1 - t, 3)));
}

/** A Lucide SVG file as an inline 16px icon that screen readers skip (the words next to it carry the meaning). */
export function inlineIcon(svg: string): string {
  return svg
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\sclass="[^"]*"/, "")
    .replace("<svg", '<svg class="icon" aria-hidden="true" focusable="false"')
    .trim();
}
