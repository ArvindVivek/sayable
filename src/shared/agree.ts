// The on-device cross-check. Gemini Nano names each control twice, once from the text context alone (step 3)
// and once with the image crop (step 4). A Nano name is applied only when the two answers back each other
// and nothing in the control's own markup contradicts it. Everything else is capped at low, which is never
// applied: on a public page it goes on to the cloud step, and on a private page the control stays unnamed.
// Pure functions, shared by the offscreen document, the eval, and tests.

import type { Confidence, ControlContext, LabelResult } from "./contracts";

/**
 * Action words that mean the same thing for a voice command. A word may sit in two groups ("save" can be a
 * wishlist or a file). Two names agree when their leading words share a group.
 */
const ACTION_GROUPS: Record<string, readonly string[]> = {
  keep: ["add", "save", "wishlist", "favorite", "favourite", "like", "heart", "bookmark", "star", "bag", "cart"],
  file: ["download", "export", "save"],
  dismiss: ["close", "dismiss", "x", "cancel", "hide"],
  back: ["previous", "prev", "back", "left"],
  forward: ["next", "forward", "right"],
  find: ["search", "find"],
  open: ["open", "show", "view", "expand", "menu"],
  remove: ["remove", "delete", "trash", "clear"],
  send: ["send", "submit", "post"],
  share: ["share"],
  print: ["print"],
  filter: ["filter", "sort"],
  edit: ["edit", "rename", "change"],
  play: ["play", "pause", "stop"],
};

const WORD_GROUPS = new Map<string, Set<string>>();
for (const [group, words] of Object.entries(ACTION_GROUPS)) {
  for (const w of words) (WORD_GROUPS.get(w) ?? WORD_GROUPS.set(w, new Set()).get(w)!).add(group);
}

/**
 * Actions whose object is a thing on the screen, not the page's content: a bag or wishlist to add to, a
 * photo to step through. A page noun in their place ("Add jacket", "Previous jacket") is Nano guessing.
 * File, print, share and the rest act on the content itself, so "Download statement" under a "Statements"
 * heading is a real name.
 */
const SCREEN_OBJECT_GROUPS = new Set(["keep", "back", "forward"]);

/** Words that never count as a noun the name introduces. */
const FILLER = new Set(["to", "the", "a", "an", "of", "this", "that", "for", "in", "on", "from", "my", "your", "and", "item", "page"]);

/** Lowercased words with a plural "s" dropped, so "Jackets" and "jacket" match. */
export function words(text: string): string[] {
  // Not "ss", "us", or "is" endings: "previous", "status", and "this" are not plurals.
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).map((w) => (w.length > 3 && /[^sui]s$/.test(w) ? w.slice(0, -1) : w));
}

function groupsOf(word: string | undefined): Set<string> {
  if (!word) return new Set();
  return WORD_GROUPS.get(word) ?? new Set([`=${word}`]);
}

const shares = (a: Set<string>, b: Set<string>) => [...a].some((g) => b.has(g));

/** The control's own markup and the text right next to it, not the page heading or title. */
function ownWords(c: ControlContext): Set<string> {
  return new Set(words(`${c.tag} ${c.iconKey} ${c.nearbyText.join(" ")} ${c.formContext}`));
}

/** Action groups the control's own markup names, for example class="wishlist-btn" names "keep". */
function ownGroups(c: ControlContext): Set<string> {
  const out = new Set<string>();
  for (const w of words(`${c.tag} ${c.iconKey}`)) for (const g of WORD_GROUPS.get(w) ?? []) out.add(g);
  return out;
}

const LOWER: Record<Confidence, Confidence> = { high: "medium", medium: "low", low: "low" };

export interface AgreeVerdict {
  confidence: Confidence;
  /** Why the confidence went down, for the console and the eval. Empty when nothing changed. */
  why: string[];
}

/**
 * Judges the name that would be applied (`main`, the image answer) against the other answer (`other`, text
 * only) and the control's context.
 *
 * - No other answer, or the two lead with different actions: low.
 * - The control's own markup names an action and the name's action is not one of them: low.
 * - The name's only object is a noun from the page heading or title that the control's own markup and
 *   nearby text do not mention (a page noun), and the action is one that acts on something on the screen
 *   (SCREEN_OBJECT_GROUPS: "Previous jacket" on a photo arrow, "Add jacket" on a wishlist heart): low.
 * - The name brings in a page noun beside an object of its own ("Add jacket to wishlist"): one level down,
 *   and one more when the other answer does not use that noun too.
 */
export function agreement(main: string, other: string | undefined, c: ControlContext, pageTitle: string, confidence: Confidence): AgreeVerdict {
  const why: string[] = [];
  if (!main) return { confidence: "low", why };
  if (!other) return { confidence: "low", why: ["only one answer"] };
  const mainWords = words(main);
  const otherWords = words(other);
  if (!shares(groupsOf(mainWords[0]), groupsOf(otherWords[0]))) {
    return { confidence: "low", why: [`text and image disagree (${other} / ${main})`] };
  }
  const own = ownGroups(c);
  if (own.size > 0 && !shares(groupsOf(mainWords[0]), own)) {
    return { confidence: "low", why: [`"${mainWords[0]}" contradicts the control's own markup`] };
  }
  const ownSet = ownWords(c);
  const pageSet = new Set(words(`${c.heading} ${pageTitle}`));
  const introduced = mainWords.slice(1).filter((w) => !FILLER.has(w) && pageSet.has(w) && !ownSet.has(w));
  // The page noun is all the name says besides its action ("Previous jacket" on a photo arrow, "Add jacket" on
  // a wishlist heart): Nano put the product where the control's own object belongs, so the name is a guess.
  const rest = mainWords.slice(1).filter((w) => !FILLER.has(w));
  const actsOnScreen = [...groupsOf(mainWords[0])].every((g) => SCREEN_OBJECT_GROUPS.has(g));
  if (actsOnScreen && introduced.length > 0 && rest.every((w) => introduced.includes(w))) {
    return { confidence: "low", why: [`page noun "${introduced.join(" ")}" stands in for what the control acts on`] };
  }
  let level = confidence;
  if (introduced.length > 0) {
    level = LOWER[level];
    why.push(`page noun "${introduced.join(" ")}"`);
    const otherSet = new Set(otherWords);
    if (introduced.some((w) => !otherSet.has(w))) {
      level = LOWER[level];
      why.push("the other answer does not use it");
    }
  }
  return { confidence: level, why };
}

/**
 * Cross-checks a batch: `image` is what step 4 answered, `text` what step 3 answered for the same controls.
 * The image answer is the one applied; a control only the text step named comes back at low.
 */
export function crossCheck(
  image: LabelResult[],
  text: LabelResult[],
  controls: readonly ControlContext[],
  pageTitle: string,
): LabelResult[] {
  const byId = new Map(controls.map((c) => [c.id, c]));
  const textById = new Map(text.map((t) => [t.id, t]));
  const out: LabelResult[] = [];
  const seen = new Set<string>();
  for (const r of image) {
    const c = byId.get(r.id);
    if (!c) continue;
    seen.add(r.id);
    const v = agreement(r.label, textById.get(r.id)?.label || undefined, c, pageTitle, r.confidence);
    if (v.why.length && r.label) console.info(`[Sayable] lowered a Nano name for ${r.id} to ${v.confidence}: ${v.why.join("; ")}`);
    out.push({ ...r, confidence: v.confidence });
  }
  for (const t of text) {
    if (seen.has(t.id) || !byId.has(t.id)) continue;
    out.push({ ...t, confidence: "low" });
  }
  return out;
}
