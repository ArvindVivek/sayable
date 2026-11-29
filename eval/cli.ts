// Prints the offline eval table. Run with `npm run eval` (scripts/eval.mjs bundles this file).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadPage, runEval, type Answer, type Fixtures } from "./run";

const root = process.argv[2] ?? process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
const answers = (JSON.parse(read("test-site/answers.json")) as { controls: Answer[] }).controls;
const fixtures = JSON.parse(read("fixtures/model-outputs.json")) as Fixtures;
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
const allSteps = r.synthetic ? "With hand-written stand-ins for steps 3-5 (NOT a measured model result)" : "All steps (recorded model outputs)";
console.log(`${allSteps}: ${r.acceptable}/${r.total} acceptable or better, ${r.confidentWrong} confident-wrong (would have been injected)`);
console.log(`Named per step: ${Object.entries(r.byStep).map(([k, v]) => `${k} ${v}`).join(", ")}`);
console.log(`Scan misses: ${r.missed.length}, false positives: ${r.extraFound.length}`);
if (r.medianModelMs !== null) console.log(`Median model time: ${r.medianModelMs} ms`);
if (r.synthetic) {
  console.log("");
  console.log("WARNING: steps 3-5 replay hand-written stand-ins (fixtures/model-outputs.json has synthetic: true).");
  console.log("Step 2 (rules) ran for real. Record real model outputs before quoting steps 3-5 numbers.");
}
