// The page script of the landing page and the three demo sites (built to test-site/assets/site.js).
// It runs the "Try Sayable on this page" switch, so a visitor sees Sayable work before installing it:
//
//   - the switch (input#sayable-try) and its status line (#sayable-status, role="status");
//   - names: the full engine when the page asks for it (<html data-sayable-engine="full"> loads tryit.js),
//     or else the extension's own built-in rules, run right here with no network request;
//   - the on-screen tags (src/content/tags.ts), the same ones the extension draws;
//   - on the landing page, the "What a screen reader says" list (#sayable-says) for the controls in
//     #sayable-demo, kept in step with the controls' own attributes.
//
// This file is wiring only. The parts worth testing live beside it as pure functions.

import { applyName, BN_ATTR, removeAll, removeName } from "../content/inject";
import { clearTags, drawTags } from "../content/tags";
import { onTryItToggle } from "../popup/hooks";
import type { TryItStatus } from "../tryit/tryit";
import { planRuleNames, wantsFullEngine } from "./rules-path";
import { ENGINE_FAILED, engineStatus, EXTENSION_ACTIVE, rulesStatus, STARTING } from "./status";
import { renderTranscript, transcriptControls } from "./transcript";

/**
 * The hero's names land this far apart: the page's one scripted moment (design v3). 140 ms is long enough
 * to see each tag arrive and its transcript line start typing before the next one, and short enough that
 * all six are done in about a second.
 */
const HERO_STAGGER_MS = 140;
/** How long to wait for the full engine's script before using the built-in rules instead. */
const ENGINE_WAIT_MS = 4000;
/** The engine reports counts in bursts; the status line waits this long so it is read out once. */
const STATUS_SETTLE_MS = 250;
/** A name the engine was still fetching can land just after it stops. For this long it is cleaned up. */
const STOP_SETTLE_MS = 2500;

type Mode = "off" | "starting" | "rules" | "engine";

function start(win: Window & typeof globalThis, doc: Document): void {
  const input = doc.getElementById("sayable-try") as HTMLInputElement | null;
  const status = doc.getElementById("sayable-status");
  if (!input || !status) return;

  const demo = doc.getElementById("sayable-demo");
  const says = doc.getElementById("sayable-says");
  const offText = (status.textContent ?? "").trim();

  let mode: Mode = "off";
  /** Goes up on every flip, so work started by an earlier flip can tell it is stale. */
  let run = 0;
  let mine: Element[] = [];
  let timers: number[] = [];
  let sayTimer = 0;
  let engineLoad: Promise<boolean> | null = null;
  let blockedByExtension = false;
  let stoppedAt = -Infinity;

  const say = (text: string, wait = 0) => {
    win.clearTimeout(sayTimer);
    const write = () => {
      if (status.textContent === text) return;
      status.textContent = text;
      // A longer sentence can wrap and push the page down; the tags are placed in page coordinates.
      if (mode !== "off") drawTags(doc);
    };
    if (wait > 0) sayTimer = win.setTimeout(write, wait);
    else write();
  };

  // ---------------------------------------------------------------- the hero transcript

  if (demo && says) {
    const sync = () => renderTranscript(says, transcriptControls(demo));
    sync();
    new win.MutationObserver(sync).observe(demo, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-label", "aria-description", "role", "href"],
    });
  }

  // ---------------------------------------------------------------- names

  /** Loads the full engine once. False when it is missing, broken, or too slow. */
  const loadEngine = (): Promise<boolean> => {
    if (win.SayableTryIt) return Promise.resolve(true);
    engineLoad ??= new Promise<boolean>((resolve) => {
      const script = doc.createElement("script");
      script.type = "module";
      script.src = "tryit.js";
      const timer = win.setTimeout(() => resolve(!!win.SayableTryIt), ENGINE_WAIT_MS);
      const done = () => {
        win.clearTimeout(timer);
        resolve(!!win.SayableTryIt);
      };
      script.addEventListener("load", done);
      script.addEventListener("error", done);
      doc.head.append(script);
    });
    return engineLoad;
  };

  /** Names what the built-in rules can name. `lead` is said first when this is the fallback. */
  const nameWithRules = (lead = "") => {
    mode = "rules";
    const plan = planRuleNames(doc, { checkLayout: true });
    const apply = (el: Element, label: string) => {
      if (applyName(el, label, "rule")) mine.push(el);
    };
    const finish = () => say([lead, rulesStatus(mine.length, plan.left)].filter(Boolean).join(" "));
    const calm = win.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let step = 0;
    for (const { el, label } of plan.names) {
      // Only the hero is staged: each tag lands on its own and its transcript line changes with it.
      if (calm || !demo?.contains(el)) apply(el, label);
      else timers.push(win.setTimeout(() => apply(el, label), step++ * HERO_STAGGER_MS));
    }
    // Timers with the same delay run in the order they were set, so this follows the last name.
    if (step > 0) timers.push(win.setTimeout(finish, (step - 1) * HERO_STAGGER_MS));
    else finish();
  };

  const turnOn = async () => {
    const thisRun = ++run;
    mode = "starting";
    let engine = false;
    if (wantsFullEngine(doc, win.location.protocol)) {
      say(STARTING);
      const loaded = await loadEngine();
      if (thisRun !== run) return;
      if (!loaded) {
        drawTags(doc);
        nameWithRules(ENGINE_FAILED);
        return;
      }
      mode = "engine";
      engine = await onTryItToggle(true);
      if (thisRun !== run) return;
    }
    // Start the tag layer first: it redraws by itself each time a name is added or removed.
    drawTags(doc);
    if (!engine) nameWithRules();
  };

  const turnOff = () => {
    run++;
    timers.forEach((t) => win.clearTimeout(t));
    timers = [];
    if (mode === "engine" || mode === "starting") stoppedAt = Date.now();
    mode = "off";
    void onTryItToggle(false);
    mine.forEach(removeName);
    mine = [];
    clearTags();
    say(offText);
  };

  win.addEventListener("sayable-tryit", (event) => {
    if (mode !== "engine") return;
    const detail = (event as CustomEvent<TryItStatus>).detail;
    if (detail.state === "off") return;
    if (detail.state === "error") {
      // The engine's script loaded but it could not start. The rules still work, so use them and say so.
      nameWithRules(ENGINE_FAILED);
      return;
    }
    say(engineStatus(detail), detail.state === "on" ? STATUS_SETTLE_MS : 0);
  });

  input.addEventListener("change", () => {
    if (input.checked) void turnOn();
    else turnOff();
  });

  // ---------------------------------------------------------------- the real extension

  /** While the switch is off, a Sayable name on the page can only come from the installed extension. */
  const checkExtension = () => {
    if (mode !== "off") return;
    const named = doc.querySelector(`[${BN_ATTR}]`) !== null;
    if (named && Date.now() - stoppedAt < STOP_SETTLE_MS) {
      removeAll(doc);
      return;
    }
    if (named && !blockedByExtension) {
      blockedByExtension = true;
      input.disabled = true;
      say(EXTENSION_ACTIVE);
    } else if (!named && blockedByExtension) {
      blockedByExtension = false;
      input.disabled = false;
      say(offText);
    }
  };
  new win.MutationObserver(checkExtension).observe(doc.documentElement, { subtree: true, attributes: true, attributeFilter: [BN_ATTR] });
  checkExtension();

  // A reload or the back button can bring the page back with the switch already on.
  if (input.checked && !input.disabled) void turnOn();
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => start(window, document), { once: true });
  else start(window, document);
}
