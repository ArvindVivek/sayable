// Screenshots of the landing page and the three demo sites, for review and for the landing page itself.
//
//   node tools/ui/site-shots.mjs review <out-dir> [base-url]   review shots (PNG) into <out-dir>
//   node tools/ui/site-shots.mjs images [base-url]             the three pictures the landing page shows:
//                                                              test-site/assets/img/demo-{bank,shop,form}.jpg
//
// Serve test-site first: python3 -m http.server 8741 --directory test-site
// Every shot uses Playwright's own Chromium at deviceScaleFactor 2, and flips the page's real switch
// with the keyboard, so what is pictured is what a visitor gets.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromiumPath } from "../../scripts/chromium.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const [mode = "review", ...rest] = process.argv.slice(2);
const outDir = mode === "review" ? rest[0] : join(root, "test-site/assets/img");
const base = (mode === "review" ? rest[1] : rest[0]) || "http://localhost:8741";
if (!outDir) {
  console.error("Usage: node tools/ui/site-shots.mjs review <out-dir> [base-url] | images [base-url]");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const DEMOS = ["bank", "shop", "form"];
const browser = await chromium.launch({ executablePath: chromiumPath() });

/** Opens a page, flips the switch when asked, and waits for the names and their tags to settle. */
async function open({ file, width, height, scheme = "light", on = false, forcedColors = "none", reducedMotion = "no-preference", center = "" }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: scheme, forcedColors, reducedMotion });
  const page = await context.newPage();
  await page.goto(`${base}/${file}`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  if (on) {
    await page.locator("#sayable-try").press("Space");
    await page.waitForFunction(() => document.getElementById("sayable-status")?.textContent?.startsWith("On."), null, { timeout: 15000 });
    // The form demo adds controls a moment after load; give those names and every tag time to land.
    await page.waitForTimeout(1800);
  }
  // Focusing the switch can scroll the page. Tags are only drawn for controls in view, so go back to
  // the part being pictured and let the tag layer redraw there.
  await page.evaluate((selector) => {
    const target = selector ? document.querySelector(selector) : null;
    if (target) target.scrollIntoView({ block: "center" });
    else window.scrollTo(0, 0);
  }, center);
  await page.waitForTimeout(500);
  return { context, page };
}

async function shot(name, options, { fullPage = false, type = "png", quality } = {}) {
  const { context, page } = await open(options);
  const path = join(outDir, name);
  if (fullPage) {
    // Pictures far down the page load only when a visitor scrolls near them. A full-page shot never
    // scrolls, so ask for them now and wait until they are drawn.
    await page.evaluate(async () => {
      for (const image of document.images) image.loading = "eager";
      await Promise.all(Array.from(document.images, (image) => image.decode().catch(() => {})));
    });
  }
  await page.screenshot({ path, fullPage, type, ...(type === "jpeg" ? { quality } : {}) });
  const status = await page.locator("#sayable-status").textContent();
  console.log(`${name}  ${status?.trim()}`);
  await context.close();
}

/**
 * The hero's scripted moment, caught while it runs: three stills (names landing, lines being typed) and
 * a short screen recording, index-hero-motion.webm, of the page opening and the switch going on and off.
 */
async function motion() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, recordVideo: { dir: outDir, size: { width: 1440, height: 900 } } });
  const page = await context.newPage();
  await page.goto(`${base}/index.html`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(900);
  await page.locator("#sayable-try").press("Space");
  for (const [i, wait] of [200, 250, 300].entries()) {
    await page.waitForTimeout(wait);
    await page.screenshot({ path: join(outDir, `index-1440-motion-${i + 1}.png`), clip: { x: 720, y: 100, width: 640, height: 560 } });
  }
  await page.waitForTimeout(2200);
  await page.keyboard.press("Space");
  await page.waitForTimeout(1200);
  const video = page.video();
  await context.close();
  await video.saveAs(join(outDir, "index-hero-motion.webm"));
  await video.delete();
  console.log("index-1440-motion-1..3.png, index-hero-motion.webm");
}

if (mode === "images") {
  for (const demo of DEMOS) {
    await shot(`demo-${demo}.jpg`, { file: `${demo}.html`, width: 960, height: 600, on: true }, { type: "jpeg", quality: 85 });
  }
} else {
  for (const scheme of ["light", "dark"]) {
    for (const on of [false, true]) {
      await shot(`index-1440-${on ? "on" : "off"}-${scheme}.png`, { file: "index.html", width: 1440, height: 900, scheme, on }, { fullPage: true });
    }
  }
  await shot("index-390-off-light.png", { file: "index.html", width: 390, height: 844 }, { fullPage: true });
  // Tags are only drawn for controls in view, so a full-page shot with the switch on is taken with the
  // demo buttons on screen.
  await shot("index-390-on-light.png", { file: "index.html", width: 390, height: 844, on: true, center: ".demo-grid" }, { fullPage: true });
  // A full-page phone shot is too long to read closely, so also picture single screens of it.
  await shot("index-390-top-off-light.png", { file: "index.html", width: 390, height: 844 });
  await shot("index-390-demo-on-light.png", { file: "index.html", width: 390, height: 844, on: true, center: ".demo" });
  await shot("index-390-demo-on-dark.png", { file: "index.html", width: 390, height: 844, on: true, scheme: "dark", center: ".demo" });
  await shot("index-390-made-light.png", { file: "index.html", width: 390, height: 844, center: "#made-title + div" });
  await shot("index-390-sites-light.png", { file: "index.html", width: 390, height: 844, center: ".sites" });
  // 1440px at 200% zoom lays out like a 720px window.
  await shot("index-720-zoom200-on-light.png", { file: "index.html", width: 720, height: 450, on: true, center: ".demo-grid" }, { fullPage: true });
  await shot("index-1440-on-forced-colors.png", { file: "index.html", width: 1440, height: 900, on: true, forcedColors: "active", reducedMotion: "reduce" });
  await shot("index-1440-fold-on-light.png", { file: "index.html", width: 1440, height: 900, on: true });
  await shot("index-1440-fold-off-dark.png", { file: "index.html", width: 1440, height: 900, scheme: "dark" });
  await shot("index-1440-install-light.png", { file: "index.html", width: 1440, height: 900, center: ".install" });
  await shot("index-1440-install-dark.png", { file: "index.html", width: 1440, height: 900, scheme: "dark", center: ".install" });
  await shot("index-390-install-light.png", { file: "index.html", width: 390, height: 844, center: ".install" });
  await shot("index-1440-fold-on-reduced-motion.png", { file: "index.html", width: 1440, height: 900, on: true, reducedMotion: "reduce" });
  await shot("index-1440-made-light.png", { file: "index.html", width: 1440, height: 900, center: "#made-title + div" });
  await shot("index-1440-sites-dark.png", { file: "index.html", width: 1440, height: 900, scheme: "dark", center: ".sites li:nth-child(2)" });
  await motion();
  for (const demo of DEMOS) {
    await shot(`${demo}-1440-on.png`, { file: `${demo}.html`, width: 1440, height: 900, on: true });
  }
  await shot("bank-390-on.png", { file: "bank.html", width: 390, height: 844, on: true });
}

await browser.close();
