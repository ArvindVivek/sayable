// Live Gemini Nano eval, Node side. Run with `npm run eval:nano` (scripts/eval-nano.mjs bundles this file
// and eval/nano/harness.ts). It serves test-site/ on localhost, opens branded Chrome on a throwaway profile
// that holds a copy of the on-device model, runs the harness on each demo page, scores the names with the
// answer key, and writes fixtures/model-outputs-nano-<chrome>.json. On-device only: no Firebase, no cloud.
//
// SAYABLE_NANO_PROFILE must point at a Chrome user-data-dir that is NOT your everyday profile, with a copy
// of your profile's OptGuideOnDeviceModel folder inside it (see the README, "Eval on the demo pages").

import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import type { AddressInfo } from "node:net";
import { chromium, type Page } from "playwright";
import { score, type Answer, type RecordedOutput } from "../run";
import type { NanoRow, NanoRunOptions, NanoRunResult } from "./harness";

const [root, bundlePath] = [process.argv[2]!, process.argv[3]!];
const repeats = Number(process.env.SAYABLE_NANO_REPEATS ?? 3);
/** Nano-alone runs ask about every control; at the extension's batch of 8 most requests hit the 20 s timeout. */
const aloneBatch = Number(process.env.SAYABLE_NANO_ALONE_BATCH ?? 2);
/** Set to 1 to skip the two Nano-alone runs (they take most of the time on a loaded machine). */
const ladderOnly = process.env.SAYABLE_NANO_LADDER_ONLY === "1";
/** Appended to the fixture name, so a re-run can sit next to an earlier recording instead of replacing it. */
const outSuffix = (process.env.SAYABLE_NANO_OUT_SUFFIX ?? "").replace(/[^a-z0-9-]/gi, "");
const profile = process.env.SAYABLE_NANO_PROFILE;
if (!profile || !existsSync(join(profile, "OptGuideOnDeviceModel"))) {
  console.error("Set SAYABLE_NANO_PROFILE to a spare Chrome user-data-dir that holds a copy of OptGuideOnDeviceModel.");
  process.exit(2);
}

const read = (p: string) => readFileSync(join(root, p), "utf8");
const answers = (JSON.parse(read("test-site/answers.json")) as { controls: Answer[] }).controls;
const pages = [...new Set(answers.map((a) => a.page))];
const bundle = readFileSync(bundlePath, "utf8");

// A static server for test-site/, so the pages load exactly as they do for a person.
const site = join(root, "test-site");
const TYPES: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
  const path = normalize(join(site, decodeURIComponent((req.url ?? "/").split("?")[0]!)));
  if (!path.startsWith(site) || !existsSync(path)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" }).end(readFileSync(path));
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://localhost:${(server.address() as AddressInfo).port}`;

const ctx = await chromium.launchPersistentContext(profile, {
  channel: "chrome",
  headless: false,
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  // Playwright's defaults switch off component updates and field trials, and Chrome then reports the
  // on-device model as unavailable. A later --disable-features wins over Playwright's own list.
  ignoreDefaultArgs: ["--disable-component-update", "--disable-background-networking", "--disable-field-trial-config"],
  args: [
    "--disable-features=SayableNone",
    "--enable-features=OptimizationGuideOnDeviceModel:BypassPerfRequirement/true,PromptAPIForGeminiNano,PromptAPIForGeminiNanoMultimodalInput",
    "--no-first-run",
    "--no-default-browser-check",
  ],
});
const chromeVersion = ctx.browser()?.version() ?? "unknown";
const page: Page = ctx.pages()[0] ?? (await ctx.newPage());

async function open(file: string): Promise<void> {
  await page.goto(`${base}/${file}`);
  // form.html adds its SPA buttons from a 2 s timer: wait for them.
  for (const a of answers.filter((x) => x.page === file && x.spa)) await page.waitForSelector(`#${a.id}`, { timeout: 10_000 });
  await page.addScriptTag({ content: bundle });
}

type Api = { sayableNano: { run(o: NanoRunOptions): Promise<NanoRunResult>; status(): Promise<string>; warmup(): Promise<number> } };

await open(pages[0]!);
let status = "";
for (let i = 0; i < 30 && status !== "available"; i++) {
  status = await page.evaluate(() => (globalThis as unknown as Api).sayableNano.status());
  if (status !== "available") await page.waitForTimeout(2000);
}
console.log(`Chrome ${chromeVersion}: LanguageModel.availability() = ${status}`);
if (status !== "available") {
  await ctx.close();
  server.close();
  process.exit(3);
}
const coldStartMs = await page.evaluate(() => (globalThis as unknown as Api).sayableNano.warmup());
console.log(`First prompt after launch (cold model load): ${coldStartMs} ms`);

interface Scored extends NanoRow {
  page: string;
  expected: string;
  score: 0 | 1 | 2;
  confidentWrong: boolean;
}

interface RunSummary {
  name: string;
  repeat: number;
  acceptable: number;
  confidentWrong: number;
  total: number;
  /** Controls Nano was asked about, and how many of those it named acceptably. */
  modelAsked: number;
  modelAcceptable: number;
  requestMs: number[];
  rows: Scored[];
  raw: string[];
  rejected: string[];
  errors: string[];
}

async function runOnce(name: string, ladder: boolean, images: boolean, batchSize: number, repeat: number): Promise<RunSummary> {
  const rows: Scored[] = [];
  const raw: string[] = [];
  const rejected: string[] = [];
  const errors: string[] = [];
  const requestMs: number[] = [];
  for (const file of pages) {
    await open(file);
    const screenshot = images ? `data:image/png;base64,${(await page.screenshot({ type: "png" })).toString("base64")}` : undefined;
    const ids = answers.filter((a) => a.page === file).map((a) => a.id);
    const opts: NanoRunOptions = { ids, ladder, batchSize, floor: "medium", ...(screenshot ? { screenshot } : {}) };
    const r = await page.evaluate((o) => (globalThis as unknown as Api).sayableNano.run(o), opts);
    raw.push(...r.raw);
    rejected.push(...r.rejected);
    errors.push(...r.errors);
    const perBatch = new Map<number, number>();
    for (const row of r.rows) if (row.batch >= 0) perBatch.set(row.batch, row.ms);
    requestMs.push(...perBatch.values());
    for (const row of r.rows) {
      const a = answers.find((x) => x.page === file && x.id === row.id)!;
      const s = score(a, row.label);
      rows.push({ ...row, page: file, expected: a.expected, score: s, confidentWrong: s === 0 && row.label !== "" });
    }
  }
  const asked = rows.filter((x) => x.batch >= 0);
  return {
    name,
    repeat,
    acceptable: rows.filter((x) => x.score > 0).length,
    confidentWrong: rows.filter((x) => x.confidentWrong).length,
    total: rows.length,
    modelAsked: asked.length,
    modelAcceptable: asked.filter((x) => x.score > 0).length,
    requestMs,
    rows,
    raw,
    rejected,
    errors,
  };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};

const runs: RunSummary[] = [];
const plan: Array<[string, boolean, boolean, number, number]> = [
  ["ladder: rules, then Nano with text and image (the extension's path)", true, true, 8, repeats],
  [`Nano alone on all 30, text and image, ${aloneBatch} per request`, false, true, aloneBatch, 1],
  [`Nano alone on all 30, text only (step 3), ${aloneBatch} per request`, false, false, aloneBatch, 1],
];
for (const [name, ladder, images, batchSize, times] of ladderOnly ? plan.slice(0, 1) : plan) {
  for (let k = 1; k <= times; k++) {
    const r = await runOnce(name, ladder, images, batchSize, k);
    runs.push(r);
    console.log(
      `${name} #${k}: ${r.acceptable}/${r.total} acceptable, ${r.confidentWrong} confident-wrong; ` +
        `Nano ${r.modelAcceptable}/${r.modelAsked}; median request ${median(r.requestMs)} ms` +
        (r.errors.length ? `; failed requests: ${r.errors.join(", ")}` : ""),
    );
    for (const x of r.rows.filter((y) => y.batch >= 0)) {
      console.log(`  ${x.id.padEnd(4)} ${String(x.score)} ${(x.label || "(none)").padEnd(28)} ${x.confidence.padEnd(7)} expected ${x.expected}`);
    }
  }
}
await ctx.close();
server.close();

// The fixture replays the first ladder run in `npm run eval`; every run is kept for the record.
const first = runs[0]!;
const outputs: Record<string, RecordedOutput> = {};
for (const x of first.rows) {
  if (x.batch < 0 || x.step === null || x.step === 2) continue;
  outputs[x.id] = { label: x.label, confidence: x.confidence as RecordedOutput["confidence"], source: "device", step: x.step, ms: x.ms };
}
const major = chromeVersion.split(".")[0];
const out = join(root, "fixtures", `model-outputs-nano-chrome${major}${outSuffix ? `-${outSuffix}` : ""}.json`);
writeFileSync(
  out,
  JSON.stringify(
    {
      synthetic: false,
      note:
        `Recorded from Gemini Nano in Chrome ${chromeVersion} on ${new Date().toISOString().slice(0, 10)} by npm run eval:nano ` +
        "(on-device only, no cloud). 'outputs' replays the first ladder run; 'runs' keeps every run, its raw replies, and the names rejectLabel threw away.",
      chrome: chromeVersion,
      coldStartMs,
      outputs,
      runs: runs.map((r) => ({
        name: r.name,
        repeat: r.repeat,
        acceptable: r.acceptable,
        confidentWrong: r.confidentWrong,
        total: r.total,
        modelAsked: r.modelAsked,
        modelAcceptable: r.modelAcceptable,
        requestMs: r.requestMs,
        rows: r.rows.map(({ id, step, label, confidence, ms, score: s, confidentWrong }) => ({ id, step, label, confidence, ms, score: s, confidentWrong })),
        raw: r.raw,
        rejected: r.rejected,
        errors: r.errors,
      })),
    },
    null,
    2,
  ) + "\n",
);
console.log(`Wrote ${out}`);
