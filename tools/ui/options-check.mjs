// Loads a built extension into Chromium and checks the options page: axe-core (every default rule) in four
// states, full-page screenshots, the Tab order, Space on a switch, and where focus lands after Remove and Clear.
//   node tools/ui/options-check.mjs <dist folder> <output folder>
// The dist folder must already hold options.html, options.css and options.js. Exits 1 on any failure.
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { chromiumPath } from "../../scripts/chromium.mjs";

const [distArg, outArg] = process.argv.slice(2);
if (!distArg || !outArg) {
  console.error("Usage: node tools/ui/options-check.mjs <dist folder> <output folder>");
  process.exit(2);
}
const dist = resolve(distArg);
const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(out, "profile-")), {
  executablePath: chromiumPath(),
  headless: false,
  args: ["--headless=new", `--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2,
});
const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
const url = `chrome-extension://${new URL(sw.url()).host}/options.html`;

/** Fakes Chrome's built-in model: "downloadable", "downloading" (stuck at 43%), "fail" (download throws) or "none". */
function fakeModel(mode) {
  if (mode === "none") {
    delete self.LanguageModel;
    return;
  }
  self.LanguageModel = {
    availability: async () => (mode === "fail" ? "downloadable" : mode),
    create: (opts) =>
      new Promise((_resolve, reject) => {
        const target = new EventTarget();
        opts?.monitor?.(target);
        setTimeout(() => {
          const e = new Event("downloadprogress");
          e.loaded = 0.4321;
          target.dispatchEvent(e);
          if (mode === "fail") setTimeout(() => reject(new Error("network")), 50);
        }, 50);
      }),
  };
}

// Requests in the shape shared/labels.ts buildPrompt(req, true) writes, with answers in the shape parseLabels reads.
const CLOUD = "These controls were too hard for a small on-device model. Look closely at each image and the nearby text before answering. ";
const prompt = (host, title, controls) => [CLOUD + `Site: ${host}`, `Page title: ${JSON.stringify(title)}`, "Controls:", ...controls].join("\n");
const answer = (...labels) => JSON.stringify({ labels });
const LOG = [
  {
    host: "shop.example",
    request: prompt("shop.example", "Winter boots | Shop", [
      'k1: button | icon=bag | heading="Winter boots" | nearby=["3 items","Checkout"] | position="top right" | image=attached',
    ]),
    response: answer({ id: "k1", label: "Open cart", confidence: "high", kind: "action" }),
  },
  {
    host: "news.example",
    request: prompt("news.example", "City council approves new bike lanes", [
      'k1: button | icon=share | heading="City council approves new bike lanes" | nearby=["4 min read"] | image=attached',
      'k2: button | icon=bookmark | heading="City council approves new bike lanes" | nearby=["4 min read"] | image=attached',
      'k3: a | heading="More from Local" | nearby=["Next story"] | position="bottom" | image=attached',
      'k4: button | icon=text-size | nearby=["Aa"] | position="top right" | image=attached',
      'k5: button | heading="Comments (128)" | nearby=["Sort by newest"] | image=attached',
      'k6: button | icon=play | heading="Watch: the new lanes from above" | nearby=["1:42"] | image=attached',
    ]),
    response: answer(
      { id: "k1", label: "Share this story", confidence: "medium", kind: "action" },
      { id: "k2", label: "Save for later", confidence: "medium", kind: "action" },
      { id: "k3", label: "Next story", confidence: "high", kind: "link" },
      { id: "k4", label: "Text size", confidence: "medium", kind: "action" },
      { id: "k5", label: "Show comments", confidence: "high", kind: "action" },
      { id: "k6", label: "Play video", confidence: "high", kind: "action" },
    ),
  },
  {
    host: "recipes.cooking-club.example.org",
    request: prompt("recipes.cooking-club.example.org", "Lemon risotto", [
      'k1: div | icon=star | heading="Lemon risotto" | nearby=["4.8","312 ratings"] | image=attached',
      'k2: button | icon=minus | nearby=["Serves 4"] | form="Servings" | image=attached',
    ]),
    response: answer({ id: "k1", label: "Rate this recipe", confidence: "low", kind: "action" }, { id: "k2", label: "Fewer servings", confidence: "high", kind: "action" }),
  },
];
const now = Date.UTC(2026, 10, 29, 17, 0);
const FULL = {
  settings: { cloudAllowed: true, showTags: true, suggestedInName: false, enabled: true },
  "site:bank.example": { enabled: true, keepOnDevice: true },
  "site:mail.example.com": { enabled: false, keepOnDevice: true },
  "site:news.example": { enabled: true, keepOnDevice: false },
  cloudLog: LOG.map((e, i) => ({ ts: now - i * 2400e3, inferenceSource: "in_cloud", ...e })),
  "c:aa01": { label: "Add to bag", confidence: "high", source: "user", ts: now, promptVersion: "v3", host: "shop.example" },
  "c:aa02": { label: "Next photo", confidence: "high", source: "user", ts: now - 1000, promptVersion: "v3" },
  "c:aa03": { label: "Download statement as PDF", confidence: "high", source: "user", ts: now - 2000, promptVersion: "v3", host: "bank.example" },
  "c:aa04": { label: "Wrong one", confidence: "high", source: "user", ts: now, promptVersion: "v3", wrong: true },
  "c:aa05": { label: "Menu", confidence: "medium", source: "device", ts: now, promptVersion: "v3" },
  ...Object.fromEntries(
    ["Search", "Close", "Main menu", "Next page", "Previous page", "Account", "Settings", "Play", "Mute", "Full screen", "Like", "Reply"].map((label, i) => [
      `c:b${i}`,
      { label, confidence: "high", source: i < 4 ? "rule" : "device", ts: now - i, promptVersion: "v3" },
    ]),
  ),
  ...Object.fromEntries(
    ["Open cart", "Share this story", "Save for later", "Play video"].map((label, i) => [`c:d${i}`, { label, confidence: "high", source: "cloud", ts: now - i, promptVersion: "v3" }]),
  ),
};

async function open(mode, data, { dark = false, width = 1280, height = 900, reduced = false } = {}) {
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "warning" && console.log(`  console.warn: ${m.text()}`));
  page.on("pageerror", (e) => check(false, `page error: ${e.message}`));
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light", reducedMotion: reduced ? "reduce" : "no-preference" });
  await page.addInitScript(fakeModel, mode);
  await page.goto(url);
  await page.evaluate(async (d) => {
    await chrome.storage.local.clear();
    if (d) await chrome.storage.local.set(d);
  }, data);
  await page.reload();
  await page.waitForFunction(() => !document.querySelector("#enabled")?.disabled);
  // The entrances (panels, then rows) finish and options.ts drops .entering at 1200ms.
  await page.waitForFunction(() => !document.body.classList.contains("entering"));
  await page.waitForTimeout(100);
  return page;
}

async function axe(page, name) {
  await page.evaluate(axeSource);
  const res = await page.evaluate(() => window.axe.run(document, { resultTypes: ["violations"] }));
  for (const v of res.violations) console.log(`  ${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
  check(res.violations.length === 0, `axe ${name}: ${res.violations.length} violations`);
}

async function shot(page, file) {
  await page.screenshot({ path: join(out, file), fullPage: true });
  console.log(`  saved ${join(out, file)}`);
}

// ---- empty
{
  const page = await open("none", null);
  await axe(page, "empty");
  check((await page.textContent("#sites-empty"))?.startsWith("No sites yet.") && (await page.isVisible("#sites-empty")), "empty: kept sites says none");
  check(await page.isVisible("#sent-empty"), "empty: nothing sent");
  check(await page.isHidden("#sent-clear"), "empty: no Clear button");
  check((await page.textContent("#model-text"))?.startsWith("This computer can't run"), "empty: no model means the unavailable line");
  await shot(page, "options-empty-1280.png");
  await page.close();
}

// ---- full
{
  const page = await open("downloadable", FULL);
  await axe(page, "full");
  check((await page.$$eval("#sites li", (l) => l.length)) === 2, "full: 2 kept sites");
  check((await page.$$eval("#names li", (l) => l.length)) === 3, "full: 3 typed names, wrong and device ones left out");
  check((await page.textContent("#sent-count")) === "3 requests, newest first.", "full: count line");
  check((await page.textContent("#hero-h")) === "Sayable is on", "hero: on");
  await page.waitForTimeout(800);
  const stats = await page.$$eval(".stat-n", (n) => n.map((x) => x.textContent).join(","));
  check(stats === "13,4,3", `hero: counts ticked up to 13 local, 4 cloud, 3 typed (${stats})`);
  check((await page.textContent("#stat-local")) === "13 names made on this computer", "hero: counts have words for screen readers");
  const rows = await page.$$eval(".entry-toggle", (b) => b.map((x) => x.textContent.replace(/\s*,\s*/g, " ").replace(/\s+/g, " ").trim()));
  console.log(`  log rows: ${rows.join(" | ")}`);
  check(rows[0].startsWith("Open cart · shop.example · high confidence ·"), "log: first row reads name, site, confidence, time");
  check(rows[1].startsWith("Share this story and 5 more · news.example"), "log: several names say how many more");
  check(await page.$$eval(".entry-body", (b) => b.every((x) => x.hidden)), "log: rows start closed");
  check(await page.isVisible("#model-download"), "full: download button shows");
  const names = await page.$$eval("#sites button, #names button", (b) => b.map((x) => x.textContent));
  check(names.includes("Remove bank.example") && names.includes("Remove the name Add to bag"), `full: Remove names say what (${names.join("; ")})`);
  await shot(page, "options-full-1280.png");

  // A log row opens on Enter, shows its blocks, and a long block offers "Show all".
  await page.focus("#entry-1");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  check((await page.getAttribute("#entry-1", "aria-expanded")) === "true" && (await page.isVisible("#entry-1-body")), "log: Enter opens a row");
  const more = page.locator("#entry-1-body .btn-text").first();
  check(await more.isVisible(), "log: a long request offers Show all");
  await more.click();
  check((await more.getAttribute("aria-expanded")) === "true" && (await more.textContent()) === "Show less", "log: Show all opens the block");
  await axe(page, "full, row open");
  await page.locator("#sent").screenshot({ path: join(out, "options-log-open-1280.png") });
  await page.focus("#entry-1");
  await page.keyboard.press("Enter");

  // Tab order: every stop is below or level with the last one, and has a visible ring.
  // Start the Tab walk from the top of the page, not from the row opened above.
  await page.evaluate(() => { const h = document.querySelector(".side .brand"); h.tabIndex = -1; h.focus(); h.removeAttribute("tabindex"); scrollTo(0, 0); });
  const stops = [];
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    const s = await page.evaluate(() => {
      const a = document.activeElement;
      if (!a || a === document.body) return null;
      const r = a.getBoundingClientRect();
      const cs = getComputedStyle(a);
      return { nav: !!a.closest(".side"), y: r.top + (a.closest(".side") ? 0 : scrollY), x: r.left, what: a.id || a.textContent?.trim().slice(0, 30), ring: cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 2 };
    });
    if (!s || (stops.length && s.what === stops[0].what)) break;
    stops.push(s);
  }
  console.log(`  tab stops (${stops.length}): ${stops.map((s) => s.what).join(" > ")}`);
  // The nav comes first, top to bottom, then the content top to bottom.
  const inOrder = (list) => list.every((s, i) => i === 0 || s.y >= list[i - 1].y - 2);
  const navStops = stops.filter((s) => s.nav);
  check(navStops.length === 7 && stops.slice(0, 7).every((s) => s.nav), `keyboard: the 7 section links come first (${navStops.length})`);
  check(inOrder(navStops) && inOrder(stops.filter((s) => !s.nav)), "keyboard: Tab follows visual order");
  check(stops.every((s) => s.ring), "keyboard: every stop shows a ring");

  // Space flips a switch and the write keeps the other fields.
  await page.focus("#showTags");
  await page.keyboard.press("Space");
  await page.waitForTimeout(150);
  const s = await page.evaluate(async () => (await chrome.storage.local.get("settings")).settings);
  check(s.showTags === false && s.enabled === true && s.cloudAllowed === true, "keyboard: Space flips Show names on screen, other fields kept");

  // Remove a kept site: keepOnDevice off, enabled kept, focus on the next row's button.
  await page.focus("#sites li:first-child button");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  const site = await page.evaluate(async () => (await chrome.storage.local.get("site:bank.example"))["site:bank.example"]);
  check(site.keepOnDevice === false && site.enabled === true, "remove site: keepOnDevice false, enabled kept");
  const f1 = await page.evaluate(() => document.activeElement?.textContent);
  check(f1 === "Remove mail.example.com", `remove site: focus on the next row (${f1})`);
  check((await page.textContent("#sites-status")) === "Removed bank.example.", "remove site: status line");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  check(await page.evaluate(() => document.activeElement?.id === "sites-h"), "remove last site: focus on the section heading");

  // Remove a typed name: the key is gone and focus moves on.
  await page.focus("#names li:nth-child(3) button");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  check(await page.evaluate(async () => !("c:aa03" in (await chrome.storage.local.get("c:aa03")))), "remove name: c: key deleted");
  const f2 = await page.evaluate(() => document.activeElement?.textContent);
  check(f2 === "Remove the name Next photo", `remove name: focus on the row above (${f2})`);

  // Clear the log.
  await page.focus("#sent-clear");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  check(await page.evaluate(() => document.activeElement?.id === "sent-h"), "clear: focus on the heading");
  check((await page.textContent("#sent-status")) === "List cleared." && (await page.isVisible("#sent-empty")), "clear: status and empty line");

  // The popup changing settings re-renders the switches.
  await page.evaluate(() => chrome.storage.local.set({ settings: { cloudAllowed: false, showTags: false, suggestedInName: true, enabled: false } }));
  await page.waitForTimeout(150);
  check(await page.evaluate(() => !document.querySelector("#enabled").checked && !document.querySelector("#cloudAllowed").checked), "storage change re-renders switches");
  await page.close();
}

// ---- downloading
{
  const page = await open("downloading", FULL);
  await page.waitForFunction(() => document.querySelector("#model-text")?.textContent?.includes("43%"));
  check(
    (await page.textContent("#model-text")) === "Downloading, 43%. You can close this tab; the download keeps going.",
    "downloading: status text at 43%",
  );
  check((await page.$eval("#model-progress", (p) => p.value)) > 0.43, "downloading: bar value set");
  await axe(page, "downloading");
  await shot(page, "options-downloading-1280.png");
  await page.close();
}

// ---- failed download
{
  const page = await open("fail", FULL);
  await page.click("#model-download");
  await page.waitForFunction(() => document.querySelector("#model-text")?.classList.contains("alert"));
  check((await page.textContent("#model-text"))?.trim().startsWith("The download didn't finish."), "failed: alert line");
  check(await page.isVisible("#model-download"), "failed: button back");
  await axe(page, "failed");
  await shot(page, "options-failed-1280.png");
  await page.close();
}

// ---- dark full, and the phone width
{
  const page = await open("downloadable", FULL, { dark: true });
  await axe(page, "dark full");
  await shot(page, "options-full-dark-1280.png");
  await page.close();
}
{
  // Reduced motion: entrances are a short fade with no movement, so a frame mid-entrance is never shifted.
  const page = await ctx.newPage();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(url);
  const anim = await page.evaluate(() => {
    const s = getComputedStyle(document.querySelector("main > section:nth-child(4)"));
    return { name: s.animationName, delay: s.animationDelay };
  });
  check(anim.name === "fade-in" && anim.delay === "0s", `reduced motion: fade only, no stagger (${anim.name}, ${anim.delay})`);
  await page.close();
  const full = await open("downloadable", FULL, { reduced: true });
  await axe(full, "full reduced motion");
  await full.close();
}
{
  const page = await open("downloadable", FULL, { width: 390, height: 844 });
  const sw390 = await page.evaluate(() => document.documentElement.scrollWidth);
  check(sw390 <= 390, `390px: no horizontal scroll (scrollWidth ${sw390})`);
  await axe(page, "full 390");
  await shot(page, "options-full-390.png");
  await page.close();
}

await ctx.close();
console.log(failures.length ? `\n${failures.length} failed` : "\nall checks passed");
process.exit(failures.length ? 1 : 0);
