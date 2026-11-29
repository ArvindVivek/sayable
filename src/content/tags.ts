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
      white-space: nowrap; transform: translateY(-100%); }`;
  layer = doc.createElement("div");
  root.append(style, layer);
  doc.documentElement.append(host);
  return layer;
}

export function drawTags(doc: Document): void {
  const target = ensureLayer(doc);
  target.replaceChildren();
  const view = doc.defaultView;
  const scrollX = view?.scrollX ?? 0;
  const scrollY = view?.scrollY ?? 0;
  for (const el of Array.from(doc.querySelectorAll(`[${BN_ATTR}]`))) {
    const name = el.getAttribute("aria-label");
    if (!name) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const tag = doc.createElement("div");
    tag.className = "tag";
    tag.textContent = name;
    tag.style.left = `${r.left + scrollX}px`;
    tag.style.top = `${r.top + scrollY - 2}px`;
    target.append(tag);
  }
}

export function clearTags(): void {
  host?.remove();
  host = null;
  layer = null;
}
