// Builds the extension into a scratch folder, loads it in Chromium and checks the toolbar popup in every state,
// light and dark: axe-core (every default rule), a 2x screenshot, the popup's height, that nothing moves when
// the data arrives, the keyboard order, the names list, the switches, contrast measured on the rendered pixels,
// one reduced-motion pass, and a short video of the popup opening (played back, with three frames saved).
//   node tools/ui/popup-check.mjs [output folder]
// The output folder gets dist/ (the build; never the repo's own dist/), shots/ and a throwaway browser profile.
// Without an argument it is a folder in the system temp directory. Exits 1 on any failure.
import { chromium } from "playwright";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromiumPath } from "../../scripts/chromium.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(process.argv[2] || join(tmpdir(), "sayable-popup-check"));
const dist = join(out, "dist");
const shots = join(out, "shots");
mkdirSync(shots, { recursive: true });

// The build's own Try it bundle goes to the scratch folder too, so this script writes nothing into the repo.
const built = spawnSync(process.execPath, [join(root, "scripts/build.mjs")], {
  env: { ...process.env, SAYABLE_OUT_DIR: dist, SAYABLE_IGNORE_ENV_LOCAL: "1", SAYABLE_TRYIT_OUT: join(out, "tryit.js") },
  stdio: "inherit",
});
if (built.status !== 0) {
  console.error("The build failed.");
  process.exit(1);
}

const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const WIDTH = 360;
/** The closed popup must fit in this height; with the names list open it must stay under MAX_OPEN. */
const MAX_CLOSED = 520;
const MAX_OPEN = 580;
const HINT = "To fix it now, move to that control on the page, press Alt+Shift+N and type the right name.";

const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};

/** The throwaway profiles this run made, deleted again at the end. */
const profiles = [];
const profile = () => {
  const dir = mkdtempSync(join(out, "profile-"));
  profiles.push(dir);
  return dir;
};
const launch = (extra = {}) =>
  chromium.launchPersistentContext(profile(), {
    executablePath: chromiumPath(),
    headless: false,
    args: ["--headless=new", `--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: WIDTH, height: 640 },
    deviceScaleFactor: 2,
    ...extra,
  });

const ctx = await launch();
const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
const popupUrl = `chrome-extension://${new URL(sw.url()).host}/popup.html?tabId=1`;

// ------------------------------------------------------------------ states

const counts = (over = {}) => ({ rule: 0, device: 0, cloud: 0, cache: 0, user: 0, shared: 0, ...over });
const tabState = (over = {}) => ({
  host: "shop.example",
  isPrivate: false,
  privateReason: "",
  unnamed: 0,
  lastModelSource: "device",
  deviceStatus: "available",
  ...over,
  counts: counts(over.counts),
});
const SETTINGS = { enabled: true, cloudAllowed: true, showTags: false, suggestedInName: false };
const SITE = { enabled: true, keepOnDevice: false };

const SEVEN = [
  { id: "s1", label: "Search", source: "rule" },
  { id: "s2", label: "Close", source: "rule" },
  { id: "s3", label: "Open cart", source: "device" },
  { id: "s4", label: "Zoom in on the photo", source: "cloud" },
  { id: "s5", label: "Save for later", source: "cloud" },
  { id: "s6", label: "Add to bag", source: "user" },
  { id: "s7", label: "Next photo", source: "shared" },
];

/** What each state stubs: the tab's address, the service worker's answer, the content script's list, the model. */
const STATES = {
  loading: { url: "https://shop.example/boots", loading: true },
  "named-all": {
    url: "https://shop.example/boots",
    state: tabState({ counts: { rule: 2, device: 1, cloud: 2, user: 1, shared: 1 }, lastModelSource: "cloud" }),
    names: SEVEN,
    status: "7 controls named on this page.",
    where: "2 names came from Google's cloud. See what was sent",
  },
  "some-unnamed": {
    url: "https://news.example/story",
    // 7 counted, 4 in the top frame's list: the other 3 are inside embedded frames.
    state: tabState({ host: "news.example", counts: { rule: 3, device: 4 }, unnamed: 2 }),
    names: [
      { id: "n1", label: "Share this story", source: "rule" },
      { id: "n2", label: "Text size", source: "rule" },
      { id: "n3", label: "Show comments", source: "device" },
      { id: "n4", label: "Play video", source: "device" },
    ],
    status: "7 controls named on this page. 2 still have no name.",
    where: "All names were made on this computer.",
  },
  "nothing-to-name": {
    url: "https://docs.example/guide",
    state: tabState({ host: "docs.example" }),
    names: [],
    status: "Every button and link on this page already has a name.",
    where: "Nothing was added to this page.",
  },
  "off-on-site": {
    url: "https://shop.example/boots",
    site: { enabled: false, keepOnDevice: false },
    state: tabState({ counts: { rule: 3 } }),
    names: [],
    status: "Sayable is off on this site.",
  },
  "off-everywhere": {
    url: "https://shop.example/boots",
    settings: { ...SETTINGS, enabled: false },
    state: tabState(),
    names: [],
    status: "Sayable is off for every site.",
  },
  private: {
    url: "https://bank.example/sign-in",
    state: tabState({ host: "bank.example", isPrivate: true, privateReason: "This page has a password field.", counts: { rule: 3, device: 2 } }),
    names: [
      { id: "b1", label: "Show password", source: "rule" },
      { id: "b2", label: "Help", source: "rule" },
      { id: "b3", label: "Close", source: "rule" },
      { id: "b4", label: "Change language", source: "device" },
      { id: "b5", label: "Open chat", source: "device" },
    ],
    status: "5 controls named on this page.",
    where: "Private page. Nothing from this page leaves this computer. This page has a password field.",
  },
  blocked: { url: "chrome://extensions/", status: "Sayable can't run on this page." },
  error: { url: "https://shop.example/boots", tabError: true, status: "Sayable couldn't load. Close this window and open it again." },
  "setup-needed": {
    url: "https://shop.example/boots",
    model: "downloadable",
    state: tabState({ counts: { rule: 5 } }),
    // No list from the page (an old content script): the counts show with no rows under them.
    names: null,
    status: "5 controls named on this page.",
    where: "All names came from built-in rules. No AI was needed.",
  },
};

/** Runs in the popup before its own script: answers for the tab, the service worker, the page and the model. */
function stub(cfg) {
  const never = new Promise(() => {});
  chrome.tabs.get = async (id) => {
    // Loading never ends here: the popup would give up on a silent service worker after a few seconds.
    if (cfg.loading) return never;
    if (cfg.tabError) throw new Error("No tab with id: " + id);
    return { id, url: cfg.url };
  };
  chrome.runtime.sendMessage = (msg) => {
    if (msg?.type !== "get-tab-state") return Promise.resolve(undefined);
    return cfg.loading ? never : Promise.resolve(cfg.state);
  };
  chrome.tabs.sendMessage = (_tabId, msg) => {
    if (cfg.loading) return never;
    if (msg?.type === "sayable:list-names" && cfg.names) return Promise.resolve({ names: cfg.names });
    return Promise.reject(new Error("Could not establish connection. Receiving end does not exist."));
  };
  self.__opened = [];
  chrome.runtime.openOptionsPage = async () => void self.__opened.push("options");
  chrome.tabs.create = async (o) => void self.__opened.push(o.url);
  if (cfg.model === "none") delete self.LanguageModel;
  else self.LanguageModel = { availability: async () => cfg.model ?? "available" };
  // Every text the status line was given, to prove screen readers hear the sentence once and not each tick.
  // Watched from the document itself, which is here before the page's own script has run.
  self.__status = [];
  let last = "";
  new MutationObserver(() => {
    const now = document.getElementById("status")?.textContent ?? "";
    if (now === last) return;
    last = now;
    if (now) self.__status.push(now);
  }).observe(document, { childList: true, characterData: true, subtree: true });
}

/** Resolves when every animation that ends has ended (the loading shimmer never does). */
const settled = (page) =>
  page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))));

async function open(name, { dark = false, reduced = false, settle = true } = {}) {
  const cfg = STATES[name];
  const page = await ctx.newPage();
  page.on("pageerror", (e) => check(false, `${name}: page error: ${e.message}`));
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light", reducedMotion: reduced ? "reduce" : "no-preference" });
  await page.addInitScript(stub, cfg);
  await page.goto(popupUrl);
  await page.evaluate(
    async ([settings, site, key]) => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ settings, [key]: site });
    },
    [cfg.settings ?? SETTINGS, cfg.site ?? SITE, `site:${cfg.url.startsWith("http") ? new URL(cfg.url).hostname : ""}`],
  );
  await page.reload();
  if (cfg.loading) {
    await page.waitForTimeout(500);
    await settled(page);
    return page;
  }
  await page.waitForFunction(() => document.getElementById("app")?.dataset.view === "ready");
  // The entrance, the count and the fades finish well inside a second.
  if (settle) {
    await page.waitForTimeout(1000);
    await settled(page);
  }
  return page;
}

async function axe(page, name) {
  await page.evaluate(axeSource);
  const res = await page.evaluate(() => window.axe.run(document, { resultTypes: ["violations"], restoreScroll: true }));
  for (const v of res.violations) console.log(`  ${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
  check(res.violations.length === 0, `axe ${name}: ${res.violations.length} violations`);
  return res.violations.length;
}

const height = (page) => page.evaluate(() => Math.round(document.body.getBoundingClientRect().height * 10) / 10);
/** How far the document reaches past the body. Chrome sizes the popup to the document, so nothing may stick out. */
async function overhang(page) {
  await page.setViewportSize({ width: WIDTH, height: 200 });
  return page.evaluate(() => document.documentElement.scrollHeight - Math.ceil(document.body.getBoundingClientRect().height));
}
const switchesTop = (page) => page.evaluate(() => Math.round(document.querySelector(".switches").getBoundingClientRect().top * 10) / 10);
const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.textContent?.replace(/\s+/g, " ").trim() ?? null, sel);
/** The sentence as it reads on screen: each count has a hidden copy that only holds its width. */
const sentence = (page) =>
  page.evaluate(() => {
    const copy = document.getElementById("sentence").cloneNode(true);
    for (const ghost of copy.querySelectorAll(".num-ghost")) ghost.remove();
    return copy.textContent.replace(/\s+/g, " ").trim();
  });

async function shot(page, file) {
  const h = Math.ceil(await height(page));
  await page.setViewportSize({ width: WIDTH, height: Math.max(h, 200) });
  const path = join(shots, file);
  const png = await page.screenshot({ path, clip: { x: 0, y: 0, width: WIDTH, height: h } });
  console.log(`  saved ${path}`);
  return png;
}

async function openList(page) {
  await page.focus("#sources > summary");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
}

// ---------------------------------------------- contrast on rendered pixels

const lab = await ctx.newPage();

/**
 * WCAG contrast of an element's words, read from a screenshot: the fill is the middle-luminance pixel of
 * the words' own box and the text is the pixel furthest from it (the solid core of a letter).
 */
async function contrast(page, sel) {
  const rects = await page.evaluate((s) => {
    const node = document.querySelector(s);
    if (!node) return null;
    // A row of the names list may be scrolled out of its box.
    if (node.closest("#names")) node.scrollIntoView({ block: "center" });
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const out = [];
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!t.textContent.trim() || t.parentElement.closest(".sr-only, kbd, .num-ghost")) continue;
      const range = document.createRange();
      range.selectNodeContents(t);
      for (const r of range.getClientRects()) out.push({ x: r.x, y: r.y, w: r.width, h: r.height });
    }
    // Words drawn by CSS (the switch's On and Off) have no text node: the element's own box holds them.
    if (!out.length) {
      const r = node.getBoundingClientRect();
      if (r.width && r.height) out.push({ x: r.x, y: r.y, w: r.width, h: r.height });
    }
    return out;
  }, sel);
  if (!rects?.length) return null;
  const png = await page.screenshot();
  return lab.evaluate(
    async ([b64, boxes]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = new OffscreenCanvas(img.width, img.height);
      const g = canvas.getContext("2d", { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      const lin = (c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
      const lum = (p) => 0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2]);
      const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const pixels = [];
      for (const b of boxes) {
        const x = Math.max(0, Math.floor(b.x * 2));
        const y = Math.max(0, Math.floor(b.y * 2));
        const w = Math.min(img.width - x, Math.ceil(b.w * 2));
        const h = Math.min(img.height - y, Math.ceil(b.h * 2));
        if (w <= 0 || h <= 0) continue;
        const d = g.getImageData(x, y, w, h).data;
        for (let i = 0; i < d.length; i += 4) pixels.push([d[i], d[i + 1], d[i + 2]]);
      }
      if (!pixels.length) return null;
      const byLum = pixels.map((p) => ({ p, l: lum(p) })).sort((a, b) => a.l - b.l);
      const fill = byLum[Math.floor(byLum.length / 2)];
      let ink = fill;
      for (const q of byLum) if (ratio(q.l, fill.l) > ratio(ink.l, fill.l)) ink = q;
      const hex = (p) => "#" + p.map((c) => c.toString(16).padStart(2, "0")).join("");
      return { ratio: Math.round(ratio(ink.l, fill.l) * 100) / 100, text: hex(ink.p), fill: hex(fill.p) };
    },
    [png.toString("base64"), rects],
  );
}

async function contrasts(page, name, list) {
  const h = Math.ceil(await height(page));
  await page.setViewportSize({ width: WIDTH, height: Math.max(h, 200) });
  for (const [what, sel] of list) {
    const c = await contrast(page, sel);
    if (!c) {
      check(false, `contrast ${name}: ${what} not found (${sel})`);
      continue;
    }
    check(c.ratio >= 4.5, `contrast ${name}: ${what} ${c.ratio}:1 (${c.text} on ${c.fill})`);
  }
}

// ------------------------------------------------------- every state, twice

const summary = [];
const tops = {};

for (const dark of [false, true]) {
  const scheme = dark ? "dark" : "light";
  for (const name of Object.keys(STATES)) {
    const cfg = STATES[name];
    const page = await open(name, { dark });
    const label = `${name} ${scheme}`;

    check((await page.$$eval('[role="status"]', (n) => n.length)) === 1, `${label}: one role=status`);
    if (cfg.loading) {
      check((await page.getAttribute("#main", "aria-busy")) === "true", `${label}: main is aria-busy`);
      check(await page.$$eval(".switch input", (n) => n.length === 3 && n.every((i) => i.disabled)), `${label}: three switches, all disabled`);
      check((await page.$$eval(".skeleton", (n) => n.length)) >= 4, `${label}: shimmer blocks stand in for the sentence and lines`);
      check(await page.$eval("#sources", (d) => d.inert), `${label}: the names list cannot be opened yet`);
    } else {
      check((await text(page, "#status")) === cfg.status, `${label}: status says "${await text(page, "#status")}"`);
      check((await sentence(page)) === cfg.status, `${label}: the visible sentence ends on the same words`);
      const said = await page.evaluate(() => self.__status);
      check(said.length === 1 && said[0] === cfg.status, `${label}: screen readers get the sentence once (${said.length} change${said.length === 1 ? "" : "s"})`);
      check((await page.getAttribute("#main", "aria-busy")) === "false", `${label}: aria-busy cleared`);
      check((await page.$$eval(".skeleton", (n) => n.length)) === 0, `${label}: no shimmer left`);
      if (cfg.where) check((await text(page, "#where")) === cfg.where, `${label}: where line "${await text(page, "#where")}"`);
      else check(await page.isHidden("#where"), `${label}: no where line`);
      const usable = name !== "blocked" && name !== "error";
      check(await page.$$eval(".switch input", (n, on) => n.every((i) => i.disabled !== on), usable), `${label}: switches ${usable ? "ready" : "disabled"}`);
      check((await page.isVisible("#setup")) === (name === "setup-needed"), `${label}: setup row ${name === "setup-needed" ? "shows" : "hidden"}`);
      check((await page.isVisible("#open-settings")) === (name === "off-everywhere"), `${label}: Open settings ${name === "off-everywhere" ? "shows" : "hidden"}`);
    }

    const closed = await height(page);
    const top = await switchesTop(page);
    tops[label] = top;
    check(closed <= MAX_CLOSED, `${label}: ${closed}px tall closed (limit ${MAX_CLOSED})`);
    check((await overhang(page)) <= 0, `${label}: nothing reaches past the body`);
    check((await page.evaluate(() => document.documentElement.scrollWidth)) <= WIDTH, `${label}: no sideways scroll`);
    let violations = await axe(page, label);
    let tall = closed;

    if (name === "named-all") {
      await shot(page, `popup-named-all-closed-${scheme}.png`);
      await contrasts(page, label, [
        ["brand", ".brand"],
        ["site name", "#host"],
        ["sentence", "#sentence"],
        ["count on yellow", ".num-mark .num-live"],
        ["where line", "#where-text"],
        ["link", "#where-text a"],
        ["summary", "#sources > summary"],
        ["switch label", "#enabled-label"],
        ["switch hint (smallest gray)", "#tags-hint"],
        ["switch state", ".switch-state"],
        ["footer link", "#all-settings"],
        ["footer hint (smallest gray, on the wash)", ".keys .hint"],
      ]);
      await openList(page);
      tall = await height(page);
      check(tall <= MAX_OPEN, `${label}: ${tall}px tall with the names list open (limit ${MAX_OPEN})`);
      check((await overhang(page)) <= 0, `${label}: nothing reaches past the body with the list open`);
      const groups =await page.$$eval(".group-head", (h) => h.map((x) => x.textContent.replace(/\s+/g, " ").trim()));
      check(
        groups.join(" | ") === "Built-in rules2, 2 names | AI on this computer1, 1 name | Google's cloud2, 2 names | Named by you1, 1 name | Named by others on this site1, 1 name",
        `${label}: groups in order (${groups.join(" | ")})`,
      );
      const buttons = await page.$$eval(".wrong", (b) => b.map((x) => x.getAttribute("aria-label")));
      check(buttons.length === 6 && buttons[0] === "Wrong name: Search" && !buttons.includes("Wrong name: Add to bag"), `${label}: 6 Wrong name buttons, none on the name the user typed`);
      check(await page.$eval("#names", (n) => n.scrollHeight > n.clientHeight), `${label}: the list scrolls inside itself`);
      violations += await axe(page, `${label}, list open`);
      await contrasts(page, `${label}, list open`, [
        ["group label", ".group-head > span:not(.group-count)"],
        ["group count", ".group-count > span[aria-hidden]"],
        ["name", ".name-text"],
        ["Wrong name button", ".wrong"],
      ]);
      await page.$eval("#names", (n) => (n.scrollTop = 0));
    }
    if (name === "some-unnamed") {
      await shot(page, `popup-some-unnamed-closed-${scheme}.png`);
      await openList(page);
      tall = await height(page);
      check(tall <= MAX_OPEN, `${label}: ${tall}px tall with the names list open (limit ${MAX_OPEN})`);
      check((await overhang(page)) <= 0, `${label}: nothing reaches past the body with the list open`);
      check((await text(page, ".frames"))=== "3 more are inside embedded frames.", `${label}: frames line "${await text(page, ".frames")}"`);
      await page.$eval("#names", (n) => (n.scrollTop = n.scrollHeight));
      violations += await axe(page, `${label}, list open`);
      await contrasts(page, `${label}, list open`, [["frames line (gray)", ".frames"]]);
    }
    if (name === "setup-needed") {
      await contrasts(page, label, [
        ["setup text", "#setup p"],
        ["Set up button", "#setup-go"],
      ]);
    }
    if (name === "private") {
      await contrasts(page, label, [
        ["private chip", "#private-text"],
        ["reason (gray)", "#private-reason"],
      ]);
    }
    if (name === "off-on-site" || name === "blocked") await contrasts(page, label, [["second line (gray)", "#detail"]]);
    if (name === "off-everywhere") await contrasts(page, label, [["Open settings button", "#open-settings"]]);

    await shot(page, `popup-${name}-${scheme}.png`);
    summary.push({ state: name, scheme, axe: violations, closed, open: tall === closed ? "" : tall });
    await page.close();
  }
}

// Nothing below the status card moves when the data arrives. A private page is the one exception: its
// lock chip and reason need more room than the two lines the loading layout holds.
for (const scheme of ["light", "dark"]) {
  const base = tops[`loading ${scheme}`];
  for (const name of Object.keys(STATES)) {
    if (name === "loading") continue;
    const top = tops[`${name} ${scheme}`];
    if (name === "private") console.log(`  note: private ${scheme} moves the switches by ${Math.round((top - base) * 10) / 10}px (the lock chip)`);
    else check(Math.abs(top - base) < 0.6, `no jump ${scheme}: switches at ${top}px in ${name}, ${base}px while loading`);
  }
}

// ------------------------------------------------ keyboard, names, switches

{
  const page = await open("named-all");
  const stop = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      if (!a || a === document.body) return null;
      const r = a.getBoundingClientRect();
      const cs = getComputedStyle(a);
      return {
        what: a.getAttribute("aria-label") || a.id || a.textContent.trim().slice(0, 40),
        y: Math.round(r.top),
        ring: cs.outlineStyle === "solid" && parseFloat(cs.outlineWidth) >= 3,
      };
    });
  const walk = async () => {
    const stops = [];
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      const s = await stop();
      if (!s || stops.some((x) => x.what === s.what)) break;
      stops.push(s);
    }
    return stops;
  };

  const closed = await walk();
  console.log(`  tab stops, closed (${closed.length}): ${closed.map((s) => s.what).join(" > ")}`);
  check(
    closed.map((s) => s.what).join(" > ") === "Settings > See what was sent > Where the names came from > s-enabled > s-tags > s-keep > all-settings",
    "keyboard: Tab goes header, link, names list, three switches, footer link",
  );
  check(closed.every((s, i) => i === 0 || s.y >= closed[i - 1].y), "keyboard: Tab follows visual order");
  check(closed.every((s) => s.ring), "keyboard: every stop shows the 3px ring");

  // After the last stop Tab leaves the page (or wraps): focus is never held.
  await page.focus("#all-settings");
  await page.keyboard.press("Tab");
  const after = await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
  check(after !== "all-settings", `keyboard: no focus trap (after the last stop focus is on ${after})`);
  await page.focus("#settings");
  await page.keyboard.press("Shift+Tab");
  const before = await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
  check(before !== "settings", `keyboard: no focus trap backwards (focus is on ${before})`);

  // The names list: Enter opens it, its buttons join the Tab order, the ring stays inside the scroll box.
  const summaryName = await page.$eval("#sources > summary", (s) => s.textContent.trim());
  check(summaryName === "Where the names came from", `names: the summary's name is "${summaryName}"`);
  await page.focus("#sources > summary");
  await page.keyboard.press("Enter");
  const first = await page.evaluate(() => {
    const rows = [...document.querySelectorAll("#names .name")];
    return { open: document.getElementById("sources").open, max: document.getElementById("names").style.maxHeight, delays: rows.slice(0, 3).map((r) => getComputedStyle(r).animationDelay) };
  });
  check(first.open && first.max.endsWith("px"), `names: Enter opens the list and caps it in the same turn (${first.max})`);
  check(new Set(first.delays).size === 3, `names: rows stagger in (${first.delays.join(", ")})`);
  await page.waitForTimeout(900);
  const stops = await walk();
  console.log(`  tab stops, open (${stops.length}): ${stops.map((s) => s.what).join(" > ")}`);
  check(stops.filter((s) => s.what.startsWith("Wrong name: ")).length === 6 && stops.every((s) => s.ring), "names: six Wrong name buttons in the Tab order, each with a ring");
  const clipped = [];
  await page.focus("#sources > summary");
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    const fits = await page.evaluate(() => {
      const b = document.activeElement.getBoundingClientRect();
      const box = document.getElementById("names").getBoundingClientRect();
      // The ring reaches 7px past the button.
      return b.top - 7 >= box.top && b.bottom + 7 <= box.bottom && b.left - 7 >= box.left && b.right + 7 <= box.right;
    });
    if (!fits) clipped.push(i);
  }
  check(clipped.length === 0, `names: every focused button's ring is inside the scroll box (${clipped.length} clipped)`);

  // "Wrong name" with today's stub: the row stays and the hint is read out from a polite live region.
  await page.focus('.wrong[aria-label="Wrong name: Open cart"]');
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
  const hint = await page.evaluate(() => {
    const row = document.querySelector('[data-id="s3"]');
    const p = row.querySelector(".name-hint");
    const box = document.getElementById("names").getBoundingClientRect();
    const b = row.querySelector("button").getBoundingClientRect();
    const h = p.getBoundingClientRect();
    return {
      text: p.textContent,
      live: p.getAttribute("aria-live"),
      described: row.querySelector("button").getAttribute("aria-describedby") === p.id,
      rows: document.querySelectorAll("#names .name").length,
      focus: document.activeElement.getAttribute("aria-label"),
      // The ring reaches 7px past the button.
      seen: b.top - 7 >= box.top && h.bottom <= box.bottom,
    };
  });
  check(hint.text === HINT && hint.live === "polite", `wrong name: the hint shows in a polite live region ("${hint.text}")`);
  check(hint.rows === 7 && hint.focus === "Wrong name: Open cart" && hint.described, "wrong name: the row stays, focus stays, the button is described by the hint");
  check(hint.seen, "wrong name: the button, its ring and the whole hint show inside the list");
  check((await page.$$eval('[aria-live]:not([aria-live="polite"]), [role="alert"]', (n) => n.length)) === 0, "live regions: all polite");
  check((await height(page)) <= MAX_OPEN, `wrong name: still ${await height(page)}px tall with the hint (limit ${MAX_OPEN})`);
  await shot(page, "popup-wrong-name-hint-light.png");
  // The popup reads the page again every two seconds. That must not move a list someone has scrolled.
  const scrolled = await page.$eval("#names", (n) => n.scrollTop);
  await page.waitForTimeout(2300);
  const still = await page.$eval("#names", (n) => n.scrollTop);
  check(scrolled > 0 && still === scrolled, `names: the list stays where it was scrolled (${scrolled}px, then ${still}px)`);
  await axe(page, "named-all light, hint showing");
  await contrasts(page, "named-all light, hint showing", [["hint", ".name-hint:not(:empty)"]]);
  // A second row's hint replaces the first.
  await page.focus('.wrong[aria-label="Wrong name: Close"]');
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  check((await page.$$eval(".name-hint:not(:empty)", (n) => n.length)) === 1, "wrong name: one hint at a time");

  // Space closes the list again.
  await page.focus("#sources > summary");
  await page.keyboard.press("Space");
  check(!(await page.$eval("#sources", (d) => d.open)), "names: Space closes the list");

  // Switches: Space flips one, the write keeps the other fields, and the sentence follows.
  await page.focus("#s-tags");
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  const s = await page.evaluate(async () => (await chrome.storage.local.get("settings")).settings);
  check(s.showTags === true && s.enabled === true && s.cloudAllowed === true && s.suggestedInName === false, "switch: Space turns on Show names on screen, other settings kept");
  await page.focus("#s-keep");
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  let site = await page.evaluate(async () => (await chrome.storage.local.get("site:shop.example"))["site:shop.example"]);
  check(site.keepOnDevice === true && site.enabled === true, "switch: Keep this site on this computer saved under site:shop.example");
  await page.focus("#s-enabled");
  await page.keyboard.press("Space");
  await page.waitForTimeout(500);
  site = await page.evaluate(async () => (await chrome.storage.local.get("site:shop.example"))["site:shop.example"]);
  check(site.enabled === false && site.keepOnDevice === true, "switch: Name controls on this site saved off, keep kept");
  check((await text(page, "#status")) === "Sayable is off on this site.", "switch: the sentence says Sayable is off on this site");
  check((await page.isHidden("#where")) && (await page.isHidden("#sources")), "switch: where line and names list leave with it");
  check(await page.evaluate(() => document.activeElement?.id === "s-enabled"), "switch: focus stays on the switch");
  const offTop = await switchesTop(page);
  check(Math.abs(offTop - tops["loading light"]) < 0.6, `switch: turning the site off moves nothing (${offTop}px)`);
  await page.keyboard.press("Space");
  await page.waitForTimeout(900);
  check((await text(page, "#status")) === "7 controls named on this page.", "switch: back on, the sentence returns");
  const said = await page.evaluate(() => self.__status);
  check(said.join(" | ") === "7 controls named on this page. | Sayable is off on this site. | 7 controls named on this page.", `status: one announcement per change (${said.length})`);

  // The buttons and links that leave the popup.
  await page.click("#settings");
  await page.click("#all-settings");
  const went = await page.evaluate(() => self.__opened);
  check(went.join(",") === "options,options", "Settings and All settings open the options page");
  const href = await page.$eval("#where-text a", (a) => [a.getAttribute("href"), a.target].join(" "));
  check(href === "options.html#sent _blank", `See what was sent links to ${href}`);
  await page.close();
}
{
  const page = await open("setup-needed");
  await page.click("#setup-go");
  check((await page.evaluate(() => self.__opened[0]))?.endsWith("/options.html#where"), "Set up opens the options page at the model section");
  await openList(page);
  check((await page.$$eval("#names .name", (n) => n.length)) === 0 && (await text(page, ".group-head")) === "Built-in rules5, 5 names", "no list from the page: the count shows with no rows");
  check((await height(page)) <= MAX_OPEN, `setup-needed: ${await height(page)}px tall with the list open (limit ${MAX_OPEN})`);
  check(await page.isHidden("#setup"), "setup-needed: the setup row makes room while the list is open");
  await page.keyboard.press("Enter");
  check(await page.isVisible("#setup"), "setup-needed: the setup row is back when the list closes");
  await page.close();
}
{
  const page = await open("off-everywhere");
  await page.focus("#open-settings");
  await page.keyboard.press("Enter");
  check((await page.evaluate(() => self.__opened[0])) === "options", "Open settings opens the options page");
  await page.close();
}
{
  // The count ticks up from 0: caught on its way, then at rest. Screen readers only ever get the final sentence.
  const page = await open("named-all", { settle: false });
  const early = await page.evaluate(() => document.querySelector(".num-live")?.textContent);
  await page.waitForTimeout(1000);
  const late = await page.evaluate(() => document.querySelector(".num-live")?.textContent);
  check(Number(early) < 7 && late === "7", `count ticks up (${early} then ${late})`);
  await page.close();
}

// ---------------------------------------------------------- reduced motion

{
  const page = await open("named-all", { reduced: true, settle: false });
  const now = await page.evaluate(() => {
    const cs = (sel) => getComputedStyle(document.querySelector(sel));
    return {
      num: document.querySelector(".num-live")?.textContent,
      app: [cs(".app").animationName, cs(".app").animationDuration, cs(".app").animationDelay].join(" "),
      card: cs(".switches").animationName,
      mark: cs(".num-mark").animationName,
    };
  });
  check(now.num === "7", `reduced motion: the count does not tick (${now.num} at once)`);
  check(now.app === "fade 0.12s 0s", `reduced motion: the panel only fades, 120ms (${now.app})`);
  check(now.card === "none" && now.mark === "none", `reduced motion: no stagger, no pop (${now.card}, ${now.mark})`);
  await page.focus("#sources > summary");
  await page.keyboard.press("Enter");
  const rows = await page.$$eval("#names .name", (r) => r.map((x) => getComputedStyle(x).animationName));
  check(rows.length === 7 && rows.every((n) => n === "none"), "reduced motion: rows do not stagger or move");
  await page.waitForTimeout(300);
  await axe(page, "named-all reduced motion");
  await shot(page, "popup-named-all-reduced-motion-light.png");
  await page.close();
}

await ctx.close();

// ------------------------------------------------------------------- video

{
  // Playwright records the page at one pixel per CSS pixel, so the video is 360 wide (the screenshots are 2x).
  const video = await launch({ viewport: { width: WIDTH, height: MAX_OPEN }, recordVideo: { dir: shots, size: { width: WIDTH, height: MAX_OPEN } } });
  const page = video.pages()[0] ?? (await video.newPage());
  const worker = video.serviceWorkers()[0] ?? (await video.waitForEvent("serviceworker"));
  await page.addInitScript(stub, STATES["named-all"]);
  await page.waitForTimeout(300);
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html?tabId=1`);
  await page.waitForTimeout(1800);
  await page.focus("#sources > summary");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1500);
  await page.click("#s-tags");
  await page.waitForTimeout(900);
  await page.close();
  const file = join(shots, "popup-open.webm");
  rmSync(file, { force: true });
  await page.video().saveAs(file);
  await page.video().delete();
  await video.close();
  console.log(`  saved ${file}`);

  // Played back, to prove the recording shows the popup: three frames are saved next to it.
  const player = await chromium.launch({ executablePath: chromiumPath() });
  const screen = await player.newPage({ viewport: { width: WIDTH, height: MAX_OPEN } });
  await screen.goto(pathToFileURL(file).href);
  const film = await screen.evaluate(async () => {
    const v = document.querySelector("video");
    if (v.readyState < 1) await new Promise((done) => v.addEventListener("loadedmetadata", done, { once: true }));
    v.removeAttribute("controls");
    v.style.cssText = "position:fixed;inset:0;width:100%;height:100%;object-fit:contain;background:#fff";
    v.pause();
    // A recording made live has no length in its header until it is played or sought past its end.
    if (!Number.isFinite(v.duration)) {
      await new Promise((done) => {
        v.addEventListener("durationchange", () => Number.isFinite(v.duration) && done(), { once: false });
        v.currentTime = 1e6;
      });
    }
    return { seconds: Math.round(v.duration * 10) / 10, width: v.videoWidth, height: v.videoHeight };
  });
  check(film.seconds >= 3 && film.width === WIDTH, `video: ${film.seconds}s, ${film.width}x${film.height}`);
  for (const [n, part] of [0.14, 0.5, 0.98].entries()) {
    await screen.evaluate(
      (t) =>
        new Promise((done) => {
          const v = document.querySelector("video");
          v.addEventListener("seeked", done, { once: true });
          v.currentTime = t;
        }),
      film.seconds * part,
    );
    await screen.waitForTimeout(150);
    const frame = join(shots, `popup-open-frame-${n + 1}.png`);
    await screen.screenshot({ path: frame });
    console.log(`  saved ${frame}`);
  }
  await player.close();
}

for (const dir of profiles) rmSync(dir, { recursive: true, force: true });

console.log("\nstate            scheme  axe  closed px  open px");
for (const r of summary) console.log(`${r.state.padEnd(16)} ${r.scheme.padEnd(7)} ${String(r.axe).padEnd(4)} ${String(r.closed).padEnd(10)} ${r.open}`);
console.log(failures.length ? `\n${failures.length} failed:\n  ${failures.join("\n  ")}` : "\nall checks passed");
process.exit(failures.length ? 1 : 0);
