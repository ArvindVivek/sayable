// Step 2 of the ladder: fixed rules that name a control without any model.
// High confidence: a child title, SVG <title>/<desc>, or the icon dictionary.
// Medium confidence: words from attributes, link targets, and field hints.

import type { Confidence } from "../shared/contracts";
import { iconNamesFromClasses, isMaterialIconElement, lookupIcon } from "./icon-dictionary";

export interface RuleResult {
  label: string;
  confidence: Confidence;
  /** Which rule fired, for tests and the review list. */
  rule: string;
}

const clean = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();
const capitalize = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** Words that carry no meaning in attribute names like "download-btn" or "js-share-icon". */
const NOISE_WORDS = new Set([
  "btn", "button", "icon", "icons", "ico", "link", "js", "test", "testid", "id", "cta", "action", "click", "toggle",
  "svg", "img", "el", "wrapper", "container", "trigger", "item", "nav", "primary", "secondary", "small", "large",
  "lg", "sm", "md", "the", "a", "an", "c", "ui", "component", "control",
]);

/** "downloadStatement-btn" gives "Download statement". Returns "" when nothing meaningful is left. */
export function wordsFromAttribute(value: string): string {
  const words = value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[\s_\-.:/]+/)
    .map((w) => w.toLowerCase())
    .filter((w) => w && !NOISE_WORDS.has(w) && !/^\d+$/.test(w));
  return capitalize(words.slice(0, 4).join(" "));
}

const FILE_TYPES: Record<string, string> = { pdf: "PDF", csv: "CSV", doc: "Word", docx: "Word", xls: "Excel", xlsx: "Excel", zip: "ZIP", txt: "Text" };

const singular = (w: string): string => (w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.endsWith("s") ? w.slice(0, -1) : w);

/** "/statements/2026-10.pdf" gives "Statement 2026-10 PDF". "/" gives "Home". */
export function nameFromLinkTarget(href: string, downloadAttr: string | null, base = "https://example.invalid/"): string {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return "";
  }
  if (!/^https?:$/.test(url.protocol)) {
    if (url.protocol === "mailto:") return "Email";
    if (url.protocol === "tel:") return "Call";
    return "";
  }
  const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const fileName = clean(downloadAttr) || segments[segments.length - 1] || "";
  if (!fileName) return url.hash && url.pathname === new URL(base).pathname ? "" : "Home";
  const dot = fileName.lastIndexOf(".");
  const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : "";
  let stem = dot > 0 && FILE_TYPES[ext] ? fileName.slice(0, dot) : fileName.replace(/\.(html?|php|aspx?)$/i, "");
  // Keep "2026-10" together, but turn "my-statements" into "my statements".
  stem = stem.replace(/([A-Za-z])[-_]+|[-_]+([A-Za-z])/g, (_m, a: string | undefined, b: string | undefined) => `${a ?? ""} ${b ?? ""}`);
  stem = clean(stem);
  const parent = segments.length >= 2 ? segments[segments.length - 2]! : "";
  if (!/[a-z]/i.test(stem) && /^[a-z-]+$/i.test(parent)) stem = `${singular(parent.replace(/-/g, " "))} ${stem}`;
  if (!/[a-z]/i.test(stem)) return "";
  const words = capitalize(stem.toLowerCase().replace(/\b(pdf|csv)\b/g, (m) => m.toUpperCase()));
  return FILE_TYPES[ext] ? `${words} ${FILE_TYPES[ext]}` : words;
}

const AUTOCOMPLETE: Record<string, string> = {
  email: "Email", tel: "Phone", "tel-national": "Phone", name: "Full name", "given-name": "First name",
  "family-name": "Last name", "street-address": "Street address", "address-line1": "Street address",
  "address-line2": "Address line 2", "address-level2": "City", "address-level1": "State", "postal-code": "ZIP code",
  country: "Country", "country-name": "Country", username: "Username", "current-password": "Password",
  "new-password": "New password", "one-time-code": "One-time code", "cc-number": "Card number", "cc-exp": "Card expiry",
  "cc-csc": "Security code", "cc-name": "Name on card", bday: "Birthday", organization: "Company", url: "Website",
};
const INPUT_TYPES: Record<string, string> = { email: "Email", tel: "Phone", search: "Search", password: "Password", url: "Website", date: "Date" };

/** Finds the icon key of a control: an icon-font class, a Material ligature, a <use> id, or an <ion-icon> name. */
export function findIconNames(el: Element): string[] {
  const names: string[] = [];
  const nodes = [el, ...Array.from(el.querySelectorAll("*"))].slice(0, 20);
  for (const node of nodes) {
    if (isMaterialIconElement(node)) names.push(clean(node.textContent));
    names.push(...iconNamesFromClasses(node.classList));
    const dataIcon = node.getAttribute("data-icon");
    if (dataIcon) names.push(dataIcon.replace(/^(fa|bi|icon)-/, ""));
    if (node.tagName.toLowerCase() === "ion-icon") names.push(node.getAttribute("name") ?? "");
    if (node.tagName.toLowerCase() === "use") {
      const href = node.getAttribute("href") ?? node.getAttribute("xlink:href") ?? "";
      const id = href.split("#")[1];
      if (id) names.push(id.replace(/^(icon|i|svg|ico|sprite)[-_]/i, ""));
    }
  }
  return names.filter(Boolean);
}

/** Text-only close buttons: multiplication sign, the X marks, and the box-drawing X. */
const CLOSE_GLYPHS = /^[×✕✖✗✘╳⨯]$/;
/** id, class, and name words that mean the control closes something ("modal-close", "btnDismiss"). */
const CLOSE_WORDS = new Set(["close", "dismiss"]);
/** What a close button closes. "close-account" is not a close button; "promo-close" is. */
const CLOSABLE = new Set([
  "modal", "dialog", "popup", "popover", "overlay", "drawer", "sheet", "panel", "banner", "toast", "alert", "notice",
  "sidebar", "promo", "cookie", "lightbox", "x", "header", "top", "right", "corner",
]);

/**
 * True when the svg is drawn as an X: exactly two straight diagonal strokes that cross (Lucide, Heroicons,
 * Feather, and hand-written "M6 6l12 12M18 6L6 18"), across one or several paths or <line>s.
 */
export function isXShape(svg: Element): boolean {
  const segs: [number, number, number, number][] = [];
  for (const line of Array.from(svg.querySelectorAll("line"))) {
    const n = (a: string): number => Number(line.getAttribute(a) ?? "0");
    segs.push([n("x1"), n("y1"), n("x2"), n("y2")]);
  }
  for (const path of Array.from(svg.querySelectorAll("path"))) {
    const tokens = (path.getAttribute("d") ?? "").match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/gi) ?? [];
    let x = 0;
    let y = 0;
    let cmd = "";
    for (let i = 0; i < tokens.length; ) {
      const t = tokens[i]!;
      if (/[a-z]/i.test(t)) {
        if (!/^[MmLlZz]$/.test(t)) return false; // Curves and arcs: not a plain X.
        cmd = t;
        i++;
        if (/[Zz]/.test(t)) cmd = "";
        continue;
      }
      if (!cmd) return false;
      const dx = Number(t);
      const dy = Number(tokens[i + 1]);
      if (Number.isNaN(dy)) return false;
      i += 2;
      const rel = cmd === "m" || cmd === "l";
      const nx = rel ? x + dx : dx;
      const ny = rel ? y + dy : dy;
      if (cmd === "L" || cmd === "l") segs.push([x, y, nx, ny]);
      // Pairs after a moveto are implicit linetos ("M18 6 6 18").
      if (cmd === "M") cmd = "L";
      if (cmd === "m") cmd = "l";
      x = nx;
      y = ny;
    }
  }
  if (segs.length !== 2) return false;
  const [a, b] = segs as [[number, number, number, number], [number, number, number, number]];
  const slope = (s: number[]): number => (s[3]! - s[1]!) / (s[2]! - s[0]!);
  const diagonal = (s: number[]): boolean => {
    const r = Math.abs(slope(s));
    return Number.isFinite(r) && r > 0.6 && r < 1.7;
  };
  if (!diagonal(a) || !diagonal(b) || Math.sign(slope(a)) === Math.sign(slope(b))) return false;
  // The two strokes cross: their midpoints are close compared with their length.
  const mid = (s: number[]): [number, number] => [(s[0]! + s[2]!) / 2, (s[1]! + s[3]!) / 2];
  const len = Math.hypot(a[2] - a[0], a[3] - a[1]);
  const [ax, ay] = mid(a);
  const [bx, by] = mid(b);
  return Math.hypot(ax - bx, ay - by) < len * 0.25;
}

/**
 * The control's own sign that it closes something, before nearby text gets a say (an X in a "Size guide"
 * panel is "Close", not "Size guide"): a lone X glyph, an X-shaped svg, or a close/dismiss id, class, or name.
 * Returns "" when there is none.
 */
export function closeSignal(el: Element): "glyph" | "svg" | "attr" | "" {
  if (CLOSE_GLYPHS.test(clean(el.textContent))) return "glyph";
  const svg = el.querySelector("svg");
  if (svg && !clean(el.textContent) && isXShape(svg)) return "svg";
  const tokens = [el.id, el.getAttribute("name"), ...Array.from(el.classList)].filter(Boolean) as string[];
  for (const token of tokens) {
    const words = token
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .split(/[_\-.:/]+|\s+/)
      .map((w) => w.toLowerCase())
      .filter((w) => w && !NOISE_WORDS.has(w) && !CLOSABLE.has(w));
    if (words.length === 1 && CLOSE_WORDS.has(words[0]!)) return "attr";
  }
  return "";
}

const inShareGroup = (el: Element): boolean => !!el.closest('[class*="share" i], [aria-label*="share" i], [id*="share" i]');

function isField(el: Element): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement {
  return ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName);
}

/** Text right before a field that looks like a label: a previous sibling element or text node, 40 characters or fewer. */
function adjacentLabelText(el: Element): string {
  let prev: Node | null = el.previousSibling;
  while (prev && prev.nodeType === 3 && !clean(prev.textContent)) prev = prev.previousSibling;
  const text = prev ? clean(prev.textContent) : "";
  return text && text.length <= 40 ? text.replace(/[:*]+$/, "").trim() : "";
}

/** Runs the step-2 rules in the spec's order. Returns null when no rule names the control. */
export function nameByRules(el: Element): RuleResult | null {
  const doc = el.ownerDocument;

  // A title on a child (the element's own title is already its accessible name).
  const titled = el.querySelector("[title]:not(svg title)");
  const childTitle = clean(titled?.getAttribute("title"));
  if (childTitle) return { label: childTitle, confidence: "high", rule: "title" };

  const describedBy = clean(el.getAttribute("aria-describedby"))
    .split(" ")
    .map((id) => clean(doc.getElementById(id)?.textContent))
    .filter(Boolean)
    .join(" ");
  if (describedBy && describedBy.length <= 40) return { label: describedBy, confidence: "medium", rule: "aria-describedby" };

  const svgText = clean(el.querySelector("svg title")?.textContent) || clean(el.querySelector("svg desc")?.textContent);
  if (svgText) return { label: capitalize(svgText), confidence: "high", rule: "svg-title" };

  const imgAlt = clean(el.querySelector("img[alt]")?.getAttribute("alt"));
  if (imgAlt) return { label: imgAlt, confidence: "high", rule: "img-alt" };

  const share = inShareGroup(el);
  for (const name of findIconNames(el)) {
    const hit = lookupIcon(name, share);
    if (hit) return { label: hit.label, confidence: "high", rule: "icon-dictionary" };
  }

  // An X in a list or table row usually removes that row, so leave those to the model (it still sees the
  // "xmark" icon key). Everywhere else the X closes the panel, banner, or dialog it sits in.
  const close = closeSignal(el);
  if (close && !el.closest("tr, li, [role=row]")) return { label: "Close", confidence: "high", rule: `close:${close}` };

  for (const attr of ["data-icon", "data-testid", "data-action", "data-test", "data-qa"]) {
    const value = el.getAttribute(attr);
    const words = value ? wordsFromAttribute(value) : "";
    if (words && words.length <= 40) return { label: words, confidence: "medium", rule: `attr:${attr}` };
  }

  if (el.tagName === "A" && el.getAttribute("href")) {
    const label = nameFromLinkTarget(el.getAttribute("href")!, el.getAttribute("download"), doc.baseURI);
    if (label) return { label, confidence: "medium", rule: "link-target" };
  }

  if (isField(el)) {
    const placeholder = clean(el.getAttribute("placeholder"));
    if (placeholder) return { label: placeholder.replace(/(\.\.\.|…)$/, ""), confidence: "medium", rule: "placeholder" };
    const adjacent = adjacentLabelText(el);
    if (adjacent) return { label: adjacent, confidence: "medium", rule: "adjacent-text" };
    const token = clean(el.getAttribute("autocomplete")).split(" ").pop() ?? "";
    if (AUTOCOMPLETE[token]) return { label: AUTOCOMPLETE[token]!, confidence: "medium", rule: "autocomplete" };
    const type = (el.getAttribute("type") ?? "").toLowerCase();
    if (INPUT_TYPES[type]) return { label: INPUT_TYPES[type]!, confidence: "medium", rule: "input-type" };
    const nameWords = wordsFromAttribute(el.getAttribute("name") ?? "");
    if (nameWords.length >= 3) return { label: nameWords, confidence: "medium", rule: "attr:name" };
  }

  return null;
}

/** The icon key used in the prompt and cache key, or "" when the control has no recognizable icon. */
export function iconKeyOf(el: Element): string {
  const names = findIconNames(el);
  if (names[0]) return names[0];
  if (closeSignal(el)) return "xmark";
  const path = el.querySelector("svg path")?.getAttribute("d");
  if (path) return `svg:${fnv1a(normalizeSvgPath(path))}`;
  const img = el.querySelector("img")?.getAttribute("src");
  if (img) return `img:${img.split("?")[0]!.split("/").pop()}`;
  return "";
}

/** Rounds numbers to 1 decimal so tiny export differences give the same icon hash. */
export function normalizeSvgPath(d: string): string {
  return d.replace(/-?\d*\.?\d+(e-?\d+)?/gi, (n) => String(Math.round(Number(n) * 10) / 10)).replace(/\s+/g, " ").trim();
}

export function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
