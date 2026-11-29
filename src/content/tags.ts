// "Show names on screen": small high-contrast tags next to each named control, for voice-control
// users who need to see what to say. Drawn in a closed shadow root, hidden from screen readers,
// and set to pointer-events: none so they never block a click.

import { BN_ATTR } from "./inject";

let host: HTMLElement | null = null;
let layer: HTMLElement | null = null;

function ensureLayer(doc: Document): HTMLElement {
  if (layer && host?.isConnected) return layer;
  host = doc.createElement("sayable-tags");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:absolute;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
  const root = host.attachShadow({ mode: "closed" });
  const style = doc.createElement("style");
  style.textContent = `
    .tag { position: absolute; pointer-events: none; font: 600 12px/1.2 system-ui, sans-serif;
      color: #fff; background: #111; border: 2px solid #ffd60a; border-radius: 4px; padding: 2px 6px;
      white-space: nowrap; }`;
  layer = doc.createElement("div");
  root.append(style, layer);
  doc.documentElement.append(host);
  return layer;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const GAP = 2;
/** How many rows away from its control a tag may move to dodge other tags. */
const MAX_ROWS = 4;

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Places each tag (w x h) near its control box, in page coordinates: above the control first, then
 * below, then further rows out, picking the first spot that overlaps no earlier tag and stays inside
 * [minX, maxX] and below minY. Falls back to the spot just above when every row is taken.
 */
export function placeTags(items: { control: Box; w: number; h: number }[], minX: number, maxX: number, minY: number): Box[] {
  const placed: Box[] = [];
  for (const { control, w, h } of items) {
    const x = Math.max(minX, Math.min(control.x, maxX - w));
    const above = (row: number) => control.y - GAP - h - row * (h + GAP);
    const below = (row: number) => control.y + control.h + GAP + row * (h + GAP);
    const tops: number[] = [];
    for (let row = 0; row < MAX_ROWS; row++) tops.push(above(row), below(row));
    const spot =
      tops.map((y) => ({ x, y, w, h })).find((b) => b.y >= minY && !placed.some((p) => overlaps(p, b))) ??
      { x, y: Math.max(minY, above(0)), w, h };
    placed.push(spot);
  }
  return placed;
}

export function drawTags(doc: Document): void {
  const target = ensureLayer(doc);
  target.replaceChildren();
  const view = doc.defaultView;
  const scrollX = view?.scrollX ?? 0;
  const scrollY = view?.scrollY ?? 0;
  const tags: HTMLElement[] = [];
  const controls: Box[] = [];
  for (const el of Array.from(doc.querySelectorAll(`[${BN_ATTR}]`))) {
    const name = el.getAttribute("aria-label");
    if (!name) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const tag = doc.createElement("div");
    tag.className = "tag";
    tag.textContent = name;
    target.append(tag);
    tags.push(tag);
    controls.push({ x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height });
  }
  // Measure all tags first, then place them, so the page lays out once.
  const items = tags.map((t, i) => ({ control: controls[i]!, w: t.offsetWidth, h: t.offsetHeight }));
  const width = doc.documentElement.clientWidth;
  placeTags(items, scrollX + GAP, scrollX + width - GAP, scrollY).forEach((b, i) => {
    tags[i]!.style.left = `${b.x}px`;
    tags[i]!.style.top = `${b.y}px`;
  });
}

export function clearTags(): void {
  host?.remove();
  host = null;
  layer = null;
}
