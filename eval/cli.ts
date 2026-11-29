// Prints the offline eval table. Run with `npm run eval` (scripts/eval.mjs bundles this file).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadPage, runEval, type Answer, type Fixtures } from "./run";

const root = process.argv[2] ?? process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
const answers = (JSON.parse(read("test-site/answers.json")) as { controls: Answer[] }).controls;
/**
 * Gemini Nano outputs recorded live by `npm run eval:nano` with the shipped cross-check (src/shared/agree.ts);
 * they replace the stand-ins when present and are the headline Nano result.
 */
const NANO_FIXTURE = "fixtures/model-outputs-nano-chrome158-crosscheck.json";
/** The earlier recording, made before the cross-check existed. Printed only as the "before" line. */
const NANO_BEFORE_FIXTURE = "fixtures/model-outputs-nano-chrome158.json";
const recorded = existsSync(join(root, NANO_FIXTURE));
const fixtures = JSON.parse(read(recorded ? NANO_FIXTURE : "fixtures/model-outputs.json")) as Fixtures & { chrome?: string };
const pages = {
  "bank.html": loadPage(read("test-site/bank.html")),
  "shop.html": loadPage(read("test-site/shop.html")),
  "form.html": loadPage(read("test-site/form.html"), read("test-site/spa.js")),
};
const r = runEval(pages, answers, fixtures);

const pad = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "~" : s.padEnd(n));
console.log(pad("id", 5) + pad("step", 6) + pad("score", 7) + pad("name", 30) + "expected");
for (const x of r.rows) {
  console.log(pad(x.id, 5) + pad(x.step === null ? "-" : String(x.step), 6) + pad(String(x.score), 7) + pad(x.label || "(none)", 30) + x.expected);
}
console.log("");
console.log(`Rules only (step 2, measured): ${r.rulesAcceptable}/${r.total} acceptable or better, ${r.rulesConfidentWrong} confident-wrong`);
const allSteps = r.synthetic
  ? "With hand-written stand-ins for steps 3-5 (NOT a measured model result)"
  : `With Gemini Nano for steps 3-4 and the cross-check (recorded live in Chrome ${fixtures.chrome ?? "?"}, ${NANO_FIXTURE}; no cloud step)`;
console.log(`${allSteps}: ${r.acceptable}/${r.total} acceptable or better, ${r.confidentWrong} confident-wrong (would have been injected)`);
if (recorded && existsSync(join(root, NANO_BEFORE_FIXTURE))) {
  const before = runEval(pages, answers, JSON.parse(read(NANO_BEFORE_FIXTURE)) as Fixtures);
  console.log(
    `Before the cross-check (an earlier live Nano run, ${NANO_BEFORE_FIXTURE}): ` +
      `${before.acceptable}/${before.total} acceptable or better, ${before.confidentWrong} confident-wrong`,
  );
}
console.log(`Named per step: ${Object.entries(r.byStep).map(([k, v]) => `${k} ${v}`).join(", ")}`);
console.log(`Scan misses: ${r.missed.length}, false positives: ${r.extraFound.length}`);
if (r.medianModelMs !== null) console.log(`Median model time: ${r.medianModelMs} ms`);

/** Cloud (step 5) outputs recorded by `npm run eval:cloud` on the public Firebase Hosting copy, with no Nano. */
const CLOUD_FIXTURE = "fixtures/model-outputs-cloud.json";
if (existsSync(join(root, CLOUD_FIXTURE))) {
  const cloud = JSON.parse(read(CLOUD_FIXTURE)) as Fixtures & { host: string; chrome: string; privateRun: { googleApiRequests: number } };
  const c = runEval(pages, answers, cloud);
  console.log("");
  console.log(
    `Rules, then the cloud (step 5, recorded on ${cloud.host} in Chromium ${cloud.chrome}, no Nano): ` +
      `${c.acceptable}/${c.total} acceptable or better, ${c.confidentWrong} confident-wrong; median cloud time ${c.medianModelMs ?? "?"} ms`,
  );
  console.log(`Same pages on localhost (private): ${cloud.privateRun.googleApiRequests} requests to Google's servers`);
}
if (r.synthetic) {
  console.log("");
  console.log("WARNING: steps 3-5 replay hand-written stand-ins (fixtures/model-outputs.json has synthetic: true).");
  console.log("Step 2 (rules) ran for real. Record real model outputs before quoting steps 3-5 numbers.");
}
