// Runs the built extension (npm run build:dev, with a Firebase config and an App Check debug token) in
// Playwright's Chromium against the demo pages twice: first served from localhost (a private host, so no
// cloud call may happen), then from the public Firebase Hosting copy (step 5 may use the cloud).
// Chromium has no Gemini Nano, so on the public pages every control the rules leave goes to step 5.
// It watches the offscreen document's network over the DevTools protocol, scores the names with
// test-site/answers.json, and writes fixtures/model-outputs-cloud.json.
import { chromium } from "playwright";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromiumPath } from "./chromium.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const site = join(root, "test-site");
const PUBLIC_BASE = process.env.SAYABLE_PUBLIC_BASE || "https://sayable-hybrid.web.app";
const answers = JSON.parse(readFileSync(join(site, "answers.json"), "utf8")).controls;
const pages = [...new Set(answers.map((a) => a.page))];
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const score = (a, label) => (!label ? 0 : norm(label) === norm(a.expected) ? 2 : a.acceptable.some((x) => norm(x) === norm(label)) ? 1 : 0);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2)) : null;
};

if (!existsSync(join(dist, "offscreen.js")) || !readFileSync(join(dist, "offscreen.js"), "utf8").includes("FIREBASE_APPCHECK_DEBUG_TOKEN")) {
  console.error("Run `npm run build:dev` first (dist/ needs the Firebase config and the App Check debug token).");
  process.exit(2);
}

// ---------------------------------------------------------------- local (private) server
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json" };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "");
  const file = join(site, path || "bank.html");
  if (!file.startsWith(site) || !existsSync(file)) return void res.writeHead(404).end("Not found");
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const LOCAL_BASE = `http://localhost:${server.address().port}`;

// ---------------------------------------------------------------- browser
const profile = mkdtempSync(join(tmpdir(), "sayable-cloud-"));
const ctx = await chromium.launchPersistentContext(profile, {
  executablePath: chromiumPath(),
  headless: false,
  args: ["--headless=new", `--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--remote-debugging-port=0"],
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
});
const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
const chromeVersion = ctx.browser()?.version() ?? (await sw.evaluate(() => navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1]));

// The offscreen document is not a Playwright page, so watch it over the DevTools protocol.
const port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0];
const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let nextId = 1;
const send = (method, params = {}, sessionId) => ws.send(JSON.stringify({ id: nextId++, method, params, sessionId }));
const net = []; // {phase, url, method, start, end, status}
const byId = new Map();
let phase = "local";
let offscreenSession = null;
let watchedFrom = null; // the phase in which the offscreen document was first watched
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === "Target.targetCreated" || m.method === "Target.targetInfoChanged") {
    const t = m.params.targetInfo;
    if (t.url.endsWith("/offscreen.html") && !t.attached && !offscreenSession) send("Target.attachToTarget", { targetId: t.targetId, flatten: true });
  } else if (m.method === "Target.attachedToTarget" && m.params.targetInfo.url.endsWith("/offscreen.html")) {
    offscreenSession = m.params.sessionId;
    watchedFrom ??= phase;
    send("Network.enable", {}, offscreenSession);
    send("Runtime.runIfWaitingForDebugger", {}, offscreenSession);
  } else if (m.sessionId === offscreenSession && m.method === "Network.requestWillBeSent") {
    const r = { phase, url: m.params.request.url, method: m.params.request.method, start: m.params.timestamp, end: null, status: null };
    byId.set(m.params.requestId, r);
    net.push(r);
  } else if (m.sessionId === offscreenSession && m.method === "Network.responseReceived") {
    const r = byId.get(m.params.requestId);
    if (r) r.status = m.params.response.status;
  } else if (m.sessionId === offscreenSession && (m.method === "Network.loadingFinished" || m.method === "Network.loadingFailed")) {
    const r = byId.get(m.params.requestId);
    if (r) r.end = m.params.timestamp;
  }
});
send("Target.setDiscoverTargets", { discover: true });

await sw.evaluate(() => chrome.storage.local.set({ settings: { cloudAllowed: true, showTags: false, suggestedInName: false } }));

const isGoogleApi = (u) => /^https:\/\/[a-z0-9.-]*googleapis\.com\//.test(u);
const isGenerate = (u) => /:generateContent|:streamGenerateContent/.test(u);

async function visit(base, page) {
  const tab = await ctx.newPage();
  await tab.goto(`${base}/${page}`);
  const ids = answers.filter((a) => a.page === page).map((a) => a.id);
  // Names land as the ladder finishes; stop when nothing changed for 8 s (max 90 s).
  let last = "";
  let stableSince = Date.now();
  const t0 = Date.now();
  while (Date.now() - t0 < 90_000) {
    await tab.waitForTimeout(1000);
    const now = JSON.stringify(await tab.$$eval("[data-bn]", (els) => els.map((e) => `${e.id}=${e.getAttribute("aria-label")}`)));
    const pending = net.some((r) => r.end === null);
    if (now !== last || pending) {
      last = now;
      stableSince = Date.now();
    } else if (Date.now() - stableSince > 8000 && Date.now() - t0 > 6000) break;
  }
  const labels = await tab.evaluate(
    (list) => Object.fromEntries(list.map((id) => [id, document.getElementById(id)?.hasAttribute("data-bn") ? document.getElementById(id).getAttribute("aria-label") : null])),
    ids,
  );
  await tab.close();
  return labels;
}

async function cloudLog() {
  return (await sw.evaluate(async () => (await chrome.storage.local.get("cloudLog")).cloudLog)) ?? [];
}

// Phase 1: localhost is private, so the cloud must never be called.
const local = {};
for (const p of pages) Object.assign(local, await visit(LOCAL_BASE, p));
const localLog = await cloudLog();
const localCloudCalls = net.filter((r) => r.phase === "local" && isGoogleApi(r.url));

// Phase 2: the public copy.
phase = "public";
const pub = {};
for (const p of pages) Object.assign(pub, await visit(PUBLIC_BASE, p));
await new Promise((r) => setTimeout(r, 1500));
const log = await cloudLog();
const rcStored = await sw.evaluate(async () => (await chrome.storage.local.get("remoteConfig")).remoteConfig);
const publicNet = net.filter((r) => r.phase === "public");
const rcFetches = publicNet.filter((r) => r.url.includes("firebaseremoteconfig.googleapis.com"));
const generates = publicNet.filter((r) => isGenerate(r.url));

ws.close();
await ctx.close();
server.close();

// ---------------------------------------------------------------- score
// The cloud sees short stand-in ids (c1, c2, ...), not the page's ids, so match its answers by name.
const cloudAnswers = [];
for (const e of log) {
  try {
    cloudAnswers.push(...(JSON.parse(e.response).labels ?? []));
  } catch {
    // Unparseable answers stay out; rejectLabel saw the same text.
  }
}
function tally(labels) {
  let acceptable = 0;
  const wrong = [];
  for (const a of answers) {
    const label = labels[a.id];
    if (score(a, label) > 0) acceptable++;
    else if (label) wrong.push(`${a.id} "${label}"`);
  }
  return { acceptable, confidentWrong: wrong.length, wrong };
}
const localTally = tally(local);
const publicTally = tally(pub);
const latencies = generates.filter((r) => r.end).map((r) => Math.round((r.end - r.start) * 1000));
const outputs = {};
for (const a of answers) {
  // Named on the public page but not by the rules on localhost: step 5 named it.
  if (!pub[a.id] || local[a.id]) continue;
  const c = cloudAnswers.find((x) => norm(x.label) === norm(pub[a.id]));
  outputs[a.id] = { label: pub[a.id], confidence: c?.confidence ?? "", source: "cloud", step: 5, ms: median(latencies) };
}
const fixture = {
  synthetic: false,
  note: `Recorded by npm run eval:cloud on ${new Date().toISOString().slice(0, 10)}: the built extension in Chromium ${chromeVersion} (no Gemini Nano, so step 5 names everything the rules leave) on ${PUBLIC_BASE}. Names are what the extension applied to the page; 'raw' is the cloud's own answer.`,
  chrome: chromeVersion,
  host: PUBLIC_BASE,
  outputs,
  inferenceSources: [...new Set(log.map((e) => e.inferenceSource))],
  cloudRequests: generates.map((r) => ({ url: r.url.replace(/\?.*$/, ""), status: r.status, ms: r.end ? Math.round((r.end - r.start) * 1000) : null })),
  medianCloudMs: median(latencies),
  remoteConfig: { fetches: rcFetches.map((r) => ({ status: r.status })), stored: rcStored ?? null },
  offscreenWatchedFrom: watchedFrom,
  privateRun: { host: "localhost", googleApiRequests: localCloudCalls.length, cloudLogEntries: localLog.length, ...localTally },
  publicRun: { ...publicTally, applied: pub },
  cloudLog: log,
};
writeFileSync(join(root, "fixtures", "model-outputs-cloud.json"), JSON.stringify(fixture, null, 2) + "\n");

console.log(`Chromium ${chromeVersion}; offscreen document watched from the ${watchedFrom} phase`);
console.log(`localhost (private): ${localTally.acceptable}/30 acceptable, ${localTally.confidentWrong} confident-wrong; Google API requests from the offscreen document: ${localCloudCalls.length}; cloud log entries: ${localLog.length}`);
console.log(`${PUBLIC_BASE}: ${publicTally.acceptable}/30 acceptable, ${publicTally.confidentWrong} confident-wrong ${publicTally.wrong.join(", ")}`);
console.log(`cloud requests: ${generates.length} (status ${generates.map((r) => r.status).join(",")}), latency ms ${latencies.join(", ")}, median ${median(latencies)}`);
console.log(`inferenceSource: ${fixture.inferenceSources.join(", ") || "none"}`);
console.log(`Remote Config fetches: ${rcFetches.map((r) => r.status).join(",") || "none"}; stored: ${rcStored ? JSON.stringify(rcStored) : "none"}`);
console.log("Wrote fixtures/model-outputs-cloud.json");
