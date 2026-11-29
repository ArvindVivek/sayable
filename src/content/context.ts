// Builds the trimmed, privacy-safe context the models see for one control (about 300 tokens).
// Never included: input values, page body text, cookies, or the full URL (hrefs lose query and hash).

import type { ControlContext } from "../shared/contracts";
import type { SignatureParts } from "../shared/cache";
import { iconKeyOf } from "../rules/ladder-rules";

const ATTR_CAP = 80;
const TEXT_CAP = 60;
const WHITELIST = ["class", "id", "href", "type", "name", "role"];

const clean = (s: string | null | undefined, cap: number): string => (s ?? "").replace(/\s+/g, " ").trim().slice(0, cap);

/** href without query or hash, so tokens and personal ids in URLs never leave the page. */
function safeHref(href: string): string {
  return href.split(/[?#]/)[0] ?? "";
}

export function whitelistedAttrs(el: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of Array.from(el.attributes)) {
    if (!WHITELIST.includes(a.name) && !a.name.startsWith("data-")) continue;
    if (a.name.startsWith("data-bn")) continue;
    const value = a.name === "href" ? safeHref(a.value) : a.value;
    out[a.name] = clean(value, ATTR_CAP);
  }
  return out;
}

export function tagWithAttrs(el: Element): string {
  const attrs = whitelistedAttrs(el);
  const parts = Object.entries(attrs).map(([k, v]) => `${k}="${v.replace(/"/g, "'")}"`);
  return `<${el.tagName.toLowerCase()}${parts.length ? " " + parts.join(" ") : ""}>`;
}

const HEADINGS = "h1,h2,h3,h4,h5,h6,[role=heading]";

/** The text of the closest heading before the control, looking up to 6 ancestors. */
export function nearestHeading(el: Element): string {
  let node: Element | null = el.parentElement;
  for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
    const before = Array.from(node.querySelectorAll(HEADINGS)).filter(
      (h) => !h.contains(el) && h.compareDocumentPosition(el) & 4 /* FOLLOWING */,
    );
    const last = before[before.length - 1];
    if (last) return clean(last.textContent, TEXT_CAP);
  }
  return "";
}

/** Up to 3 short texts next to the control: previous and next siblings, then the parent's own text. */
export function nearbyTexts(el: Element): string[] {
  const out: string[] = [];
  const push = (t: string | null | undefined) => {
    const c = clean(t, TEXT_CAP);
    if (c && !out.includes(c) && out.length < 3) out.push(c);
  };
  push(el.previousElementSibling?.textContent);
  push(el.nextElementSibling?.textContent);
  const parent = el.parentElement;
  if (parent) {
    const own = Array.from(parent.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join(" ");
    push(own);
    // The row the control sits in, for example a table row with "Payee: Acme".
    const row = el.closest("tr, li, [role=row]");
    if (row && row !== parent) push(row.textContent);
  }
  return out;
}

const ordinal = (n: number): string => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};

/** "3rd of 5 buttons in toolbar after 'Statements'". */
export function toolbarPosition(el: Element): string {
  const group = el.closest("[role=toolbar], [role=menubar], nav, menu, ul, ol, header, footer") ?? el.parentElement;
  if (!group) return "";
  const same = Array.from(group.querySelectorAll(el.tagName.toLowerCase()));
  if (same.length < 2) return "";
  const index = same.indexOf(el) + 1;
  const kind = el.tagName === "A" ? "links" : el.tagName === "BUTTON" ? "buttons" : "controls";
  const where = group.getAttribute("role") ?? group.tagName.toLowerCase();
  const groupName = clean(group.getAttribute("aria-label"), TEXT_CAP);
  const prev = same[index - 2];
  const prevName = prev ? clean(prev.getAttribute("aria-label") || prev.textContent, 30) : "";
  return [
    `${ordinal(index)} of ${same.length} ${kind} in ${where === "toolbar" ? "toolbar" : where}`,
    groupName && `'${groupName}'`,
    prevName && `after '${prevName}'`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** For fields: the form's name or legend and the field's type and autocomplete token. Never the value. */
export function formContext(el: Element): string {
  if (!["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) return "";
  const form = el.closest("form, fieldset, [role=form], [role=search]");
  const legend = form?.querySelector("legend, h1, h2, h3, h4")?.textContent;
  const formName = clean(form?.getAttribute("aria-label") || legend, TEXT_CAP);
  const type = el.getAttribute("type") ?? el.tagName.toLowerCase();
  const auto = el.getAttribute("autocomplete");
  return [formName && `in '${formName}'`, `type=${type}`, auto && `autocomplete=${auto}`].filter(Boolean).join(", ");
}

export function buildContext(el: Element, id: string): ControlContext {
  return {
    id,
    tag: tagWithAttrs(el),
    iconKey: iconKeyOf(el),
    heading: nearestHeading(el),
    nearbyText: nearbyTexts(el),
    position: toolbarPosition(el),
    formContext: formContext(el),
  };
}

export function signatureParts(el: Element, origin: string): SignatureParts {
  return {
    origin,
    tag: el.tagName.toLowerCase(),
    role: el.getAttribute("role") ?? "",
    attrs: whitelistedAttrs(el),
    iconKey: iconKeyOf(el),
    heading: nearestHeading(el),
  };
}
