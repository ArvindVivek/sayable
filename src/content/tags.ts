// "Show names on screen": a label-maker tag beside each control Sayable named, for voice-control users
// who need to see what to say. Black tape, white letters, a yellow edge, and a pointer aimed at the
// control (docs/design-v2.md, section 8.2), with the v3 motion: a spring pop out of the control and a
// soft glass halo behind the tape. Drawn in a closed shadow root, hidden from screen readers, never
// focusable, and set to pointer-events: none so a tag never blocks a click.

import { BN_ATTR } from "./inject";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Side = "above" | "below" | "right" | "left";

export interface TagItem {
  control: Box;
  /** The tag's own size. */
  w: number;
  h: number;
}

export interface Placement extends Box {
  side: Side;
  /** 0 sits next to the control. Higher tiers sit further out and get a leader line back to it. */
  tier: number;
  /** Where the pointer leaves the tag: px from the tag's left edge (above, below) or top edge (right, left). */
  pointer: number;
}

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY?: number;
}

/** How far the pointer sticks out of the tag. Matches the pointer drawing in STYLE. */
const POINTER = 6;
/** Clear space between the pointer's tip and the control. */
const GAP = 4;
const OFFSET = POINTER + GAP;
/** Space between two tiers, and the least space between two tags. */
const TIER_GAP = 4;
/** More tiers than this reads as clutter, so the row tries the other side instead. */
const MAX_TIERS = 3;
/** The pointer stays this far inside the tag's corners. */
const POINTER_INSET = 10;
/** Under a control wider than its tag, the pointer sits near the tag's left end, like a field label. */
const POINTER_LABEL = 14;
/** Longer names are cut with an ellipsis so one tag cannot cover a whole toolbar. */
const MAX_CHARS = 28;
/** New tags in one draw land this many ms apart, so a toolbar's labels attach one after another. */
const STAGGER_MS = 90;
/** The stagger stops growing here; a page with 40 new names should not take 4 seconds to label. */
const MAX_STAGGER_STEPS = 8;

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + 2 * by, h: b.h + 2 * by });
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/** Controls that share a line, top to bottom, each line sorted left to right. */
function rowsOf(controls: Box[]): number[][] {
  const order = controls.map((_, i) => i).sort((a, b) => controls[a]!.y - controls[b]!.y || controls[a]!.x - controls[b]!.x);
  const rows: number[][] = [];
  let band: { top: number; bottom: number } | null = null;
  for (const i of order) {
    const c = controls[i]!;
    const mid = c.y + c.h / 2;
    if (band && mid >= band.top && mid <= band.bottom) rows[rows.length - 1]!.push(i);
    else {
      rows.push([i]);
      band = { top: c.y, bottom: c.y + c.h };
    }
  }
  for (const r of rows) r.sort((a, b) => controls[a]!.x - controls[b]!.x);
  return rows;
}

/**
 * Places every tag near its control, in page coordinates. The rules, in order:
 * 1. Above the control, left edges aligned, pointer aimed at the control's center.
 * 2. All controls on one line use the same side. If above does not fit for one, the whole line goes below.
 *    Only a line too crowded for one side is split: its right part above, its left part below.
 * 3. If two tags on a line would overlap, one moves out a tier and gets a leader line back to its control.
 *    Tiers are handed out right to left, so a leader never has to cross another tag.
 * 4. A tag never covers another control. A stack of controls too tight for tags between them (a column
 *    of row menus) gets its tags at the right, or else the left.
 * 5. A tag stays off the page's own words when a side without words exists; if every side has words,
 *    rules 1 to 4 decide alone.
 * `obstacles` are other controls on the page (never covered); `text` are the boxes of nearby words.
 */
export function layoutTags(items: TagItem[], bounds: Bounds, obstacles: Box[] = [], text: Box[] = []): Placement[] {
  const out = new Array<Placement | undefined>(items.length);
  const taken: Box[] = [];
  const controls = items.map((i) => i.control);
  const hitsControl = (box: Box, self: number) => controls.some((c, j) => j !== self && overlaps(box, c)) || obstacles.some((o) => overlaps(box, o));
  const hitsText = (box: Box) => text.some((t) => overlaps(box, t));
  const hitsTag = (box: Box, more: Box[] = []) => {
    const padded = grow(box, TIER_GAP / 2);
    return taken.some((t) => overlaps(padded, grow(t, TIER_GAP / 2))) || more.some((t) => overlaps(padded, grow(t, TIER_GAP / 2)));
  };
  const inBounds = (b: Box) =>
    b.x >= bounds.minX && b.x + b.w <= bounds.maxX && b.y >= bounds.minY && (bounds.maxY === undefined || b.y + b.h <= bounds.maxY);
  const alignedX = (c: Box, w: number) => Math.max(bounds.minX, Math.min(c.x, bounds.maxX - w));
  const pointerAlong = (target: number, length: number) =>
    length < 2 * POINTER_INSET ? length / 2 : clamp(target, POINTER_INSET, length - POINTER_INSET);

  const vertical = (i: number, side: "above" | "below", tier: number): Placement => {
    const { control: c, w, h } = items[i]!;
    const x = alignedX(c, w);
    const y = side === "above" ? c.y - OFFSET - h - tier * (h + TIER_GAP) : c.y + c.h + OFFSET + tier * (h + TIER_GAP);
    const target = c.w > w ? POINTER_LABEL : c.x + c.w / 2 - x;
    return { x, y, w, h, side, tier, pointer: pointerAlong(target, w) };
  };
  const beside = (i: number, side: "right" | "left"): Placement => {
    const { control: c, w, h } = items[i]!;
    const x = side === "right" ? c.x + c.w + OFFSET : c.x - OFFSET - w;
    return { x, y: c.y + (c.h - h) / 2, w, h, side, tier: 0, pointer: h / 2 };
  };

  /** One line of controls on one side, or null when it does not fit. `clear` also keeps tags off words. */
  const tryRow = (row: number[], side: "above" | "below", clear: boolean, maxTiers = MAX_TIERS): Placement[] | null => {
    const local: Placement[] = [];
    for (let k = row.length - 1; k >= 0; k--) {
      const i = row[k]!;
      let found: Placement | null = null;
      for (let tier = 0; tier < maxTiers && !found; tier++) {
        const p = vertical(i, side, tier);
        if (!inBounds(p) || hitsControl(p, i)) break;
        const tip = p.x + p.pointer;
        if (tier > 0) {
          // The leader's path back to the control must be clear too; further out it only gets longer.
          const c = controls[i]!;
          const top = side === "above" ? p.y + p.h : c.y + c.h;
          const lead = { x: tip - 2, y: top, w: 4, h: (side === "above" ? c.y : p.y) - top };
          if (hitsControl(lead, i) || (clear && hitsText(lead))) break;
        }
        if (hitsTag(p, local) || (clear && hitsText(p))) continue;
        // A tag must not sit on the leader of a tag further out, and its own leader must not cross a nearer tag.
        const onLeader = local.some((q) => q.tier > tier && q.x + q.pointer > p.x - 2 && q.x + q.pointer < p.x + p.w + 2);
        const leaderCrosses = local.some((q) => q.tier < tier && tip > q.x - 2 && tip < q.x + q.w + 2);
        if (!onLeader && !leaderCrosses) found = p;
      }
      if (!found) return null;
      local.push(found);
    }
    return local.reverse();
  };

  /**
   * A crowded line (long names on a tight toolbar, or words on both sides): the right part goes above and
   * the left part below, so neither side needs more than three tiers. Splits nearest the middle come first.
   */
  const splitRow = (row: number[], clear: boolean): Placement[] | null => {
    const splits = row.map((_, s) => s).slice(1).sort((a, b) => Math.abs(a - row.length / 2) - Math.abs(b - row.length / 2));
    for (const s of splits) {
      const upper = tryRow(row.slice(s), "above", clear);
      const lower = upper && tryRow(row.slice(0, s), "below", clear);
      if (upper && lower) return [...lower, ...upper];
    }
    return null;
  };

  /** Every control of a group beside itself, all on the same side, or null. */
  const tryBeside = (group: number[], side: "right" | "left", clear: boolean): Placement[] | null => {
    const local: Placement[] = [];
    for (const i of group) {
      const p = beside(i, side);
      if (!inBounds(p) || hitsControl(p, i) || hitsTag(p, local) || (clear && hitsText(p))) return null;
      local.push(p);
    }
    return local;
  };
  const besideAny = (group: number[]) =>
    tryBeside(group, "right", true) ?? tryBeside(group, "left", true) ?? tryBeside(group, "right", false) ?? tryBeside(group, "left", false);

  const commit = (group: number[], placed: Placement[]) => {
    group.forEach((i, k) => {
      out[i] = placed[k]!;
      taken.push(placed[k]!);
    });
  };

  /** Last resort: just above, kept on the page, even if it overlaps something. */
  const forceAbove = (i: number): Placement => {
    const p = vertical(i, "above", 0);
    return { ...p, y: Math.max(bounds.minY, p.y) };
  };

  const rows = rowsOf(controls);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    // A column: single controls stacked with the same left edge and too little room between them for a tag.
    if (row.length === 1) {
      const column = [row[0]!];
      for (let n = r + 1; n < rows.length && rows[n]!.length === 1; n++) {
        const prev = controls[column[column.length - 1]!]!;
        const next = controls[rows[n]![0]!]!;
        const tight = next.y - (prev.y + prev.h) < items[rows[n]![0]!]!.h + OFFSET + 1;
        if (Math.abs(next.x - prev.x) > 2 || Math.abs(next.w - prev.w) > 2 || !tight) break;
        column.push(rows[n]![0]!);
      }
      if (column.length > 1) {
        const placed = besideAny(column);
        if (placed) commit(column, placed);
        else for (const i of column) commit([i], [forceAbove(i)]);
        r += column.length - 1;
        continue;
      }
    }
    // In order: one side and off the page's words; a split line off the words; then the same again with
    // words allowed; and last one long staircase, taller than we like but with nothing overlapping.
    const placed =
      tryRow(row, "above", true) ??
      tryRow(row, "below", true) ??
      splitRow(row, true) ??
      tryRow(row, "above", false) ??
      tryRow(row, "below", false) ??
      splitRow(row, false) ??
      tryRow(row, "above", false, row.length) ??
      tryRow(row, "below", false, row.length);
    if (placed) commit(row, placed);
    else for (const i of row) commit([i], besideAny([i]) ?? [forceAbove(i)]);
  }
  return out as Placement[];
}

/** The boxes only, for callers that do not draw pointers. Kept for its tests and its simple signature. */
export function placeTags(items: TagItem[], minX: number, maxX: number, minY: number): Box[] {
  return layoutTags(items, { minX, maxX, minY }).map(({ x, y, w, h }) => ({ x, y, w, h }));
}

/** The name as shown: exactly what is spoken, cut at MAX_CHARS with an ellipsis. */
export function tagText(name: string): string {
  const clean = name.replace(/\s+/g, " ").trim();
  return clean.length > MAX_CHARS ? `${clean.slice(0, MAX_CHARS - 1).trimEnd()}…` : clean;
}

// ------------------------------------------------------------------ drawing

/**
 * Fixed colors, not page variables: the tag sits on someone else's page. Tape #141414 with white text is
 * 18.42:1; the yellow edge #FFD60A against the tape is 13.05:1, so the tape or the edge always has 3:1
 * against a solid page color. The white ring and the shadow cover photos, and the halo blurs whatever is
 * right behind the tape. The pointer is the same tape with the same edge, so the outline runs around it
 * without a break. The tag pops out of its control with a small spring; a reader who asked for less
 * motion gets a short fade and no stagger.
 */
const STYLE = `
  @media print { :host { display: none !important; } }
  .tag, .leader { position: absolute; box-sizing: border-box; pointer-events: none; }
  .tag { --dx: 0px; --dy: 4px; animation: land 280ms cubic-bezier(0.34, 1.36, 0.64, 1) backwards; }
  .tag.below { --dy: -4px; }
  .tag.right { --dx: -4px; --dy: 0px; }
  .tag.left { --dx: 4px; --dy: 0px; }
  .tag.out { animation: none; opacity: 0; transition: opacity 120ms ease-in; }
  .halo {
    position: absolute; inset: -4px; box-sizing: border-box; border-radius: 8px;
    background: rgba(255, 255, 255, 0.28); border: 1px solid rgba(255, 255, 255, 0.55);
    -webkit-backdrop-filter: blur(8px) saturate(150%); backdrop-filter: blur(8px) saturate(150%);
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.16);
  }
  .tape {
    position: relative; box-sizing: border-box; display: flex; align-items: center; gap: 5px; margin: 0; padding: 3px 7px;
    font: 600 13px/16px system-ui, -apple-system, "Segoe UI", sans-serif;
    letter-spacing: normal; text-transform: none; text-align: left; white-space: nowrap; direction: ltr;
    color: #FFFFFF; background: #141414; border: 2px solid #FFD60A; border-radius: 4px;
    outline: 1px solid #FFFFFF; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.4);
  }
  .user .tape { color: #141414; background: #FFFFFF; border-color: #141414; }
  .pencil { flex: none; width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
  .ptr { position: absolute; width: 20px; height: 10px; overflow: visible; }
  .above .ptr { top: 100%; }
  .below .ptr { bottom: 100%; transform: scaleY(-1); }
  .right .ptr { left: -15px; transform: rotate(90deg); }
  .left .ptr { left: calc(100% - 5px); transform: rotate(-90deg); }
  .ring { fill: #FFFFFF; }
  .edge { fill: #FFD60A; }
  .fill { fill: #141414; }
  .user .edge { fill: #141414; }
  .user .fill { fill: #FFFFFF; }
  .leader { width: 3px; background: #FFD60A; border: solid #141414; border-width: 0 1px; animation: fade 200ms linear backwards; }
  @keyframes land { from { opacity: 0; transform: translate(var(--dx), var(--dy)) scale(0.82); } }
  @keyframes fade { from { opacity: 0; } }
  @media (prefers-reduced-transparency: reduce) { .halo { display: none; } }
  @media (prefers-reduced-motion: reduce) {
    .tag, .leader { animation: fade 100ms linear backwards; }
    .tag.out { transition: none; }
  }`;

const SVG_NS = "http://www.w3.org/2000/svg";
/** Lucide "pencil" (ISC), drawn before a name the user typed. */
const PENCIL = ["M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z", "m15 5 4 4"];
/** The pointer, tip down: a 1px white ring, the 2px edge, then the tape. y = 0 is the inside of the tape's border. */
const POINTER_SHAPES: Array<[string, string]> = [
  ["ring", "-7.24,2 7.24,2 0,9.24"],
  ["edge", "-7.83,0 7.83,0 0,7.83"],
  ["fill", "-5,0 5,0 0,5"],
];
const BORDER = 2;
/** Tags keep this far from the window's edges: the halo's 4 px plus a little air. */
const EDGE = 8;

type Kind = "suggested" | "user";

interface View {
  tag: HTMLElement;
  ptr: SVGElement;
  leader: HTMLElement | null;
  name: string;
  kind: Kind;
  /** "above:0" and so on, to fade a tag that changes side or tier. Empty before the first placement. */
  spot: string;
  /** Boxes of the page's words near the control, measured from the control's top left corner. */
  words: Box[];
  /** The section the words were read from, and its size and the control's place in it at that time. */
  scope: Element | null;
  wordsKey: string;
}

let host: HTMLElement | null = null;
let layer: HTMLElement | null = null;
let views = new Map<Element, View>();
let stopWatching: (() => void) | null = null;

function svg(doc: Document, cls: string, viewBox: string): SVGElement {
  const el = doc.createElementNS(SVG_NS, "svg");
  el.setAttribute("class", cls);
  el.setAttribute("viewBox", viewBox);
  el.setAttribute("aria-hidden", "true");
  return el;
}

function ensureLayer(doc: Document): HTMLElement {
  if (layer && host?.isConnected) return layer;
  stopWatching?.();
  views = new Map();
  host = doc.createElement("sayable-tags");
  host.setAttribute("aria-hidden", "true");
  // contain: layout keeps a tag near the page's edge from adding a scroll bar to the page.
  host.style.cssText = "position:absolute;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;contain:layout style;";
  const root = host.attachShadow({ mode: "closed" });
  const style = doc.createElement("style");
  style.textContent = STYLE;
  layer = doc.createElement("div");
  root.append(style, layer);
  doc.documentElement.append(host);
  stopWatching = watch(doc);
  return layer;
}

/**
 * Redraws when a name is added or removed and when the page scrolls or resizes, at most once a frame.
 * Tags live in page coordinates, so plain scrolling moves them for free; the redraw is for controls
 * that scroll off screen, slide under a sticky header, or sit in a fixed bar.
 */
function watch(doc: Document): () => void {
  const view = doc.defaultView;
  if (!view) return () => {};
  let queued = false;
  const redraw = () => {
    if (queued) return;
    queued = true;
    view.requestAnimationFrame(() => {
      queued = false;
      if (host?.isConnected) drawTags(doc);
    });
  };
  const observer = new view.MutationObserver(redraw);
  observer.observe(doc.documentElement, { subtree: true, attributes: true, attributeFilter: [BN_ATTR, "aria-label"] });
  // The page growing or shrinking (a banner opens, a list loads) moves controls without any scroll.
  const sizes = typeof view.ResizeObserver === "function" ? new view.ResizeObserver(redraw) : null;
  sizes?.observe(doc.documentElement);
  if (doc.body) sizes?.observe(doc.body);
  view.addEventListener("scroll", redraw, { passive: true, capture: true });
  view.addEventListener("resize", redraw, { passive: true });
  return () => {
    observer.disconnect();
    sizes?.disconnect();
    view.removeEventListener("scroll", redraw, { capture: true });
    view.removeEventListener("resize", redraw);
  };
}

function createView(doc: Document, name: string, kind: Kind): View {
  const tag = doc.createElement("div");
  const halo = doc.createElement("div");
  halo.className = "halo";
  const tape = doc.createElement("div");
  tape.className = "tape";
  if (kind === "user") {
    const pencil = svg(doc, "pencil", "0 0 24 24");
    for (const d of PENCIL) {
      const path = doc.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      pencil.append(path);
    }
    tape.append(pencil);
  }
  const text = doc.createElement("span");
  text.textContent = tagText(name);
  const ptr = svg(doc, "ptr", "-10 0 20 10");
  for (const [cls, points] of POINTER_SHAPES) {
    const shape = doc.createElementNS(SVG_NS, "polygon");
    shape.setAttribute("class", cls);
    shape.setAttribute("points", points);
    ptr.append(shape);
  }
  tape.append(text, ptr);
  tag.append(halo, tape);
  return { tag, ptr, leader: null, name, kind, spot: "", words: [], scope: null, wordsKey: "" };
}

/** Hidden while the control is off screen or covered by something else (a sticky header, a dialog). */
function isShown(el: Element, r: DOMRect, doc: Document): boolean {
  if (r.width === 0 && r.height === 0) return false;
  const view = doc.defaultView;
  if (!view) return true;
  if (r.bottom <= 0 || r.right <= 0 || r.top >= view.innerHeight || r.left >= view.innerWidth) return false;
  if (typeof doc.elementFromPoint !== "function") return true;
  const hit = doc.elementFromPoint(clamp(r.left + r.width / 2, 0, view.innerWidth - 1), clamp(r.top + r.height / 2, 0, view.innerHeight - 1));
  if (!hit || hit === el || el.contains(hit) || hit.contains(el)) return true;
  return (hit.closest("label") as HTMLLabelElement | null)?.control === el;
}

const OBSTACLES = "a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=tab], [role=menuitem]";
/** Enough for a dense page; past this the scan costs more than a covered link is worth. */
const MAX_OBSTACLES = 300;
const MAX_OBSTACLE_SCAN = 2000;

/** Other controls near the viewport that a tag must not cover. Ancestors and children of a tagged control do not count. */
function obstaclesOf(doc: Document, tagged: Element[], scrollX: number, scrollY: number): Box[] {
  const view = doc.defaultView;
  if (!view) return [];
  const mine = new Set(tagged);
  const out: Box[] = [];
  const all = doc.querySelectorAll(OBSTACLES);
  for (let n = 0; n < all.length && n < MAX_OBSTACLE_SCAN && out.length < MAX_OBSTACLES; n++) {
    const el = all[n]!;
    if (mine.has(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.bottom < -100 || r.top > view.innerHeight + 100 || r.right < 0 || r.left > view.innerWidth) continue;
    if (tagged.some((t) => el.contains(t) || t.contains(el))) continue;
    out.push({ x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height });
  }
  return out;
}

/** A tag can land this far from its control (three tiers), so words further away cannot be covered. */
const WORDS_REACH = 110;
/** Text nodes read per control. Words are measured again only when the control's section changes. */
const MAX_WORD_NODES = 120;

/** The section whose words matter to a control's tag: up to three parents up. */
function scopeOf(el: Element, doc: Document): Element {
  let scope: Element = el;
  for (let up = 0; up < 3 && scope.parentElement && scope.parentElement !== doc.documentElement; up++) scope = scope.parentElement;
  return scope;
}

/** Boxes of the page's own words around a control, measured from the control's top left corner (`r`). */
function wordsNear(scope: Element, r: DOMRect, doc: Document): Box[] {
  if (typeof doc.createRange !== "function" || typeof doc.createTreeWalker !== "function") return [];
  const reach = grow({ x: r.left, y: r.top, w: r.width, h: r.height }, WORDS_REACH);
  reach.x -= 200;
  reach.w += 400;
  const out: Box[] = [];
  const walker = doc.createTreeWalker(scope, 4 /* NodeFilter.SHOW_TEXT */);
  const range = doc.createRange();
  for (let n = 0; n < MAX_WORD_NODES && walker.nextNode(); ) {
    const node = walker.currentNode;
    if (!node.nodeValue?.trim()) continue;
    n++;
    // Words inside a named control (an icon font's ligature) are the control, not something to keep clear of.
    if (node.parentElement?.closest(`[${BN_ATTR}]`)) continue;
    range.selectNodeContents(node);
    if (typeof range.getClientRects !== "function") return out;
    for (const w of Array.from(range.getClientRects())) {
      if (w.width < 2 || w.height < 2) continue;
      if (overlaps({ x: w.left, y: w.top, w: w.width, h: w.height }, reach)) out.push({ x: w.left - r.left, y: w.top - r.top, w: w.width, h: w.height });
    }
  }
  return out;
}

function fadeOut(view: View): void {
  view.leader?.remove();
  view.tag.classList.add("out");
  // Matches the 120 ms exit in STYLE; with reduced motion the tag is already invisible.
  setTimeout(() => view.tag.remove(), 140);
}

export function drawTags(doc: Document): void {
  const target = ensureLayer(doc);
  const view = doc.defaultView;
  const scrollX = view?.scrollX ?? 0;
  const scrollY = view?.scrollY ?? 0;
  const calm = view?.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

  const shown: Array<{ el: Element; view: View; control: Box }> = [];
  const seen = new Set<Element>();
  let fresh = 0;
  for (const el of Array.from(doc.querySelectorAll(`[${BN_ATTR}]`))) {
    const name = el.getAttribute("aria-label");
    if (!name) continue;
    const r = el.getBoundingClientRect();
    if (!isShown(el, r, doc)) continue;
    const kind: Kind = el.getAttribute(BN_ATTR) === "user" ? "user" : "suggested";
    let v = views.get(el);
    if (v && (v.name !== name || v.kind !== kind)) {
      v.leader?.remove();
      v.tag.remove();
      v = undefined;
    }
    if (!v) {
      v = createView(doc, name, kind);
      if (!calm) v.tag.style.animationDelay = `${Math.min(fresh++, MAX_STAGGER_STEPS) * STAGGER_MS}ms`;
      views.set(el, v);
      target.append(v.tag);
    }
    const control = { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
    // Words are kept relative to the control, so a page that shifts as a whole needs no new measuring.
    v.scope ??= scopeOf(el, doc);
    const s = v.scope.getBoundingClientRect();
    const key = `${Math.round(s.width)}x${Math.round(s.height)}:${Math.round(r.left - s.left)},${Math.round(r.top - s.top)}`;
    if (v.wordsKey !== key) {
      v.words = wordsNear(v.scope, r, doc);
      v.wordsKey = key;
    }
    seen.add(el);
    shown.push({ el, view: v, control });
  }
  for (const [el, v] of views) {
    if (seen.has(el)) continue;
    views.delete(el);
    fadeOut(v);
  }
  if (shown.length === 0) return;

  // Measure every tag first, then place them, so the page lays out once.
  const items = shown.map((s) => ({ control: s.control, w: s.view.tag.offsetWidth, h: s.view.tag.offsetHeight }));
  const root = doc.documentElement;
  // Sideways a tag stays inside the window, so it is never cut off; down the page it may use the whole page.
  const width = root.clientWidth || view?.innerWidth || 0;
  // EDGE leaves room for the halo around the tape, so it is not cut off at the window's edge either.
  const bounds: Bounds = {
    minX: scrollX + EDGE,
    maxX: width ? scrollX + width - EDGE : Infinity,
    minY: EDGE,
    maxY: Math.max(root.scrollHeight, root.clientHeight) - EDGE || undefined,
  };
  const placed = layoutTags(
    items,
    bounds,
    obstaclesOf(doc, shown.map((s) => s.el), scrollX, scrollY),
    shown.flatMap((s) => s.view.words.map((b) => ({ x: b.x + s.control.x, y: b.y + s.control.y, w: b.w, h: b.h }))),
  );

  placed.forEach((p, i) => {
    const { view: v, control } = shown[i]!;
    const cls = `tag ${v.kind} ${p.side}`;
    if (v.tag.className !== cls) v.tag.className = cls;
    v.tag.style.left = `${p.x}px`;
    v.tag.style.top = `${p.y}px`;
    // The tag pops out of the point where its pointer touches the control.
    const upright = p.side === "above" || p.side === "below";
    v.tag.style.transformOrigin = upright
      ? `${p.pointer}px ${p.side === "above" ? "calc(100% + 6px)" : "-6px"}`
      : `${p.side === "right" ? "-6px" : "calc(100% + 6px)"} ${p.pointer}px`;
    // The pointer hangs off the tape's padding box, so take the border off the tag-relative position.
    if (upright) {
      v.ptr.style.left = `${p.pointer - BORDER - 10}px`;
      v.ptr.style.top = "";
    } else {
      v.ptr.style.left = "";
      v.ptr.style.top = `${p.pointer - BORDER - 5}px`;
    }
    // A tag that changes side or tier fades into its new place instead of jumping.
    const spot = `${p.side}:${p.tier}`;
    if (v.spot && v.spot !== spot && !calm && typeof v.tag.animate === "function") {
      v.tag.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
    }
    v.spot = spot;
    if (p.tier === 0) {
      v.leader?.remove();
      v.leader = null;
      return;
    }
    if (!v.leader) {
      v.leader = doc.createElement("div");
      v.leader.className = "leader";
      v.leader.style.animationDelay = v.tag.style.animationDelay;
      target.insertBefore(v.leader, target.firstChild);
    }
    const tip = p.side === "above" ? p.y + p.h + POINTER : control.y + control.h + GAP;
    const end = p.side === "above" ? control.y - GAP : p.y - POINTER;
    v.leader.style.left = `${p.x + p.pointer - 1.5}px`;
    v.leader.style.top = `${tip}px`;
    v.leader.style.height = `${Math.max(0, end - tip)}px`;
  });
}

export function clearTags(): void {
  stopWatching?.();
  stopWatching = null;
  host?.remove();
  host = null;
  layer = null;
  views = new Map();
}
