// Prompt building and label parsing for steps 3-5. Pure functions, shared by the offscreen document and tests.

import type { Confidence, LabelKind, LabelRequest, LabelResult, LabelSource } from "./contracts";

export const SYSTEM_PROMPT = [
  "You name unlabeled controls on web pages for screen-reader and voice-control users.",
  "For each control, give a short name of 1 to 4 words that a person would say out loud to click it.",
  "Buttons start with a verb (Download statement, Open menu). Links name where they go (Messages, Order history).",
  "Fields name what to type (Email, Phone).",
  "Use only the context given. Do not invent account names, people, or amounts.",
  "If you cannot tell, return an empty label with confidence low.",
  'Reply with JSON only: {"labels":[{"id":"c1","label":"...","confidence":"high|medium|low","kind":"action|link|field|toggle|unknown"}]}.',
].join(" ");

/** The cloud gets the same rules plus a nudge to use the image, because it is only asked about hard cases. */
export const CLOUD_PROMPT_PREFIX =
  "These controls were too hard for a small on-device model. Look closely at each image and the nearby text before answering. ";

/** Builds the user prompt. Holds only the trimmed context: no input values, body text, cookies, or full URL. */
export function buildPrompt(req: LabelRequest, forCloud = false): string {
  const lines = [
    forCloud ? CLOUD_PROMPT_PREFIX : "",
    `Site: ${req.host}`,
    `Page title: ${req.pageTitle.slice(0, 80)}`,
    "Controls:",
  ];
  for (const c of req.controls) {
    const parts = [
      `${c.id}: ${c.tag}`,
      c.iconKey && `icon=${c.iconKey}`,
      c.heading && `heading="${c.heading}"`,
      c.nearbyText.length > 0 && `nearby=${JSON.stringify(c.nearbyText)}`,
      c.position && `position="${c.position}"`,
      c.formContext && `form="${c.formContext}"`,
      c.pngBase64 && "image=attached",
    ].filter(Boolean);
    lines.push(parts.join(" | "));
  }
  return lines.filter(Boolean).join("\n");
}

/** Names that say nothing: rejected after the model answers. */
const STOP_LIST = new Set(["button", "icon", "link", "click here", "image", "click", "here", "unknown", "n/a", "none", "control", "graphic"]);
const CONFIDENCES: Confidence[] = ["high", "medium", "low"];
const KINDS: LabelKind[] = ["action", "link", "field", "toggle", "unknown"];

/** Strips trailing punctuation and quotes, and collapses spaces. */
export function cleanLabel(label: string): string {
  return label
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/[\s.,;:!?…]+$/, "")
    .trim();
}

/** Accepts plain JSON or JSON wrapped in a ``` fence. Returns null when it cannot parse. */
function parseJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1]! : text).trim();
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

/**
 * Parses a model answer against LABEL_SCHEMA and applies the post-checks:
 * trailing punctuation stripped, stop-list names and names over 40 characters rejected,
 * ids that were not in the request rejected. Rejected names come back empty at low confidence.
 */
export function parseLabels(text: string, req: Pick<LabelRequest, "controls">, source: LabelSource): LabelResult[] {
  const asked = new Set(req.controls.map((c) => c.id));
  const data = parseJson(text) as { labels?: unknown } | null;
  if (!data || !Array.isArray(data.labels)) return [];
  const out: LabelResult[] = [];
  const seen = new Set<string>();
  for (const raw of data.labels as Array<Record<string, unknown>>) {
    if (!raw || typeof raw !== "object") continue;
    const id = typeof raw.id === "string" ? raw.id : "";
    if (!asked.has(id) || seen.has(id)) continue;
    seen.add(id);
    let label = typeof raw.label === "string" ? cleanLabel(raw.label) : "";
    let confidence: Confidence = CONFIDENCES.includes(raw.confidence as Confidence) ? (raw.confidence as Confidence) : "low";
    if (!label || label.length > 40 || STOP_LIST.has(label.toLowerCase())) {
      label = "";
      confidence = "low";
    }
    const kind = KINDS.includes(raw.kind as LabelKind) ? (raw.kind as LabelKind) : undefined;
    out.push({ id, label, confidence, source, ...(kind ? { kind } : {}) });
  }
  return out;
}

const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

/**
 * True when a result is good enough to inject, given the Remote Config floor `min_inject_confidence`.
 * A `low` name is never injected, even if the floor is set to "low".
 */
export function meetsFloor(result: Pick<LabelResult, "label" | "confidence">, floor: Confidence): boolean {
  return !!result.label && RANK[result.confidence] >= Math.max(RANK[floor], RANK.medium);
}
