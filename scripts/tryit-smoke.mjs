// Loads test-site/tryit.js into a demo page in Chromium (no extension), turns Try it on, and prints what was
// named and every request to Gemini (AI Logic) and Firestore. Build first (npm run build).
//   node scripts/tryit-smoke.mjs <page url>
// On localhost the pages are private, so the expected result is rule names and 0 cloud requests. On the
// hosted origin shop.html should get cloud names through reCAPTCHA App Check. SAYABLE_TRYIT_LOCAL=1 serves
// the local test-site/tryit.js in place of the hosted one, to try a build before Hosting is deployed.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const url = process.argv[2] || "http://127.0.0.1:8731/shop.html";
const browser = await chromium.launch();
const page = await browser.newPage();
if (process.env.SAYABLE_TRYIT_LOCAL === "1") {
  const body = readFileSync(join(root, "test-site/tryit.js"), "utf8");
  await page.route("**/tryit.js", (r) => r.fulfill({ body, contentType: "text/javascript" }));
}
// SAYABLE_TRYIT_NO_SHARED=1 blocks Firestore, so names that other users already shared cannot hide the cloud step.
if (process.env.SAYABLE_TRYIT_NO_SHARED === "1") await page.route(/firestore\.googleapis\.com/, (r) => r.abort());
const cloud = [];
page.on("request", (r) => {
  if (/firebasevertexai\.googleapis\.com|firestore\.googleapis\.com/.test(r.url())) cloud.push(new URL(r.url()).host);
});
page.on("console", (m) => {
  if (m.type() === "warning" || m.type() === "error") console.log(`[page ${m.type()}] ${m.text().slice(0, 200)}`);
});
await page.goto(url);
if (!(await page.evaluate(() => "SayableTryIt" in window))) {
  await page.addScriptTag({ url: new URL("/tryit.js", url).href, type: "module" });
  await page.waitForFunction(() => "SayableTryIt" in window);
}
const states = await page.evaluate(async () => {
  const seen = [];
  window.addEventListener("sayable-tryit", (e) => seen.push({ state: e.detail.state, counts: e.detail.counts, privateReason: e.detail.privateReason }));
  await window.SayableTryIt.start();
  await new Promise((r) => setTimeout(r, 15000));
  return seen.at(-1);
});
const named = await page.$$eval("[data-bn]", (els) => els.map((e) => `${e.getAttribute("data-bn")}: ${e.getAttribute("aria-label")}`));
console.log(JSON.stringify({ url, last: states, named, requests: cloud }, null, 1));
await browser.close();
