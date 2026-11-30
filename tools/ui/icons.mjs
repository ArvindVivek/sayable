// Renders the extension icons from the logo: static/icons/logo.svg at 128, 48 and 32 px, and
// static/icons/logo-16.svg (the same label without its bar) at 16 px. The PNGs are committed.
//   node tools/ui/icons.mjs
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromiumPath } from "../../scripts/chromium.mjs";

const out = join(dirname(fileURLToPath(import.meta.url)), "../../static/icons");
const full = readFileSync(join(out, "logo.svg"), "utf8");
const small = readFileSync(join(out, "logo-16.svg"), "utf8");

const browser = await chromium.launch({ executablePath: chromiumPath() });
for (const size of [16, 32, 48, 128]) {
  const svg = (size === 16 ? small : full).replace("<svg ", `<svg width="${size}" height="${size}" style="display:block" `);
  // A fresh, roomy page per size and a picture of the drawing itself: resizing one tiny page between
  // shots gave torn images.
  const page = await browser.newPage({ viewport: { width: 400, height: 400 }, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page.locator("svg").screenshot({ path: join(out, `icon-${size}.png`), omitBackground: true });
  await page.close();
}
await browser.close();
console.log("Wrote icon-16, icon-32, icon-48 and icon-128 to static/icons/");
