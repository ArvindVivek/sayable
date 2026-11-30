// The rules-only path of "Try Sayable on this page": the extension's own scan and step-2 rules, run in
// the page. Nothing here can make a network request; tests/site.test.ts checks the built file for that.

import { findUnnamed, type ScanOptions } from "../content/scan";
import { nameByRules } from "../rules/ladder-rules";

export interface RuleName {
  el: Element;
  label: string;
}

export interface RulePlan {
  /** Controls the rules can name with medium or high confidence, in page order. */
  names: RuleName[];
  /** Unnamed controls the rules cannot name. They stay as they are. */
  left: number;
}

/** Finds every unnamed control under `root` and what the built-in rules would call it. Changes nothing. */
export function planRuleNames(root: ParentNode, scan: ScanOptions): RulePlan {
  const names: RuleName[] = [];
  let left = 0;
  for (const el of findUnnamed(root, scan)) {
    const result = nameByRules(el);
    if (result && result.confidence !== "low" && result.label) names.push({ el, label: result.label });
    else left++;
  }
  return { names, left };
}

/** True when the page asked for the full engine and is served over http(s), where a module script can load. */
export function wantsFullEngine(doc: Document, protocol: string): boolean {
  return doc.documentElement.getAttribute("data-sayable-engine") === "full" && /^https?:$/.test(protocol);
}
