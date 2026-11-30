// Local name cache (step 0). One storage key per element signature, so frames never race on a shared object.
// Model and rule names expire after 30 days and are evicted oldest-first past 5,000 entries.
// Names the user typed and "Wrong" marks never expire.

import type { Confidence, LabelSource } from "./contracts";

export interface CacheEntry {
  label: string;
  confidence: Confidence;
  source: LabelSource;
  /** Last time this entry was written or used, in ms. */
  ts: number;
  promptVersion: string;
  /** The user marked this name wrong: never name this control again. */
  wrong?: boolean;
  /**
   * The site a name the user typed belongs to, for the options page's "Names you typed". Local only: it lives
   * in chrome.storage.local and is never sent anywhere (the shared cache writes only name, step and counts).
   */
  host?: string;
}

/** The subset of chrome.storage.local the cache needs, so tests can pass a Map-backed fake. */
export interface KeyValueStore {
  get(keys: string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

export const CACHE_PREFIX = "c:";
/** 30 days: long enough that a site you use weekly never waits on a model, short enough to pick up better prompts. */
export const TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** About 1 MB of storage at roughly 200 bytes an entry. */
export const MAX_ENTRIES = 5000;

const pinned = (e: CacheEntry): boolean => e.source === "user" || e.wrong === true;

/** Fields that make up an element signature. No page text beyond the nearest heading, no values. */
export interface SignatureParts {
  origin: string;
  tag: string;
  role: string;
  /** Whitelisted attributes, already capped. Sorted inside signatureOf. */
  attrs: Record<string, string>;
  iconKey: string;
  heading: string;
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** sha256(origin | tag | role | sorted whitelisted attrs | iconKey | nearest heading). */
export function signatureOf(p: SignatureParts): Promise<string> {
  const attrs = Object.keys(p.attrs)
    .sort()
    .map((k) => `${k}=${p.attrs[k]}`)
    .join("&");
  return sha256Hex([p.origin, p.tag, p.role, attrs, p.iconKey, p.heading].join("|"));
}

export class LabelCache {
  constructor(
    private readonly store: KeyValueStore,
    private readonly promptVersion: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns usable entries by signature. Expired entries and entries from an older prompt version are skipped. */
  async getMany(signatures: string[]): Promise<Map<string, CacheEntry>> {
    const out = new Map<string, CacheEntry>();
    if (signatures.length === 0) return out;
    const raw = await this.store.get(signatures.map((s) => CACHE_PREFIX + s));
    for (const s of signatures) {
      const e = raw[CACHE_PREFIX + s] as CacheEntry | undefined;
      if (!e) continue;
      if (pinned(e)) {
        out.set(s, e);
        continue;
      }
      if (e.promptVersion !== this.promptVersion || this.now() - e.ts > TTL_MS) continue;
      out.set(s, e);
    }
    return out;
  }

  async put(signature: string, entry: Omit<CacheEntry, "ts" | "promptVersion">): Promise<void> {
    await this.store.set({ [CACHE_PREFIX + signature]: { ...entry, ts: this.now(), promptVersion: this.promptVersion } });
  }

  /** The user's own name always wins and never expires. */
  setUserName(signature: string, label: string, host?: string): Promise<void> {
    return this.put(signature, host ? { label, confidence: "high", source: "user", host } : { label, confidence: "high", source: "user" });
  }

  /** "Wrong": remove the name and never suggest one for this control again. */
  markWrong(signature: string): Promise<void> {
    return this.put(signature, { label: "", confidence: "low", source: "user", wrong: true });
  }

  /** Drops expired entries, then the oldest unpinned ones past MAX_ENTRIES. Returns how many were removed. */
  async evict(): Promise<number> {
    const all = await this.store.get(null);
    const entries = Object.entries(all).filter(([k]) => k.startsWith(CACHE_PREFIX)) as Array<[string, CacheEntry]>;
    const now = this.now();
    const drop = new Set<string>();
    const live: Array<[string, CacheEntry]> = [];
    for (const [k, e] of entries) {
      if (pinned(e)) continue;
      if (now - e.ts > TTL_MS) drop.add(k);
      else live.push([k, e]);
    }
    const pinnedCount = entries.length - live.length - drop.size;
    const room = Math.max(0, MAX_ENTRIES - pinnedCount);
    if (live.length > room) {
      live.sort((a, b) => a[1].ts - b[1].ts);
      for (const [k] of live.slice(0, live.length - room)) drop.add(k);
    }
    if (drop.size) await this.store.remove([...drop]);
    return drop.size;
  }
}

/** chrome.storage.local as a KeyValueStore. */
export const chromeStore = (): KeyValueStore => ({
  get: (keys) => chrome.storage.local.get(keys),
  set: (items) => chrome.storage.local.set(items),
  remove: (keys) => chrome.storage.local.remove(keys),
});

/** In-memory store for tests. */
export function memoryStore(): KeyValueStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async get(keys) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of data) if (!keys || keys.includes(k)) out[k] = v;
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) data.set(k, v);
    },
    async remove(keys) {
      for (const k of keys) data.delete(k);
    },
  };
}
