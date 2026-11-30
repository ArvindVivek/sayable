// The list of names Sayable has put on this page, for the popup's "Where the names came from" list.
// Read-only: it answers one message from the popup and changes nothing on the page.
//
//   popup -> top frame:  { type: "sayable:list-names" }
//   top frame -> popup:  { names: NameRow[] }
//
// The message is not part of the service worker's Message union on purpose: it never reaches the
// service worker, it goes from the popup straight to the tab with chrome.tabs.sendMessage.

import { signatureOf } from "../shared/cache";
import type { LabelSource } from "../shared/contracts";
import { signatureParts } from "./context";
import { BN_ATTR, SUGGESTED } from "./inject";

export const LIST_NAMES = "sayable:list-names";

export interface NameRow {
  /**
   * The control's cache signature, the same value as ControlContext.sig and the `sig` of a "shared-vote"
   * message. Look-alike controls share a signature, so the second one gets "#2" added, the third "#3".
   */
  id: string;
  /** The name as spoken, without the ", suggested" ending some users turn on. */
  label: string;
  source: LabelSource;
}

/** The popup shows a short list. A page with more names than this still gets its full counts. */
const MAX_ROWS = 200;
const SOURCES: readonly string[] = ["rule", "device", "cloud", "cache", "user", "shared"] satisfies LabelSource[];
const SUFFIX = `, ${SUGGESTED}`;

/** Named controls in page order, looking through open shadow roots. */
function namedControls(root: ParentNode, out: Element[] = []): Element[] {
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (out.length >= MAX_ROWS) break;
    if (el.hasAttribute(BN_ATTR)) out.push(el);
    if (el.shadowRoot) namedControls(el.shadowRoot, out);
  }
  return out;
}

async function rowsOf(doc: Document, origin: string): Promise<Array<NameRow & { el: Element }>> {
  const seen = new Map<string, number>();
  const out: Array<NameRow & { el: Element }> = [];
  for (const el of namedControls(doc)) {
    const source = el.getAttribute(BN_ATTR) ?? "";
    const spoken = (el.getAttribute("aria-label") ?? "").trim();
    if (!spoken || !SOURCES.includes(source)) continue;
    const sig = await signatureOf(signatureParts(el, origin));
    const n = (seen.get(sig) ?? 0) + 1;
    seen.set(sig, n);
    const label = source !== "user" && spoken.endsWith(SUFFIX) ? spoken.slice(0, -SUFFIX.length) : spoken;
    out.push({ id: n === 1 ? sig : `${sig}#${n}`, label, source: source as LabelSource, el });
  }
  return out;
}

/** Every name Sayable put on this page, in page order. */
export async function listNames(doc: Document, origin: string): Promise<NameRow[]> {
  return (await rowsOf(doc, origin)).map(({ id, label, source }) => ({ id, label, source }));
}

/** The control behind a row of listNames, or null when the page has changed since. */
export async function elementFor(doc: Document, origin: string, id: string): Promise<Element | null> {
  return (await rowsOf(doc, origin)).find((row) => row.id === id)?.el ?? null;
}

/** Answers the popup. Only the top frame answers, so the popup gets exactly one reply. */
export function serveNames(doc: Document, origin: string): void {
  chrome.runtime.onMessage.addListener((msg: unknown, _sender, reply) => {
    if (typeof msg !== "object" || msg === null || (msg as { type?: unknown }).type !== LIST_NAMES) return;
    listNames(doc, origin).then(
      (names) => reply({ names }),
      (err) => {
        console.warn("[Sayable] could not list names", err);
        reply({ names: [] });
      },
    );
    return true; // The reply comes after the signatures are hashed.
  });
}
