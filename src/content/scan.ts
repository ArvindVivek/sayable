// Finds controls that need a name. Injection safety rules 1-3 from the design doc live here.

import { computeAccessibleName } from "dom-accessibility-api";
import { BN_ATTR } from "./inject";

export interface ScanOptions {
  /** Skip the size and computed-display checks. jsdom has no layout, so unit tests turn this off. */
  checkLayout: boolean;
}

const TARGETS = [
  "button",
  "[role=button]",
  "[role=link]",
  "[role=menuitem]",
  "[role=tab]",
  "[role=switch]",
  "[role=checkbox]",
  "a[href]",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "summary",
  "[onclick]",
  "[tabindex]",
].join(",");

const STRONG_TARGETS = TARGETS.split(",").slice(0, 12).join(",");

/** Controls under this size are usually decorative or off-screen helpers. */
const MIN_SIZE_PX = 8;

/** Rule 2: a control we may name. `[onclick]`/`[tabindex]` elements count only with a pointer cursor. */
export function isTarget(el: Element): boolean {
  if (!el.matches(TARGETS)) return false;
  if (el.matches(STRONG_TARGETS)) {
    const type = el.getAttribute("type")?.toLowerCase();
    // Submit, reset, and image buttons get a default name from the browser; image inputs are handled by alt.
    return !(el.tagName === "INPUT" && (type === "submit" || type === "reset"));
  }
  const tabindex = Number(el.getAttribute("tabindex"));
  const clickable = el.hasAttribute("onclick") || (el.hasAttribute("tabindex") && tabindex >= 0);
  if (!clickable) return false;
  const view = el.ownerDocument.defaultView;
  return !!view && view.getComputedStyle(el).cursor === "pointer";
}

/** Rule 2 skips: aria-hidden, inert, hidden, display:none, and tiny controls. */
export function isEligible(el: Element, opts: ScanOptions): boolean {
  if (el.closest('[aria-hidden="true"], [inert], [hidden]')) return false;
  if (!opts.checkLayout) return true;
  const html = el as HTMLElement;
  if (typeof html.checkVisibility === "function" && !html.checkVisibility()) return false;
  const r = html.getBoundingClientRect();
  return r.width >= MIN_SIZE_PX && r.height >= MIN_SIZE_PX;
}

/** True when the site gave the control a name of its own: aria-label, aria-labelledby, title, or text. */
export function hasAuthorName(el: Element): boolean {
  const ours = el.hasAttribute(BN_ATTR);
  const ariaLabel = (el.getAttribute("aria-label") ?? "").trim();
  if (ariaLabel && !ours) return true;
  if ((el.getAttribute("aria-labelledby") ?? "").trim()) return true;
  if ((el.getAttribute("title") ?? "").trim()) return true;
  // Our own aria-label is set: a site-changed aria-label counts as the site's name.
  if (ours && ariaLabel !== (el.getAttribute(`${BN_ATTR}-label`) ?? "")) return ariaLabel !== "";
  const name = contentName(el, ours);
  // A lone X glyph is read aloud as "times" or "multiplication sign": not a name, so the rules name it "Close".
  return name !== "" && !CLOSE_GLYPH_ONLY.test(name);
}

const CLOSE_GLYPH_ONLY = /^[×✕✖✗✘╳⨯]$/;

/**
 * The name from content, ignoring our aria-label and Material icon ligature text. Screen readers read
 * a Material icon button as "more_vert", which is not a real name, so it still needs one.
 */
function contentName(el: Element, dropOurLabel: boolean): string {
  const icons = el.querySelectorAll(MATERIAL);
  if (!dropOurLabel && icons.length === 0) return computeAccessibleName(el).trim();
  // A detached clone loses <label for>, so check a field's labels directly.
  const labels = (el as HTMLInputElement).labels;
  const labelText = labels ? Array.from(labels).map((l) => l.textContent ?? "").join(" ").trim() : "";
  if (labelText) return labelText;
  // aria-labelledby and title were checked by the caller, so a detached clone gives the same answer.
  const clone = el.cloneNode(true) as Element;
  if (dropOurLabel) clone.removeAttribute("aria-label");
  clone.querySelectorAll(MATERIAL).forEach((n) => n.remove());
  return computeAccessibleName(clone).trim();
}

const MATERIAL = ".material-icons, .material-icons-outlined, .material-icons-round, .material-icons-sharp, .material-symbols-outlined, .material-symbols-rounded, .material-symbols-sharp, mat-icon";

/** Rule 1: accessible name empty. Our own names do not count. */
export function needsName(el: Element): boolean {
  if (el.hasAttribute(BN_ATTR)) return false;
  return !hasAuthorName(el);
}

/** Every element under root, including inside open shadow roots. Closed shadow roots cannot be reached. */
export function* walkDeep(root: ParentNode): Generator<Element> {
  const doc = (root as Node).ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root as Node, 1 /* SHOW_ELEMENT */);
  // A tree walker never returns its own root, so yield an element root (an added node) first.
  if ((root as Node).nodeType === 1) {
    yield root as Element;
    if ((root as Element).shadowRoot) yield* walkDeep((root as Element).shadowRoot!);
  }
  let node = walker.nextNode() as Element | null;
  while (node) {
    yield node;
    if (node.shadowRoot) yield* walkDeep(node.shadowRoot);
    node = walker.nextNode() as Element | null;
  }
}

/** All controls under root that are targets, eligible, and have no name. */
export function findUnnamed(root: ParentNode, opts: ScanOptions, limit = Infinity): Element[] {
  const out: Element[] = [];
  for (const el of walkDeep(root)) {
    if (out.length >= limit) break;
    if (isTarget(el) && isEligible(el, opts) && needsName(el)) out.push(el);
  }
  return out;
}
