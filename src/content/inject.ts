// Applies and removes Sayable's names. We only ever set aria-label and aria-description on a control
// that had no name, and we mark it with data-bn so it can be removed exactly. The site always wins.

import type { LabelSource } from "../shared/contracts";

export const BN_ATTR = "data-bn";
const LABEL_ATTR = `${BN_ATTR}-label`;
const DESC_ATTR = `${BN_ATTR}-desc`;

export const SUGGESTED = "suggested";

export interface InjectOptions {
  /** Put "suggested" into the name itself, for users who want to hear it first. */
  suggestedInName: boolean;
}

/** Sets our name. Refuses (returns false) if the element already has an author aria-label. */
export function applyName(el: Element, label: string, source: LabelSource, opts: InjectOptions = { suggestedInName: false }): boolean {
  const existing = el.getAttribute("aria-label");
  if (existing && !el.hasAttribute(BN_ATTR)) return false;
  const name = opts.suggestedInName && source !== "user" ? `${label}, ${SUGGESTED}` : label;
  el.setAttribute("aria-label", name);
  el.setAttribute(LABEL_ATTR, name);
  el.setAttribute(BN_ATTR, source);
  // Keep any author aria-description; only add ours if there is none.
  if (source !== "user" && !el.hasAttribute("aria-description")) {
    el.setAttribute("aria-description", SUGGESTED);
    el.setAttribute(DESC_ATTR, "1");
  } else if (source === "user" && el.hasAttribute(DESC_ATTR)) {
    el.removeAttribute("aria-description");
    el.removeAttribute(DESC_ATTR);
  }
  return true;
}

/** Removes our name and markers. Leaves an aria-label the site set after us in place. */
export function removeName(el: Element): void {
  if (!el.hasAttribute(BN_ATTR)) return;
  if (el.getAttribute("aria-label") === el.getAttribute(LABEL_ATTR)) el.removeAttribute("aria-label");
  if (el.hasAttribute(DESC_ATTR)) el.removeAttribute("aria-description");
  el.removeAttribute(BN_ATTR);
  el.removeAttribute(LABEL_ATTR);
  el.removeAttribute(DESC_ATTR);
}

/** Rule 6: turning Sayable off on a site removes every name right away. Returns how many were removed. */
export function removeAll(root: ParentNode): number {
  const named = Array.from(root.querySelectorAll(`[${BN_ATTR}]`));
  named.forEach(removeName);
  return named.length;
}

export function isOurs(el: Element): boolean {
  return el.hasAttribute(BN_ATTR);
}
