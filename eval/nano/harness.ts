// Live Gemini Nano eval, page side. Bundled into a script that runs on a demo page in real Chrome, so it
// uses the production code path, not a copy: findUnnamed and nameByRules (steps 1-2), buildContext (the
// same trimmed context the content script sends), cropControl (the offscreen document's crop), and
// labelBatch from ai.ts with no Firebase config, which goes to nameOnDevice: the #10635 availability gate,
// then the raw Prompt API with SYSTEM_PROMPT and LABEL_SCHEMA, then parseLabels and rejectLabel.
// Nothing here can reach the cloud: there is no Firebase config and every request is marked private.

import "./chrome-stub";
import { findUnnamed } from "../../src/content/scan";
import { buildContext } from "../../src/content/context";
import { nameByRules } from "../../src/rules/ladder-rules";
import { cropControl } from "../../src/offscreen/offscreen";
import { deviceStatus, labelBatch } from "../../src/offscreen/ai";
import { meetsFloor } from "../../src/shared/labels";
import type { Confidence, ControlContext, LabelRequest } from "../../src/shared/contracts";

export interface NanoRunOptions {
  /** Answer-key ids on this page, in order. */
  ids: string[];
  /** true: rules first and Nano only for what they cannot name (the real ladder). false: Nano for every control. */
  ladder: boolean;
  /** Viewport PNG (a data URL) standing in for captureVisibleTab; omit for text only (step 3). */
  screenshot?: string;
  /** Controls per prompt; the extension uses Remote Config batch_size (8). */
  batchSize: number;
  floor: Confidence;
}

export interface NanoRow {
  id: string;
  /** 2 rules, 3 Nano text, 4 Nano text plus image, null nothing. */
  step: 2 | 3 | 4 | null;
  label: string;
  confidence: Confidence | "";
  /** Wall time of the whole request that named it (session create plus prompt), in ms. */
  ms: number;
  batch: number;
}

export interface NanoRunResult {
  rows: NanoRow[];
  /** Raw model replies, before parseLabels, one per request. */
  raw: string[];
  /** Names rejectLabel threw away, from parseLabels' console.info lines. */
  rejected: string[];
  /** Requests that failed, such as "model timed out". */
  errors: string[];
  scanned: number;
}

const raw: string[] = [];
const rejected: string[] = [];
const errors: string[] = [];

// Record the raw replies and the rejections without changing either.
const create = LanguageModel.create.bind(LanguageModel);
LanguageModel.create = async (opts) => {
  const session = await create(opts);
  const prompt = session.prompt.bind(session);
  session.prompt = async (...args) => {
    const text = await prompt(...args);
    raw.push(text);
    return text;
  };
  return session;
};
const info = console.info.bind(console);
console.info = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].includes("rejected a model name")) rejected.push(args[0]);
  info(...args);
};

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("screenshot did not decode"));
    img.src = dataUrl;
  });
}

/** Same in-view test as the content script: only controls on screen get a crop. */
function viewRect(el: Element): ControlContext["rect"] {
  const r = el.getBoundingClientRect();
  const inView = r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  return inView ? { x: r.left, y: r.top, width: r.width, height: r.height } : undefined;
}

async function run(opts: NanoRunOptions): Promise<NanoRunResult> {
  raw.length = 0;
  rejected.length = 0;
  errors.length = 0;
  const img = opts.screenshot ? await loadImage(opts.screenshot) : undefined;
  const rows: NanoRow[] = [];
  const forModel: Element[] = [];
  for (const id of opts.ids) {
    const el = document.getElementById(id);
    if (!el) {
      rows.push({ id, step: null, label: "", confidence: "", ms: 0, batch: -1 });
      continue;
    }
    const rule = opts.ladder ? nameByRules(el) : null;
    if (rule && meetsFloor(rule, opts.floor)) rows.push({ id, step: 2, label: rule.label, confidence: rule.confidence, ms: 0, batch: -1 });
    else forModel.push(el);
  }
  for (let b = 0; b * opts.batchSize < forModel.length; b++) {
    const els = forModel.slice(b * opts.batchSize, (b + 1) * opts.batchSize);
    const controls = els.map((el, i) => {
      const ctx = buildContext(el, `c${i + 1}`);
      const rect = img ? viewRect(el) : undefined;
      if (img && rect) ctx.pngBase64 = cropControl(img, rect, devicePixelRatio);
      return ctx;
    });
    const req: LabelRequest = {
      host: location.hostname,
      pageTitle: document.title,
      isPrivate: true,
      cloudAllowed: false,
      dpr: devicePixelRatio,
      controls,
    };
    const t0 = performance.now();
    // Like the offscreen document's handleLabel: a failed request (for example the 20 s timeout) names nothing.
    const res = await labelBatch(req).catch((err: unknown) => {
      errors.push(err instanceof Error ? err.message : String(err));
      return { labels: [] } as Awaited<ReturnType<typeof labelBatch>>;
    });
    const ms = Math.round(performance.now() - t0);
    if (res.skipped) throw new Error(`Nano skipped the request: ${res.skipped}`);
    els.forEach((el, i) => {
      const out = res.labels.find((l) => l.id === `c${i + 1}`);
      const named = out && meetsFloor(out, opts.floor);
      rows.push({
        id: el.id,
        step: named ? (controls[i]!.pngBase64 ? 4 : 3) : null,
        label: named ? out.label : "",
        confidence: out?.confidence ?? "",
        ms,
        batch: b,
      });
    });
  }
  const order = new Map(opts.ids.map((id, i) => [id, i]));
  rows.sort((x, y) => order.get(x.id)! - order.get(y.id)!);
  return { rows, raw: [...raw], rejected: [...rejected], errors: [...errors], scanned: findUnnamed(document, { checkLayout: true }).length };
}

/** One tiny prompt, timed, so the cold model load is measured on its own and not inside a scored request. */
async function warmup(): Promise<number> {
  const t0 = performance.now();
  const s = await LanguageModel.create();
  try {
    await s.prompt("Reply with the word ready.");
  } finally {
    s.destroy();
  }
  return Math.round(performance.now() - t0);
}

(globalThis as unknown as { sayableNano: unknown }).sayableNano = { run, status: deviceStatus, warmup };
