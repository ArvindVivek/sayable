// The words of the status line beside the "Try Sayable on this page" switch. Plain sentences, no codes.

import type { TryItStatus } from "../tryit/tryit";

export const STARTING = "Starting.";
export const ENGINE_FAILED = "The full engine did not load, so only built-in rules are used here.";
export const EXTENSION_ACTIVE = "The Sayable extension is already naming this page.";
export const PRIVATE_PAGE = "Private page. Nothing from this page leaves this computer.";

const controls = (n: number): string => (n === 1 ? "1 control" : `${n} controls`);

/** "2 still have no name.", or "" when every control has one. */
export function leftover(unnamed: number): string {
  if (unnamed <= 0) return "";
  return unnamed === 1 ? "1 still has no name." : `${unnamed} still have no name.`;
}

/** The rules-only path: everything happened in the page, so the sentence can promise that nothing left it. */
export function rulesStatus(named: number, unnamed = 0): string {
  return [`On. ${controls(named)} named by Sayable's built-in rules, in this page. Nothing was sent anywhere.`, leftover(unnamed)].filter(Boolean).join(" ");
}

/** The full engine: its own counts, and its reason when the page stays on this computer. */
export function engineStatus(detail: Pick<TryItStatus, "state" | "counts" | "unnamed" | "privateReason">): string {
  if (detail.state === "loading") return STARTING;
  if (detail.state === "error") return ENGINE_FAILED;
  if (detail.state === "off") return "";
  const named = Object.values(detail.counts).reduce((sum, n) => sum + n, 0);
  const reason = detail.privateReason.trim();
  const parts = [`On. ${controls(named)} named.`, leftover(detail.unnamed)];
  if (reason) parts.push(PRIVATE_PAGE, /[.!?]$/.test(reason) ? reason : `${reason}.`);
  return parts.filter(Boolean).join(" ");
}
