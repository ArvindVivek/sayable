// The shared name cache (Firestore `names`), minus Firestore itself: doc ids, read validation, and when a
// name may be served, read or written. src/offscreen/shared-store.ts is the Firestore side.
//
// Only names for public pages are ever shared. A name a model gave on one person's public page saves the
// next person a Nano or cloud call for the same control on the same site.

import { agreement, words } from "./agree";
import { sha256Hex } from "./cache";
import type { ControlContext, LabelRequest, LabelResult, LabelSource } from "./contracts";

/** Longest shared name. firestore.rules enforces the same cap. */
export const SHARED_NAME_MAX = 60;
export type SharedStep = "nano" | "cloud";
export type VoteField = "right" | "wrong";

/** A shared name as read back, after validation. */
export interface SharedName {
  name: string;
  step: SharedStep;
  right: number;
  wrong: number;
}

/** The Firestore side, injected so this logic runs in tests without a network. */
export interface SharedNameStore {
  /** Reads the docs that exist. Ids with no doc, or a doc that fails validation, are simply missing. */
  read(ids: string[]): Promise<Map<string, unknown>>;
  /** Creates a doc once. A doc that already exists is left alone (the rules refuse the write). */
  create(id: string, name: string, step: SharedStep): Promise<void>;
  /** Adds this user's one vote to a counter. A repeat vote is refused by the rules and ignored. */
  vote(id: string, field: VoteField): Promise<void>;
}

/** Counters come from other people's writes; anything past this is treated as junk, not as trust. */
const MAX_COUNT = 1_000_000;

/** Doc id: sha256hex(origin + "|" + the control's local signature). The origin is never stored in the doc. */
export const sharedDocId = (origin: string, sig: string): Promise<string> => sha256Hex(`${origin}|${sig}`);

/** Plain text only: no markup characters, no control characters, no edge spaces, 1-60 chars. */
export function isPlainName(s: unknown): s is string {
  return (
    typeof s === "string" &&
    s.length >= 1 &&
    s.length <= SHARED_NAME_MAX &&
    s.trim() === s &&
    // eslint-disable-next-line no-control-regex
    !/[<>\u0000-\u001f\u007f]/.test(s)
  );
}

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MAX_COUNT;

/** Validates a doc read from Firestore. Anyone signed in can write one, so nothing is trusted. */
export function validateShared(data: unknown): SharedName | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (!isPlainName(d.name) || (d.step !== "nano" && d.step !== "cloud") || !isCount(d.right) || !isCount(d.wrong)) {
    return null;
  }
  return { name: d.name, step: d.step, right: d.right, wrong: d.wrong };
}

/**
 * Served only after at least two people's own models gave the same name, and while "wrong" votes are under
 * half the "right" ones. One writer alone can never get a name served: the first "right" needs a second
 * person's Nano or cloud call to agree.
 */
export const servable = (n: SharedName): boolean => n.right >= 2 && n.wrong * 2 < n.right;

/** Same name after normalizing (case, punctuation, plural "s"), so "Close dialog" matches "close dialogs". */
export const sameName = (a: string, b: string): boolean => words(a).join(" ") === words(b).join(" ");

/**
 * Words a shared name may use without the control's own markup saying them: generic control actions and
 * objects. Anything else must come from the key-covered inputs (tag attributes, icon key, heading), which are
 * the same on every visit to the page, never from nearby text, which can hold a person's name or message.
 */
const GENERIC_WORDS = new Set(
  words(
    "close open next previous back forward search menu delete remove play pause stop mute unmute volume share add " +
      "save edit cart bag basket wishlist favorite like dislike dialog modal window photo image picture video " +
      "settings options more filter sort print download upload copy send submit cancel expand collapse show hide " +
      "home account profile help info information notification message comment reply post chat call page " +
      "item list grid view zoom in out up down left right top bottom first last scroll slide tab panel section " +
      "sign log language theme dark light mode full screen refresh reload retry undo redo clear reset go start " +
      "finish done ok yes no new create link map location calendar date time user cookie banner " +
      "quantity size color gallery carousel slideshow star rating rate review contact phone email",
  ),
);
const FILLER_WORDS = new Set(["to", "the", "a", "an", "of", "this", "that", "for", "on", "from", "my", "your", "and", "with", "by", "at", "or"]);

/** May this name leave the device? Every word must be a generic control word or come from the key-covered inputs. */
export function publishable(name: string, c: ControlContext): boolean {
  const covered = new Set(words(`${c.tag} ${c.iconKey} ${c.heading}`));
  return words(name).every((w) => FILLER_WORDS.has(w) || GENERIC_WORDS.has(w) || covered.has(w));
}

/**
 * The shared cache runs only for a public page whose request the service worker vouched for, with the
 * cloud allowed (it is a cloud service too), the Remote Config switch on, and a page origin to key on.
 */
export function sharingAllowed(req: LabelRequest, sharedCacheEnabled: boolean): req is LabelRequest & { origin: string } {
  return !req.isPrivate && req.cloudAllowed && sharedCacheEnabled && typeof req.origin === "string" && req.origin.length > 0;
}

/** Which ladder step wrote a name, or null for a source that is never shared (rules, the user's own names). */
export function stepOf(source: LabelSource): SharedStep | null {
  if (source === "device") return "nano";
  if (source === "cloud") return "cloud";
  return null;
}

export interface SharedLookup {
  /** Names served from the cache, with source "shared". */
  hits: LabelResult[];
  /** Controls still to be named by Nano or the cloud. */
  rest: ControlContext[];
  /** Doc id per prompt id, for the controls that have a signature, so the write after naming reuses them. */
  ids: Map<string, string>;
  /** Valid docs that were read but not served, by doc id, so a matching name from this client's model can vote for them. */
  existing: Map<string, SharedName>;
  /** True when the read worked, so a missing doc really is missing and may be created. */
  readOk: boolean;
}

/**
 * Step 2.5 of the ladder: checks the shared cache before Nano or the cloud. Every failure (no network,
 * no sign-in, a rules refusal) falls through to the normal ladder.
 */
export async function lookupShared(req: LabelRequest, enabled: boolean, store: SharedNameStore | null): Promise<SharedLookup> {
  const none: SharedLookup = { hits: [], rest: req.controls, ids: new Map(), existing: new Map(), readOk: false };
  if (!store || !sharingAllowed(req, enabled)) return none;
  const ids = new Map<string, string>();
  for (const c of req.controls) if (c.sig) ids.set(c.id, await sharedDocId(req.origin, c.sig));
  if (ids.size === 0) return none;
  let docs: Map<string, unknown>;
  try {
    docs = await store.read([...new Set(ids.values())]);
  } catch (err) {
    console.info("[Sayable] shared names unavailable", err);
    return { ...none, ids };
  }
  const hits: LabelResult[] = [];
  const rest: ControlContext[] = [];
  const existing = new Map<string, SharedName>();
  for (const c of req.controls) {
    const id = ids.get(c.id);
    const shared = id ? validateShared(docs.get(id)) : null;
    if (id && shared) existing.set(id, shared);
    // The same local check a Nano answer gets: a name that would lose confidence here (a page noun standing in
    // for what the control acts on, as in "Next jacket", or an action the markup contradicts) is a miss.
    if (shared && servable(shared) && agreement(shared.name, shared.name, c, req.pageTitle, "medium").confidence === "medium") {
      // Medium, not high: other people's models named it and few called it wrong. Being served is not a vote.
      hits.push({ id: c.id, label: shared.name, confidence: "medium", source: "shared" });
    } else {
      rest.push(c);
    }
  }
  return { hits, rest, ids, existing, readOk: true };
}

/**
 * After Nano or the cloud named controls (only names that met the floor are passed in): a name equal to an
 * existing shared name is this client's independent "right" vote; a control with no shared name gets one,
 * if every word of the name may leave the device (see publishable). Fire and forget: a failed write never
 * affects the page.
 */
export function publishShared(
  req: LabelRequest,
  enabled: boolean,
  store: SharedNameStore | null,
  lookup: Pick<SharedLookup, "ids" | "existing" | "readOk">,
  named: LabelResult[],
): void {
  if (!store || !sharingAllowed(req, enabled)) return;
  for (const l of named) {
    const id = lookup.ids.get(l.id);
    const step = stepOf(l.source);
    if (!id || !step || !isPlainName(l.label)) continue;
    const prior = lookup.existing.get(id);
    if (prior) {
      if (sameName(prior.name, l.label)) void store.vote(id, "right").catch(() => {});
      continue;
    }
    const c = req.controls.find((x) => x.id === l.id);
    if (!lookup.readOk || !c || !publishable(l.label, c)) continue;
    void store.create(id, l.label, step).catch(() => {});
  }
}
