// The screenshots in docs/screenshots/v2-*.png.
//
//   node tools/ui/docs-shots.mjs <dist> <popup shots> <options shots> <site shots> [base-url]
//
// Two parts:
// 1. The real extension on the three demo sites. Loads <dist> in Chromium with a throwaway profile, turns
//    "Show names on screen" on, and pictures each demo page before (no extension) and after (names and
//    tags from the real content script). It also asks each page for the popup's names list and checks
//    that the list has one row per name on the page.
// 2. Copies the popup, options and landing page pictures that the three check scripts already made
//    (popup-check.mjs, options-check.mjs, site-shots.mjs review) under their v2-* names.
//
// Serve test-site first: python3 -m http.server 8742 --directory test-site
import { chromium } from "playwright";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromiumPath } from "../../scripts/chromium.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const [distArg, popupShots, optionsShots, siteShots, base = "http://127.0.0.1:8742"] = process.argv.slice(2);
if (!distArg || !popupShots || !optionsShots || !siteShots) {
  console.error("Usage: node tools/ui/docs-shots.mjs <dist> <popup shots> <options shots> <site shots> [base-url]");
  process.exit(2);
}
const dist = resolve(distArg);
const out = join(root, "docs/screenshots");
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, text) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed = true;
};

const DEMOS = ["bank", "shop", "form"];
const SIZE = { width: 1440, height: 900 };

// ---- before: the demo pages as they ship, no extension
const plain = await chromium.launch({ executablePath: chromiumPath() });
for (const site of DEMOS) {
  const page = await plain.newPage({ viewport: SIZE, deviceScaleFactor: 2 });
  await page.goto(`${base}/${site}.html`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(out, `v2-${site}-before.png`) });
  await page.close();
}
await plain.close();

// ---- after: the real extension
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "sayable-docs-shots-")), {
  executablePath: chromiumPath(),
  headless: false,
  args: ["--headless=new", `--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  viewport: SIZE,
  deviceScaleFactor: 2,
});
const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
await sw.evaluate(() => chrome.storage.local.set({ settings: { enabled: true, cloudAllowed: true, showTags: true, suggestedInName: false } }));

for (const site of DEMOS) {
  const page = await ctx.newPage();
  await page.goto(`${base}/${site}.html`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector("[data-bn]", { timeout: 15000 });
  // The form demo adds controls a moment after load; give those names and every tag time to land.
  await page.waitForTimeout(2500);
  const named = await page.locator("[data-bn]").count();
  await page.screenshot({ path: join(out, `v2-${site}-after.png`) });

  // The popup's names list, asked for the way the popup asks: one message to the tab's top frame.
  // (The service worker answers "get-tab-state" only to the real toolbar popup, which a test browser
  // cannot open, so the popup pictures below come from popup-check.mjs and its sample pages.)
  const reply = await sw.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url: `${url}*` });
    return chrome.tabs.sendMessage(tab.id, { type: "sayable:list-names" }, { frameId: 0 });
  }, `${base}/${site}.html`);
  const names = reply?.names ?? [];
  check(named > 0 && names.length === named, `${site}: ${named} names on the page, ${names.length} in the list the popup gets (${names.map((n) => n.label).join(", ")})`);
  check(new Set(names.map((n) => n.id)).size === names.length, `${site}: every row has its own id`);
  await page.close();
}
await ctx.close();

// ---- the pictures the check scripts made
const COPIES = [
  [popupShots, "popup-named-all-closed-light.png", "v2-popup-light.png"],
  [popupShots, "popup-named-all-closed-dark.png", "v2-popup-dark.png"],
  [popupShots, "popup-named-all-light.png", "v2-popup-names-open.png"],
  [popupShots, "popup-some-unnamed-closed-light.png", "v2-popup-some-unnamed.png"],
  [popupShots, "popup-private-light.png", "v2-popup-private.png"],
  [popupShots, "popup-loading-light.png", "v2-popup-loading.png"],
  [popupShots, "popup-setup-needed-light.png", "v2-popup-setup.png"],
  [popupShots, "popup-off-on-site-light.png", "v2-popup-off.png"],
  [popupShots, "popup-blocked-light.png", "v2-popup-blocked.png"],
  [popupShots, "popup-named-all-reduced-motion-light.png", "v2-popup-reduced-motion.png"],
  [optionsShots, "options-full-1280.png", "v2-options-light.png"],
  [optionsShots, "options-full-dark-1280.png", "v2-options-dark.png"],
  [optionsShots, "options-full-390.png", "v2-options-390.png"],
  [siteShots, "index-1440-fold-on-light.png", "v2-landing-light.png"],
  [siteShots, "index-1440-fold-off-dark.png", "v2-landing-dark.png"],
  [siteShots, "index-1440-on-light.png", "v2-landing-full-light.png"],
  [siteShots, "index-390-on-light.png", "v2-landing-390.png"],
  [siteShots, "bank-390-on.png", "v2-bank-390-after.png"],
];
for (const [dir, from, to] of COPIES) {
  const src = join(resolve(dir), from);
  if (existsSync(src)) copyFileSync(src, join(out, to));
  check(existsSync(src), `${to} from ${from}`);
}

console.log(failed ? "Some checks failed" : `Wrote the v2 screenshots to ${out}`);
process.exit(failed ? 1 : 0);
