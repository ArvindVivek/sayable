// Options page logic with no DOM: what each section shows, worked out from chrome.storage.local.
// Kept apart from options.ts so tests can check every list and every sentence without a browser.

import {
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_SITE_SETTINGS,
  type CloudLogEntry,
  type DeviceStatus,
  type GlobalSettings,
  type SiteSettings,
} from "../shared/contracts";
import { CACHE_PREFIX, type CacheEntry } from "../shared/cache";

/** `enabled` is being added to GlobalSettings; until then it lives here. Undefined means on. */
export type PageSettings = GlobalSettings & { enabled?: boolean };
/** `host` is being added to CacheEntry and may be absent on older entries. */
export type PageCacheEntry = CacheEntry & { host?: string };

export const SITE_PREFIX = "site:";
/** The page shows the newest 50 requests: enough to check what was sent lately, short enough to read. */
export const LOG_SHOWN = 50;

export function readSettings(raw: unknown): PageSettings {
  return { ...DEFAULT_GLOBAL_SETTINGS, ...(isObject(raw) ? (raw as Partial<PageSettings>) : {}) };
}

export function namingOn(s: PageSettings): boolean {
  return s.enabled !== false;
}

/** Writes one field and keeps every other one, including fields this page does not know about. */
export function withSetting<K extends keyof PageSettings>(current: unknown, key: K, value: PageSettings[K]): PageSettings {
  return { ...readSettings(current), [key]: value };
}

/** Hosts kept on this computer, A to Z. */
export function keptSites(all: Record<string, unknown>): string[] {
  const hosts: string[] = [];
  for (const [key, value] of Object.entries(all)) {
    if (key.startsWith(SITE_PREFIX) && isObject(value) && (value as Partial<SiteSettings>).keepOnDevice === true) {
      hosts.push(key.slice(SITE_PREFIX.length));
    }
  }
  return hosts.sort((a, b) => a.localeCompare(b));
}

/** "Remove" from the kept list: stop keeping it on this computer, leave whether Sayable runs there alone. */
export function unkeep(current: unknown): SiteSettings {
  return { ...DEFAULT_SITE_SETTINGS, ...(isObject(current) ? (current as Partial<SiteSettings>) : {}), keepOnDevice: false };
}

export interface TypedName {
  key: string;
  label: string;
  host?: string;
  ts: number;
}

/** Names the user typed (not ones marked wrong), newest first. */
export function typedNames(all: Record<string, unknown>): TypedName[] {
  const names: TypedName[] = [];
  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith(CACHE_PREFIX) || !isObject(value)) continue;
    const e = value as Partial<PageCacheEntry>;
    if (e.source !== "user" || e.wrong || typeof e.label !== "string" || !e.label) continue;
    names.push({ key, label: e.label, ts: typeof e.ts === "number" ? e.ts : 0, ...(e.host ? { host: e.host } : {}) });
  }
  return names.sort((a, b) => b.ts - a.ts);
}

/** The stored log is newest first; keep only well-formed entries and the newest LOG_SHOWN. */
export function shownLog(raw: unknown): { total: number; entries: CloudLogEntry[] } {
  const list = Array.isArray(raw)
    ? (raw as unknown[]).filter(
        (e): e is CloudLogEntry => isObject(e) && typeof e.ts === "number" && typeof e.host === "string",
      )
    : [];
  return { total: list.length, entries: list.slice(0, LOG_SHOWN) };
}

export function logCountLine(total: number): string {
  if (total === 1) return "1 request.";
  if (total <= LOG_SHOWN) return `${total} requests, newest first.`;
  return `${total} requests. The newest ${LOG_SHOWN} are shown, newest first.`;
}

export interface NameStats {
  /** Built-in rules and Chrome's built-in model. */
  local: number;
  cloud: number;
  typed: number;
}

/** The hero's three counts, from the names Sayable remembers (`c:` keys). Names marked wrong are not counted. */
export function nameStats(all: Record<string, unknown>): NameStats {
  const stats: NameStats = { local: 0, cloud: 0, typed: 0 };
  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith(CACHE_PREFIX) || !isObject(value)) continue;
    const e = value as Partial<PageCacheEntry>;
    if (e.wrong || typeof e.label !== "string" || !e.label) continue;
    if (e.source === "rule" || e.source === "device") stats.local++;
    else if (e.source === "cloud") stats.cloud++;
    else if (e.source === "user") stats.typed++;
  }
  return stats;
}

/** One request's answer as a short line: the first name, how many more, and how sure the model was. */
export function logSummary(response: unknown): { name: string; confidence?: string } {
  let labels: unknown = null;
  try {
    labels = (JSON.parse(typeof response === "string" ? response : "") as { labels?: unknown }).labels;
  } catch {
    // Not JSON: there is no name to show.
  }
  const named = Array.isArray(labels)
    ? (labels as unknown[]).filter((l): l is { label: string; confidence?: unknown } => isObject(l) && typeof l.label === "string" && l.label.trim() !== "")
    : [];
  const first = named[0];
  if (!first) return { name: "No name came back" };
  const more = named.length - 1;
  const name = more > 0 ? `${first.label} and ${more} more` : first.label;
  return typeof first.confidence === "string" ? { name, confidence: `${first.confidence} confidence` } : { name };
}

/** The row line: "Open cart · shop.example · high confidence · 9:00 AM". */
export function logRowParts(entry: CloudLogEntry, time: string): string[] {
  const s = logSummary(entry.response);
  return [s.name, entry.host, ...(s.confidence ? [s.confidence] : []), time];
}

/** Logged text as people read it: JSON indented, anything else as it was. */
export function readable(text: unknown): string {
  const s = typeof text === "string" ? text : JSON.stringify(text ?? "");
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return s;
  }
}

/** Whole percent, 0 to 100, from the 0..1 the model download reports. */
export function percent(loaded: number): number {
  if (!Number.isFinite(loaded)) return 0;
  return Math.max(0, Math.min(100, Math.floor(loaded * 100)));
}

export function downloadText(loaded: number): string {
  return `Downloading, ${percent(loaded)}%. You can close this tab; the download keeps going.`;
}

export type ModelView = DeviceStatus | "failed";

export function modelMessage(status: ModelView): string {
  switch (status) {
    case "available":
      return "Ready. Names are made on this computer first.";
    case "downloadable":
      return "Chrome's built-in AI model is not on this computer yet. It is a one-time download of about 2 GB. Until then, Sayable uses its built-in rules.";
    case "downloading":
      return downloadText(0);
    case "failed":
      return "The download didn't finish. Check your connection and free disk space, then try again.";
    default:
      return "This computer can't run Chrome's built-in AI. Sayable still names many controls with its built-in rules, and with Google's cloud on public pages if you allow it.";
  }
}

/** Whether the download button shows for this state. */
export function canDownload(status: ModelView): boolean {
  return status === "downloadable" || status === "failed";
}

/** After a row is removed, the index of the row that should take focus, or -1 for the section heading. */
export function nextFocusIndex(removedIndex: number, remaining: number): number {
  if (remaining <= 0) return -1;
  return Math.min(removedIndex, remaining - 1);
}

/** A Lucide SVG file as an inline 20px icon that screen readers skip (the words next to it carry the meaning). */
export function inlineIcon(svg: string): string {
  return svg
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\sclass="[^"]*"/, "")
    .replace("<svg", '<svg class="icon icon-20" aria-hidden="true" focusable="false"')
    .trim();
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
