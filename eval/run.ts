// Offline eval over the demo pages in test-site/. Step 2 (rules) runs for real on each page's DOM.
// Steps 3-5 replay recorded model outputs from fixtures/, so the eval needs no network, no model,
// and no keys. Scoring follows the design doc: 2 right, 1 acceptable, 0 wrong; a 0 at medium or
// high confidence is "confident-wrong", which would have been injected.

import { JSDOM } from "jsdom";
import { findUnnamed } from "../src/content/scan";
import { nameByRules } from "../src/rules/ladder-rules";
import { meetsFloor } from "../src/shared/labels";
import type { Confidence, LabelSource } from "../src/shared/contracts";

export interface Answer {
  page: string;
  id: string;
  expected: string;
  acceptable: string[];
  step: number;
  spa?: boolean;
}

export interface RecordedOutput {
  label: string;
  confidence: Confidence;
  source: Extract<LabelSource, "device" | "cloud">;
  /** Ladder step that produced it: 3 on-device text, 4 on-device image, 5 cloud. */
  step: 3 | 4 | 5;
  ms: number;
}

export interface Fixtures {
  /** True while these are hand-written stand-ins, not outputs recorded from a real model run. */
  synthetic: boolean;
  note: string;
  outputs: Record<string, RecordedOutput>;
}

export interface EvalRow {
  id: string;
  page: string;
  expected: string;
  label: string;
  confidence: Confidence | "";
  step: number | null;
  source: LabelSource | "none";
  score: 0 | 1 | 2;
  confidentWrong: boolean;
  ms: number;
}

export interface EvalReport {
  rows: EvalRow[];
  /** Controls the scan found that the oracle does not list (false positives), and the reverse. */
  extraFound: string[];
  missed: string[];
  /** All steps. When `synthetic` is true, steps 3-5 are hand-written stand-ins, so this is not a measured result. */
  acceptable: number;
  total: number;
  confidentWrong: number;
  /** Step 2 (rules) only: the part of the eval that runs for real, with no model. */
  rulesAcceptable: number;
  rulesConfidentWrong: number;
  byStep: Record<string, number>;
  medianModelMs: number | null;
  synthetic: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function score(a: Pick<Answer, "expected" | "acceptable">, label: string): 0 | 1 | 2 {
  if (!label) return 0;
  if (norm(label) === norm(a.expected)) return 2;
  return a.acceptable.some((x) => norm(x) === norm(label)) ? 1 : 0;
}

/** Loads a page, runs its SPA script with timers fired at once, and returns the window. */
export function loadPage(html: string, spaScript?: string): Window {
  const dom = new JSDOM(html, { runScripts: "outside-only", url: "https://demo.example/" });
  const win = dom.window as unknown as Window & { eval(src: string): unknown };
  if (spaScript) {
    win.setTimeout = ((fn: () => void) => {
      fn();
      return 0;
    }) as unknown as typeof win.setTimeout;
    // Safe: the only script ever passed is the repo's own test-site/spa.js, run inside jsdom.
    win.eval(spaScript);
  }
  return win;
}

export function runEval(pages: Record<string, Window>, answers: Answer[], fixtures: Fixtures, floor: Confidence = "medium"): EvalReport {
  const rows: EvalRow[] = [];
  const extraFound: string[] = [];
  const missed: string[] = [];

  for (const [page, win] of Object.entries(pages)) {
    const found = findUnnamed(win.document, { checkLayout: false });
    const listed = new Set(answers.filter((a) => a.page === page).map((a) => a.id));
    for (const el of found) if (!listed.has(el.id)) extraFound.push(`${page}#${el.id || el.tagName.toLowerCase()}`);
    for (const id of listed) if (!found.some((el) => el.id === id)) missed.push(`${page}#${id}`);
  }

  for (const a of answers) {
    const el = pages[a.page]?.document.getElementById(a.id);
    if (!el) continue;
    const rule = nameByRules(el);
    let row: EvalRow;
    if (rule && meetsFloor(rule, floor)) {
      row = { id: a.id, page: a.page, expected: a.expected, label: rule.label, confidence: rule.confidence, step: 2, source: "rule", score: 0, confidentWrong: false, ms: 0 };
    } else {
      const out = fixtures.outputs[a.id];
      row = out
        ? { id: a.id, page: a.page, expected: a.expected, label: out.label, confidence: out.confidence, step: out.step, source: out.source, score: 0, confidentWrong: false, ms: out.ms }
        : { id: a.id, page: a.page, expected: a.expected, label: "", confidence: "", step: null, source: "none", score: 0, confidentWrong: false, ms: 0 };
      // Low-confidence names are never injected, so they count as "no name", not as wrong.
      if (out && !meetsFloor(out, floor)) row.label = "";
    }
    row.score = score(a, row.label);
    row.confidentWrong = row.score === 0 && row.label !== "";
    rows.push(row);
  }

  const byStep: Record<string, number> = {};
  for (const r of rows) if (r.score > 0) byStep[`step ${r.step}`] = (byStep[`step ${r.step}`] ?? 0) + 1;
  const ms = rows.filter((r) => r.step !== null && r.step >= 3).map((r) => r.ms).sort((x, y) => x - y);
  return {
    rows,
    extraFound,
    missed,
    acceptable: rows.filter((r) => r.score > 0).length,
    total: rows.length,
    confidentWrong: rows.filter((r) => r.confidentWrong).length,
    rulesAcceptable: rows.filter((r) => r.step === 2 && r.score > 0).length,
    rulesConfidentWrong: rows.filter((r) => r.step === 2 && r.confidentWrong).length,
    byStep,
    medianModelMs: ms.length ? ms[Math.floor(ms.length / 2)]! : null,
    synthetic: fixtures.synthetic,
  };
}
