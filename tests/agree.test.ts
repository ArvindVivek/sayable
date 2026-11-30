// The on-device cross-check (src/shared/agree.ts): unit cases, then a replay of the recorded Gemini Nano runs.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPage, runEval, type Answer, type Fixtures, type RecordedOutput } from "../eval/run";
import { buildContext } from "../src/content/context";
import { agreement, crossCheck, words } from "../src/shared/agree";
import type { Confidence, ControlContext, LabelResult } from "../src/shared/contracts";

const ctx = (over: Partial<ControlContext> = {}): ControlContext => ({
  id: "c1",
  tag: '<button class="tool">',
  iconKey: "",
  heading: "",
  nearbyText: [],
  position: "",
  formContext: "",
  ...over,
});

describe("agreement", () => {
  it("keeps the confidence when text and image lead with the same action", () => {
    expect(agreement("Download statement", "Download statement", ctx(), "", "high").confidence).toBe("high");
    expect(agreement("Close dialog", "Dismiss", ctx(), "", "high").confidence).toBe("high");
    expect(agreement("Add to wishlist", "Save item", ctx(), "", "medium").confidence).toBe("medium");
  });

  it("drops plural s but leaves words like previous and status alone", () => {
    expect(words("Previous photos status this")).toEqual(["previous", "photo", "status", "this"]);
  });

  it("caps at low when they disagree or only one answer exists", () => {
    expect(agreement("Add to wishlist", "Download", ctx(), "", "high").confidence).toBe("low");
    expect(agreement("Next photo", "Previous photo", ctx(), "", "high").confidence).toBe("low");
    expect(agreement("Download statement", undefined, ctx(), "", "high").confidence).toBe("low");
    expect(agreement("", "Download", ctx(), "", "high").confidence).toBe("low");
  });

  it("caps at low when the control's own markup names a different action", () => {
    const heart = ctx({ tag: '<button class="wishlist-btn">', heading: "Trail Runner 2 Jacket" });
    expect(agreement("Download Jacket", "Download jacket", heart, "", "high").confidence).toBe("low");
    expect(agreement("Add to wishlist", "Save", heart, "", "high").confidence).toBe("high");
  });

  it("caps at low when a page noun is the name's only object, even when both answers agree", () => {
    // Live run 2026-11-29 (fixtures/ladder-live-nano-before-noun-cap.json): both answers said "Previous jacket" for a photo
    // arrow; one level down left it at medium, which met the floor and was applied instead of going to the cloud.
    const prev = ctx({ tag: '<button class="carousel-prev">', heading: "Trail Runner 2 Jacket" });
    const v = agreement("Previous jacket", "Previous jacket", prev, "Fern and Field Outfitters", "high");
    expect(v.confidence).toBe("low");
    expect(v.why[0]).toContain('page noun "jacket"');
    expect(agreement("Next Jacket", "Next jacket", prev, "", "high").confidence).toBe("low");
    const bag = ctx({ tag: '<button class="add-bag">', iconKey: "img:bag.svg", heading: "Trail Runner 2 Jacket" });
    expect(agreement("Add jacket", "Add jacket", bag, "", "high").confidence).toBe("low");
    expect(agreement("Add to jacket", "Add jacket", bag, "", "high").confidence).toBe("low");
  });

  it("keeps a page noun as the object of an action on the content itself one level down, not low", () => {
    // A bank toolbar under a "Statements" heading: the download button really does act on the statement.
    const toolbar = ctx({ tag: '<button class="tb-1">', heading: "Statements" });
    expect(agreement("Download statement", "Download statement", toolbar, "", "high").confidence).toBe("medium");
    expect(agreement("Print statement", "Print statement", toolbar, "", "high").confidence).toBe("medium");
    // "Save" is both a wishlist and a file action, so it is not treated as acting on the screen.
    expect(agreement("Save statement", "Save statement", toolbar, "", "high").confidence).toBe("medium");
  });

  it("lowers a page noun beside an object of its own one level, and one more when the other answer does not back it", () => {
    const bag = ctx({ tag: '<button class="add-bag">', iconKey: "img:bag.svg", heading: "Trail Runner 2 Jacket" });
    expect(agreement("Add jacket to bag", "Add jacket to bag", bag, "", "high").confidence).toBe("medium");
    expect(agreement("Add jacket to bag", "Add to bag", bag, "", "high").confidence).toBe("low");
    expect(agreement("Add Jacket", "Add Trail Runner", bag, "", "high").confidence).toBe("low");
    // The control's own markup says "bag", so "bag" is not a page noun.
    expect(agreement("Add to bag", "Add Trail Runner", bag, "", "high").confidence).toBe("high");
    // Text right next to the control ties the noun to it.
    const prev = ctx({ tag: '<button class="carousel-prev">', heading: "Trail Runner 2 Jacket", nearbyText: ["Photo 1 of 4"] });
    expect(agreement("Previous photo", "Previous jacket", prev, "", "high").confidence).toBe("high");
  });

  it("crossCheck applies the image answer and never applies a text-only one", () => {
    const controls = [ctx({ id: "c1" }), ctx({ id: "c2" })];
    const image: LabelResult[] = [{ id: "c1", label: "Print", confidence: "high", source: "device" }];
    const text: LabelResult[] = [
      { id: "c1", label: "Print page", confidence: "high", source: "device" },
      { id: "c2", label: "Share", confidence: "high", source: "device" },
    ];
    expect(crossCheck(image, text, controls, "")).toEqual([
      { id: "c1", label: "Print", confidence: "high", source: "device" },
      { id: "c2", label: "Share", confidence: "low", source: "device" },
    ]);
  });
});

// ---------------------------------------------------------------- replay of the recorded runs

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const answers = (JSON.parse(read("test-site/answers.json")) as { controls: Answer[] }).controls;
const pages = {
  "bank.html": loadPage(read("test-site/bank.html")),
  "shop.html": loadPage(read("test-site/shop.html")),
  "form.html": loadPage(read("test-site/form.html"), read("test-site/spa.js")),
};
type Row = { id: string; step: number | null; label: string; confidence: Confidence | ""; ms: number };
const nano = JSON.parse(read("fixtures/model-outputs-nano-chrome158.json")) as Fixtures & {
  runs: Array<{ name: string; acceptable: number; confidentWrong: number; rows: Row[] }>;
};
const ladders = nano.runs.filter((r) => r.name.startsWith("ladder"));
const textOnly = nano.runs.find((r) => r.name.includes("text only"))!;

/** Replays one ladder run's image answers against the recorded text-only answers. */
function replay(run: (typeof ladders)[number]) {
  const model = run.rows.filter((r) => r.step === 3 || r.step === 4);
  const controls = model.map((r) => {
    const page = answers.find((a) => a.id === r.id)!.page as keyof typeof pages;
    return { ctx: buildContext(pages[page].document.getElementById(r.id)!, r.id), title: pages[page].document.title };
  });
  const outputs: Record<string, RecordedOutput> = {};
  for (const [i, r] of model.entries()) {
    const image: LabelResult = { id: r.id, label: r.label, confidence: (r.confidence || "low") as Confidence, source: "device" };
    const t = textOnly.rows.find((x) => x.id === r.id);
    const text: LabelResult[] = t?.label ? [{ id: r.id, label: t.label, confidence: (t.confidence || "low") as Confidence, source: "device" }] : [];
    const [checked] = crossCheck([image], text, [controls[i]!.ctx], controls[i]!.title);
    outputs[r.id] = { label: checked!.label, confidence: checked!.confidence, source: "device", step: 4, ms: r.ms };
  }
  return runEval(pages, answers, { synthetic: false, note: "replay", outputs });
}

describe("cross-check replayed on the recorded Nano runs", () => {
  it("has the three ladder runs and the text-only run to pair them with", () => {
    expect(ladders).toHaveLength(3);
    expect(ladders.map((r) => [r.acceptable, r.confidentWrong])).toEqual([
      [29, 1],
      [28, 2],
      [28, 2],
    ]);
  });

  it("brings confident-wrong to 0 in every run and keeps the score at 24/30 or better", () => {
    const after = ladders.map((run) => {
      const r = replay(run);
      return [r.acceptable, r.confidentWrong];
    });
    expect(after).toEqual([
      [29, 0],
      [28, 0],
      [28, 0],
    ]);
  });
});
