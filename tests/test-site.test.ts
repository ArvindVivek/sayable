// The demo pages and their oracle stay in sync, and the rules never inject a confident wrong name.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPage, runEval, score, type Answer, type Fixtures } from "../eval/run";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const answers = (JSON.parse(read("test-site/answers.json")) as { controls: Answer[] }).controls;
const pages = {
  "bank.html": loadPage(read("test-site/bank.html")),
  "shop.html": loadPage(read("test-site/shop.html")),
  "form.html": loadPage(read("test-site/form.html"), read("test-site/spa.js")),
};
const none: Fixtures = { synthetic: true, note: "", outputs: {} };

describe("test site", () => {
  it("has 30 controls in the oracle", () => {
    expect(answers.length).toBe(30);
  });

  it("the scan finds exactly the oracle's controls: no misses, no false positives", () => {
    const r = runEval(pages, answers, none);
    expect(r.missed).toEqual([]);
    expect(r.extraFound).toEqual([]);
  });

  it("rules alone never produce a confident-wrong name", () => {
    const r = runEval(pages, answers, none);
    const wrong = r.rows.filter((x) => x.confidentWrong).map((x) => `${x.id}: "${x.label}" (expected "${x.expected}")`);
    expect(wrong).toEqual([]);
  });

  it("rules name every control the oracle marks as step 2", () => {
    const r = runEval(pages, answers, none);
    const step2 = new Set(answers.filter((a) => a.step === 2).map((a) => a.id));
    const unnamed = r.rows.filter((x) => step2.has(x.id) && x.score === 0).map((x) => x.id);
    expect(unnamed).toEqual([]);
  });

  it("the recorded fixtures cover every model-step control and pass the bar", () => {
    const fixtures = JSON.parse(read("fixtures/model-outputs.json")) as Fixtures;
    const r = runEval(pages, answers, fixtures);
    expect(r.acceptable).toBeGreaterThanOrEqual(24);
    expect(r.confidentWrong).toBe(0);
    // The rules-only score is reported on its own; the stand-ins never count toward it.
    expect(r.rulesAcceptable).toBe(r.rows.filter((x) => x.source === "rule" && x.score > 0).length);
    expect(r.rulesAcceptable).toBeLessThan(r.acceptable);
    expect(r.rulesConfidentWrong).toBe(0);
  });

  it("the recorded Gemini Nano run is real, on-device, and scores as measured (one confident-wrong)", () => {
    const nano = JSON.parse(read("fixtures/model-outputs-nano-chrome158.json")) as Fixtures & { runs: Array<{ acceptable: number; confidentWrong: number }> };
    expect(nano.synthetic).toBe(false);
    for (const out of Object.values(nano.outputs)) {
      expect(out.source).toBe("device");
      expect([3, 4]).toContain(out.step);
    }
    const r = runEval(pages, answers, nano);
    // Must match the first ladder run the fixture replays: 25 rules + 4 Nano, and s2 named "Download Jacket".
    expect(r.acceptable).toBe(nano.runs[0]!.acceptable);
    expect(r.confidentWrong).toBe(nano.runs[0]!.confidentWrong);
    expect(r.rows.filter((x) => x.confidentWrong).map((x) => x.id)).toEqual(["s2"]);
  });

  it("the live Nano run with the cross-check, the headline of npm run eval, has 0 confident-wrong", () => {
    const live = JSON.parse(read("fixtures/model-outputs-nano-chrome158-crosscheck.json")) as Fixtures;
    expect(live.synthetic).toBe(false);
    const r = runEval(pages, answers, live);
    // Recorded as 27/30 with "Add bag" counted wrong; the key now accepts that wording for "Add to bag".
    expect([r.acceptable, r.confidentWrong]).toEqual([28, 0]);
  });

  it("the recorded cloud run is real, answered in the cloud, and the private copy made no cloud calls", () => {
    const cloud = JSON.parse(read("fixtures/model-outputs-cloud.json")) as Fixtures & {
      inferenceSources: string[];
      privateRun: { googleApiRequests: number; cloudLogEntries: number };
      publicRun: { acceptable: number; confidentWrong: number };
      offscreenWatchedFrom: string;
    };
    expect(cloud.synthetic).toBe(false);
    expect(cloud.inferenceSources).toEqual(["in_cloud"]);
    for (const out of Object.values(cloud.outputs)) {
      expect(out.source).toBe("cloud");
      expect(out.step).toBe(5);
    }
    // The network watch was live before the localhost pages ran, so the zero below is a real zero.
    expect(cloud.offscreenWatchedFrom).toBe("local");
    expect(cloud.privateRun.googleApiRequests).toBe(0);
    expect(cloud.privateRun.cloudLogEntries).toBe(0);
    const r = runEval(pages, answers, cloud);
    expect(r.acceptable).toBe(cloud.publicRun.acceptable);
    expect(r.confidentWrong).toBe(cloud.publicRun.confidentWrong);
    // b1 sits on the bank page, which has a password field, so it stays private even on a public host.
    expect(Object.keys(cloud.outputs)).not.toContain("b1");
  });

  it("scores right, acceptable, and wrong", () => {
    const a = { expected: "Download statement", acceptable: ["Download"] };
    expect(score(a, "download statement")).toBe(2);
    expect(score(a, "Download")).toBe(1);
    expect(score(a, "Print")).toBe(0);
    expect(score(a, "")).toBe(0);
  });
});
