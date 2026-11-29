// Loads the built extension (dist/) into Chromium, serves test-site/ locally, and saves screenshots
// to docs/screenshots/. No Gemini Nano or Firebase here, so only the rules step can name controls.
// Run `npm run build` first.
import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromiumPath } from "./chromium.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const site = join(root, "test-site");
const out = join(root, "docs", "screenshots");
mkdirSync(out, { recursive: true });

const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".json": "application/json" };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "");
  const file = join(site, path || "bank.html");
  if (!file.startsWith(site) || !existsSync(file)) return void res.writeHead(404).end("Not found");
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "sayable-")), {
  executablePath: chromiumPath(),
  headless: false,
  args: ["--headless=new", `--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  viewport: { width: 1000, height: 760 },
  deviceScaleFactor: 2,
});
const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
const extId = new URL(sw.url()).host;

async function shoot(pageName, file, { tags = false, wait = 2500 } = {}) {
  await sw.evaluate((t) => chrome.storage.local.set({ settings: { cloudAllowed: true, showTags: t, suggestedInName: false } }), tags);
  const page = await ctx.newPage();
  await page.goto(`${base}/${pageName}`);
  await page.waitForTimeout(wait);
  await page.screenshot({ path: join(out, file) });
  const named = await page.$$eval("[data-bn]", (els) => els.map((e) => `${e.id}=${e.getAttribute("aria-label")}`));
  console.log(`${file}: ${named.length} named -> ${named.join(", ")}`);
  return page;
}

async function popupFor(page, file) {
  await page.bringToFront();
  const tabId = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, page.url());
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 380, height: 640 });
  await pop.goto(`chrome-extension://${extId}/popup.html?tabId=${tabId}`);
  await pop.waitForTimeout(1200);
  await pop.screenshot({ path: join(out, file), fullPage: true });
  await pop.close();
}

const bank = await shoot("bank.html", "bank-tags.png", { tags: true });
await popupFor(bank, "popup-bank.png");
const shop = await shoot("shop.html", "shop-tags.png", { tags: true });
await popupFor(shop, "popup-shop.png");
await shoot("form.html", "form-tags.png", { tags: true, wait: 4500 });
await shoot("shop.html", "shop-plain.png", { tags: false });

await ctx.close();
server.close();
console.log(`Saved to ${out}`);
