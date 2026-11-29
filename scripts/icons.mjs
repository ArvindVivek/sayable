// Renders the extension icon (a speech bubble with a tag) to PNGs in static/icons/ using Playwright.
// Run once with `node scripts/icons.mjs`; the PNGs are committed.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromiumPath } from "./chromium.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "static/icons");
mkdirSync(out, { recursive: true });

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect x="4" y="4" width="120" height="120" rx="28" fill="#0b57d0"/>
  <path d="M30 34h68a8 8 0 0 1 8 8v36a8 8 0 0 1-8 8H58l-18 16v-16h-10a8 8 0 0 1-8-8V42a8 8 0 0 1 8-8z" fill="#ffffff"/>
  <rect x="38" y="50" width="52" height="8" rx="4" fill="#0b57d0"/>
  <rect x="38" y="64" width="34" height="8" rx="4" fill="#ffd60a"/>
</svg>`;

const browser = await chromium.launch({ executablePath: chromiumPath() });
const page = await browser.newPage();
for (const size of [16, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: join(out, `icon-${size}.png`), omitBackground: true });
}
await browser.close();
console.log("Wrote icons to static/icons/");
