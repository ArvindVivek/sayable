// The whole ladder, live, in one browser: the dev build of the extension (service worker, offscreen document,
// Firebase AI Logic, App Check, Remote Config) loaded into branded Chrome, on the hosted demo pages.
//
//   Scenario "nano":           a spare profile that holds a copy of the on-device model (SAYABLE_NANO_PROFILE).
//                              Rules first, then Gemini Nano, then the cloud only for what Nano leaves on public pages.
//   Scenario "cloud-fallback": a brand-new empty profile, so Chrome has no on-device model. Private pages get
//                              rules only; the public page falls back to Gemini in the cloud.
//
// For every control in test-site/answers.json it records which step named it (the data-bn mark the content
// script sets: rule = step 2, device = steps 3-4, cloud = step 5), the time from page load to the name, and
// every request any extension or page target made to firebasevertexai.googleapis.com, per page.
// bank.html (password field) and form.html (card fields) are private on any host, so they must make 0.
//
// Usage: npm run build:dev with SAYABLE_OUT_DIR, or plain build:dev into dist/, then
//   SAYABLE_NANO_PROFILE=/path/to/spare-profile node scripts/eval-ladder.mjs [nano|cloud-fallback]
// SAYABLE_EXT_DIR overrides the extension folder (default dist/). SAYABLE_LADDER_SCRATCH is where the
// empty profile for the fallback run goes (default the system temp folder). Never point either at your own profile.
import { chromium } from "playwright";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ext = process.env.SAYABLE_EXT_DIR || join(root, "dist");
const BASE = process.env.SAYABLE_PUBLIC_BASE || "https://sayable-hybrid.web.app";
const answers = JSON.parse(readFileSync(join(root, "test-site", "answers.json"), "utf8")).controls;
const pages = [...new Set(answers.map((a) => a.page))];
const scenarios = process.argv[2] ? [process.argv[2]] : ["nano", "cloud-fallback"];
const VERTEX = "firebasevertexai.googleapis.com";
/** Nano answers twice per batch (text, then image) at 15-20 s each on a loaded Mac, so allow minutes per page. */
const PAGE_MAX_MS = 300_000;
/** A page is done when no name changed and no request was open for this long. */
const QUIET_MS = 12_000;

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const score = (a, label) => (!label ? 0 : norm(label) === norm(a.expected) ? 2 : a.acceptable.some((x) => norm(x) === norm(label)) ? 1 : 0);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2)) : null;
};
const STEP = { rule: "2 rules", device: "3-4 Gemini Nano", cloud: "5 cloud", cache: "0 cache", user: "user" };

if (!existsSync(join(ext, "offscreen.js")) || !readFileSync(join(ext, "offscreen.js"), "utf8").includes("FIREBASE_APPCHECK_DEBUG_TOKEN")) {
  console.error(`Build the dev extension first (npm run build:dev); ${ext} needs the Firebase config and the App Check debug token.`);
  process.exit(2);
}

// Records every name the content script sets or removes, with the time since navigation, in the page itself.
const recorder = () => {
  const log = [];
  Object.defineProperty(window, "__sayableLadder", { value: log });
  new MutationObserver((muts) => {
    for (const m of muts) {
      const el = m.target;
      if (!(el instanceof Element) || !el.id) continue;
      log.push({ id: el.id, t: Math.round(performance.now()), source: el.getAttribute("data-bn"), label: el.getAttribute("aria-label") });
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-bn", "aria-label"] });
};

async function runScenario(name) {
  let profile;
  const ignore = ["--disable-extensions", "--disable-background-networking", "--disable-field-trial-config"];
  const features = ["--disable-features=SayableNone"];
  if (name === "nano") {
    profile = process.env.SAYABLE_NANO_PROFILE;
    if (!profile || !existsSync(join(profile, "OptGuideOnDeviceModel"))) {
      console.error("Set SAYABLE_NANO_PROFILE to a spare Chrome user-data-dir that holds a copy of OptGuideOnDeviceModel.");
      process.exit(2);
    }
    // Chrome reports the model as unavailable while component updates are off, so let them run here.
    ignore.push("--disable-component-update");
    features.push(
      "--enable-features=OptimizationGuideOnDeviceModel:BypassPerfRequirement/true,PromptAPIForGeminiNano,PromptAPIForGeminiNanoMultimodalInput",
    );
  } else {
    // An empty profile with component updates off: no model, and Chrome cannot start a 4 GB download.
    const scratch = process.env.SAYABLE_LADDER_SCRATCH || tmpdir();
    mkdirSync(scratch, { recursive: true });
    profile = mkdtempSync(join(scratch, "sayable-ladder-nomodel-"));
  }

  const ctx = await chromium.launchPersistentContext(profile, {
    channel: "chrome",
    headless: false,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    ignoreDefaultArgs: ignore,
    // Branded Chrome ignores --load-extension, so the extension is loaded over the DevTools pipe below.
    args: ["--enable-unsafe-extension-debugging", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", ...features],
  });
  const chromeVersion = ctx.browser()?.version() ?? "unknown";
  const pipe = await ctx.browser().newBrowserCDPSession();
  const { id: extId } = await pipe.send("Extensions.loadUnpacked", { path: ext });
  const sw =
    ctx.serviceWorkers().find((w) => w.url().includes(extId)) ??
    (await ctx.waitForEvent("serviceworker", { predicate: (w) => w.url().includes(extId) }));
  await sw.evaluate(async () => {
    await chrome.storage.local.clear(); // no names remembered from an earlier run
    await chrome.storage.session.clear();
    await chrome.storage.local.set({ settings: { cloudAllowed: true, showTags: true, suggestedInName: false } });
  });

  // Every target (pages, the service worker, the offscreen document) over the DevTools port, for its network.
  const port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0];
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let nextId = 1;
  const send = (method, params = {}, sessionId) => ws.send(JSON.stringify({ id: nextId++, method, params, sessionId }));
  const sessions = new Map(); // sessionId -> target url
  const attached = new Set();
  const net = [];
  const byId = new Map();
  const consoleLines = [];
  let phase = "setup";
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === "Target.targetCreated" || m.method === "Target.targetInfoChanged") {
      const t = m.params.targetInfo;
      if (!attached.has(t.targetId) && ["page", "service_worker", "background_page", "other"].includes(t.type)) {
        attached.add(t.targetId);
        send("Target.attachToTarget", { targetId: t.targetId, flatten: true });
      }
    } else if (m.method === "Target.attachedToTarget") {
      sessions.set(m.params.sessionId, m.params.targetInfo.url);
      send("Network.enable", {}, m.params.sessionId);
      if (m.params.targetInfo.url.endsWith("/offscreen.html")) send("Runtime.enable", {}, m.params.sessionId);
      send("Runtime.runIfWaitingForDebugger", {}, m.params.sessionId);
    } else if (m.method === "Network.requestWillBeSent") {
      const r = { phase, target: sessions.get(m.sessionId) ?? "?", url: m.params.request.url, start: m.params.timestamp, end: null, status: null };
      byId.set(`${m.sessionId}/${m.params.requestId}`, r);
      net.push(r);
    } else if (m.method === "Network.responseReceived") {
      const r = byId.get(`${m.sessionId}/${m.params.requestId}`);
      if (r) r.status = m.params.response.status;
    } else if (m.method === "Network.loadingFinished" || m.method === "Network.loadingFailed") {
      const r = byId.get(`${m.sessionId}/${m.params.requestId}`);
      if (r) r.end = m.params.timestamp;
    } else if (m.method === "Runtime.consoleAPICalled") {
      const text = m.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
      if (text.includes("[Sayable]")) consoleLines.push({ phase, level: m.params.type, text: text.slice(0, 300) });
    }
  });
  send("Target.setDiscoverTargets", { discover: true });
  await ctx.addInitScript(recorder);
  console.log(`[${name}] extension loaded, watching the network`);

  // What the on-device gate sees, from an extension page (the same origin as the offscreen document).
  const probe = await ctx.newPage();
  await probe.goto(`chrome-extension://${extId}/popup.html`);
  let availability = "";
  for (let i = 0; i < (name === "nano" ? 30 : 3) && availability !== "available"; i++) {
    // availability() can stay pending in a profile with no model, so give it 10 s.
    availability = await probe.evaluate(async () =>
      "LanguageModel" in self
        ? Promise.race([
            LanguageModel.availability({ expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }], expectedOutputs: [{ type: "text", languages: ["en"] }] }),
            new Promise((r) => setTimeout(() => r("no answer in 10 s"), 10_000)),
          ])
        : "no LanguageModel",
    );
    if (availability !== "available") await probe.waitForTimeout(2000);
  }
  await probe.close();
  console.log(`[${name}] Chrome ${chromeVersion}, extension ${extId}, LanguageModel.availability() = ${availability}`);
  if (name === "nano" && availability !== "available") throw new Error("Gemini Nano is not available in this profile");

  const isVertex = (u) => u.includes(VERTEX);
  const shotsDir = join(root, "docs", "screenshots");
  const results = [];
  for (const file of pages) {
    phase = file;
    const tab = await ctx.newPage();
    await tab.goto(`${BASE}/${file}`);
    const t0 = Date.now();
    let last = "";
    let quietSince = Date.now();
    while (Date.now() - t0 < PAGE_MAX_MS) {
      await tab.waitForTimeout(1000);
      const now = JSON.stringify(await tab.evaluate(() => window.__sayableLadder.length));
      const open = net.some((r) => r.end === null && isVertex(r.url));
      // The tag layer is drawn once the first naming pass has finished (src/content/content.ts), so its absence
      // means a model call is still running. A first Nano call on a cold model takes longer than QUIET_MS.
      const passDone = await tab.evaluate(() => document.querySelector("sayable-tags") !== null);
      if (now !== last || open || !passDone) {
        last = now;
        quietSince = Date.now();
      } else if (Date.now() - quietSince > QUIET_MS && Date.now() - t0 > 8000) break;
    }
    const log = await tab.evaluate(() => window.__sayableLadder);
    // Layout at the end, so a control the scan skipped can be told apart from one the ladder could not name.
    const layout = await tab.evaluate((ids) =>
      Object.fromEntries(
        ids.map((id) => {
          const el = document.getElementById(id);
          const r = el?.getBoundingClientRect();
          return [id, el ? { w: Math.round(r.width), h: Math.round(r.height), visible: el.checkVisibility(), bn: el.getAttribute("data-bn"), ariaLabel: el.getAttribute("aria-label") } : null];
        }),
      ),
      answers.filter((a) => a.page === file).map((a) => a.id),
    );
    const tagsShown = await tab.evaluate(() => document.querySelector("sayable-tags") !== null);
    const record = await sw.evaluate(async () => {
      const all = await chrome.storage.session.get(null);
      return Object.entries(all).filter(([k]) => k.startsWith("tab:")).map(([, v]) => v);
    });
    const tabRecord = record.find((r) => String(r.url).includes(file)) ?? null;
    const shot = join(shotsDir, `ladder-${name}-${file.replace(".html", "")}.png`);
    await tab.screenshot({ path: shot });
    await tab.close();

    const controls = answers
      .filter((a) => a.page === file)
      .map((a) => {
        const marks = log.filter((x) => x.id === a.id && x.source);
        const final = marks.at(-1);
        const label = final?.label ?? null;
        return {
          id: a.id,
          expected: a.expected,
          label,
          source: final?.source ?? null,
          step: final ? STEP[final.source] ?? final.source : "unnamed",
          msFromLoad: final ? final.t : null,
          score: score(a, label),
          layout: layout[a.id],
        };
      });
    const vertex = net.filter((r) => r.phase === file && isVertex(r.url));
    results.push({
      page: file,
      private: tabRecord?.isPrivate ?? tabRecord?.privacy?.isPrivate ?? null,
      tabRecord,
      tagsShown,
      controls,
      vertexRequests: vertex.map((r) => ({ target: r.target, url: r.url.replace(/\?.*$/, ""), status: r.status, ms: r.end ? Math.round((r.end - r.start) * 1000) : null })),
      screenshot: `docs/screenshots/ladder-${name}-${file.replace(".html", "")}.png`,
    });
    console.log(`[${name}] ${file}: ${controls.filter((c) => c.source).length}/${controls.length} named, ${vertex.length} requests to ${VERTEX}`);
  }

  const cloudLog = (await sw.evaluate(async () => (await chrome.storage.local.get("cloudLog")).cloudLog)) ?? [];
  const remoteConfig = (await sw.evaluate(async () => (await chrome.storage.local.get("remoteConfig")).remoteConfig)) ?? null;
  await pipe.send("Extensions.uninstall", { id: extId }).catch(() => {});
  ws.close();
  await ctx.close();

  const all = results.flatMap((r) => r.controls.map((c) => ({ ...c, page: r.page })));
  const bySource = {};
  for (const c of all) {
    const k = c.step;
    bySource[k] ??= { count: 0, ms: [] };
    bySource[k].count++;
    if (c.msFromLoad !== null) bySource[k].ms.push(c.msFromLoad);
  }
  const steps = Object.fromEntries(Object.entries(bySource).map(([k, v]) => [k, { count: v.count, medianMsFromLoad: median(v.ms) }]));
  const generates = results.flatMap((r) => r.vertexRequests.filter((x) => /generateContent/.test(x.url)));
  const fixture = {
    synthetic: false,
    scenario: name,
    note:
      `Recorded by scripts/eval-ladder.mjs on ${new Date().toISOString().slice(0, 10)}: the dev build loaded into branded Chrome ${chromeVersion} ` +
      `(${name === "nano" ? "spare profile with the on-device model" : "new empty profile, no on-device model"}) on ${BASE}. ` +
      "'step' comes from the data-bn mark on the control; 'msFromLoad' is the time from navigation to the name. " +
      "Device names pass the ON_DEVICE inferenceSource tripwire in src/offscreen/ai.ts before they are returned; cloud names carry the inferenceSource in cloudLog.",
    chrome: chromeVersion,
    host: BASE,
    availability,
    summary: {
      acceptable: all.filter((c) => c.score > 0).length,
      confidentWrong: all.filter((c) => c.label && c.score === 0).length,
      total: all.length,
      steps,
      privatePageVertexRequests: results.filter((r) => r.private).reduce((n, r) => n + r.vertexRequests.length, 0),
      cloudGenerateRequests: generates.length,
      medianCloudRequestMs: median(generates.filter((x) => x.ms !== null).map((x) => x.ms)),
      inferenceSources: [...new Set(cloudLog.map((e) => e.inferenceSource))],
    },
    pages: results,
    offscreenConsole: consoleLines,
    remoteConfig,
    cloudLog,
  };
  const out = join(root, "fixtures", `ladder-live-${name}.json`);
  writeFileSync(out, JSON.stringify(fixture, null, 2) + "\n");
  console.log(`[${name}] ${fixture.summary.acceptable}/${fixture.summary.total} acceptable, ${fixture.summary.confidentWrong} confident-wrong`);
  for (const [k, v] of Object.entries(steps)) console.log(`[${name}]   step ${k}: ${v.count} controls, median ${v.medianMsFromLoad} ms from load`);
  console.log(`[${name}] private-page requests to ${VERTEX}: ${fixture.summary.privatePageVertexRequests}; cloud generateContent: ${generates.length}, median ${fixture.summary.medianCloudRequestMs} ms; inferenceSource ${fixture.summary.inferenceSources.join(", ") || "none"}`);
  console.log(`Wrote ${out}`);
}

for (const s of scenarios) await runScenario(s);
