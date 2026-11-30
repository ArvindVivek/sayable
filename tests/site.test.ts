// The page script behind "Try Sayable on this page" (src/site): the transcript, the rules-only path on the
// real landing page markup, the status sentences, and the promise that the built script sends nothing.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { applyName, removeName } from "../src/content/inject";
import { findUnnamed } from "../src/content/scan";
import { planRuleNames, wantsFullEngine } from "../src/site/rules-path";
import { ENGINE_FAILED, engineStatus, PRIVATE_PAGE, rulesStatus, STARTING } from "../src/site/status";
import { renderTranscript, roleWord, transcriptControls, transcriptLine } from "../src/site/transcript";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const page = (file: string) => new JSDOM(read(`test-site/${file}`), { url: `https://sayable-hybrid.web.app/${file}` }).window.document;
const body = (html: string) => new JSDOM(`<!doctype html><body>${html}</body>`).window.document;
const NO_LAYOUT = { checkLayout: false };
const counts = { rule: 0, device: 0, cloud: 0, cache: 0, user: 0, shared: 0 };

describe("transcript line", () => {
  it("says only the role for a control with no name", () => {
    const doc = body(`<button id="b"><i class="fa fa-print"></i></button><a id="a" href="/cart"><i class="fa fa-cart"></i></a>`);
    expect(transcriptLine(doc.getElementById("b")!)).toBe("button");
    expect(transcriptLine(doc.getElementById("a")!)).toBe("link");
  });

  it("says name, role, description once a name is there", () => {
    const doc = body(`<button id="b" aria-label="Search" aria-description="suggested"></button><a id="a" href="/" aria-label="Home"></a>`);
    expect(transcriptLine(doc.getElementById("b")!)).toBe("Search, button, suggested");
    expect(transcriptLine(doc.getElementById("a")!)).toBe("Home, link");
  });

  it("takes the role word from an explicit role first", () => {
    const doc = body(`<div id="d" role="button"></div><span id="s" role="link"></span><a id="a" href="/" role="button"></a><a id="n"></a>`);
    expect(roleWord(doc.getElementById("d")!)).toBe("button");
    expect(roleWord(doc.getElementById("s")!)).toBe("link");
    expect(roleWord(doc.getElementById("a")!)).toBe("button");
    expect(roleWord(doc.getElementById("n")!)).toBe("button");
  });

  it("renders one list item per control and marks the named ones", () => {
    const doc = body(`<div id="g"><button></button><button aria-label="Print" aria-description="suggested"></button></div><ol id="l"><li>stale</li><li>stale</li><li>extra</li></ol>`);
    const list = doc.getElementById("l")!;
    renderTranscript(list, transcriptControls(doc.getElementById("g")!));
    expect(Array.from(list.children).map((li) => li.textContent)).toEqual(["button", "Print, button, suggested"]);
    expect(Array.from(list.children).map((li) => li.hasAttribute("data-named"))).toEqual([false, true]);
    // Only a line that gained a name is typed in, and its whole text is there from the first moment.
    expect(Array.from(list.children).map((li) => li.firstElementChild!.className)).toEqual(["says-line", "says-line is-typed"]);
    expect(list.children[1]!.firstElementChild!.getAttribute("style")).toBe("--n: 24");
  });

  it("leaves a line alone when nothing changed, so it is not typed twice", () => {
    const doc = body(`<div id="g"><button aria-label="Print" aria-description="suggested"></button></div><ol id="l"></ol>`);
    const list = doc.getElementById("l")!;
    const controls = transcriptControls(doc.getElementById("g")!);
    renderTranscript(list, controls);
    const first = list.children[0]!.firstElementChild;
    renderTranscript(list, controls);
    expect(list.children[0]!.firstElementChild).toBe(first);
  });
});

describe("the landing page hero (test-site/index.html)", () => {
  const lines = (doc: Document) => Array.from(doc.querySelectorAll("#sayable-says li")).map((li) => li.textContent);

  it("has six real buttons with no names, and nothing else on the page is unnamed", () => {
    const doc = page("index.html");
    const hero = transcriptControls(doc.getElementById("sayable-demo")!);
    expect(hero.length).toBe(6);
    expect(hero.every((el) => el.tagName === "BUTTON" && el.getAttribute("type") === "button")).toBe(true);
    expect(findUnnamed(doc, NO_LAYOUT)).toEqual(hero);
    expect(hero.map(transcriptLine)).toEqual(Array(6).fill("button"));
    // The lines in the markup match what the script will write, so the page does not change when it loads.
    expect(lines(doc)).toEqual(Array(6).fill("button"));
  });

  it("the rules path names all six, and removeName brings back six bare 'button' lines", () => {
    const doc = page("index.html");
    const hero = transcriptControls(doc.getElementById("sayable-demo")!);
    const list = doc.getElementById("sayable-says")!;
    const plan = planRuleNames(doc, NO_LAYOUT);
    expect(plan.left).toBe(0);
    expect(plan.names.map((n) => n.el)).toEqual(hero);
    expect(plan.names.map((n) => n.label)).toEqual(["Search", "Print", "Download", "Settings", "Delete", "Share"]);

    for (const { el, label } of plan.names) expect(applyName(el, label, "rule")).toBe(true);
    renderTranscript(list, hero);
    expect(lines(doc)).toEqual([
      "Search, button, suggested",
      "Print, button, suggested",
      "Download, button, suggested",
      "Settings, button, suggested",
      "Delete, button, suggested",
      "Share, button, suggested",
    ]);
    expect(rulesStatus(plan.names.length, plan.left)).toBe("On. 6 controls named by Sayable's built-in rules, in this page. Nothing was sent anywhere.");
    // Named controls are no longer found, so a second flip cannot name anything twice.
    expect(planRuleNames(doc, NO_LAYOUT).names).toEqual([]);

    hero.forEach(removeName);
    renderTranscript(list, hero);
    expect(lines(doc)).toEqual(Array(6).fill("button"));
    expect(hero.some((el) => el.hasAttribute("aria-label") || el.hasAttribute("aria-description") || el.hasAttribute("data-bn"))).toBe(false);
  });

  it("puts three install steps and the built-in AI note right under the download button", () => {
    const doc = page("index.html");
    const cta = doc.querySelector(".hero-cta")!;
    expect(cta.querySelector('a[href="sayable.zip"][download]')!.textContent!.trim()).toBe("Download Sayable for Chrome");
    const steps = Array.from(cta.querySelectorAll("ol.install-steps > li")).map((li) => li.textContent!.trim().replace(/\s+/g, " "));
    expect(steps).toEqual(["Unzip the file.", "Open chrome://extensions and turn on Developer mode.", 'Click "Load unpacked" and pick the unzipped folder.']);
    expect(cta.querySelector(".install-note")!.textContent).toBe(
      "Chrome's built-in AI needs Chrome 138 or newer on a desktop computer with enough memory. Without it, Sayable still uses its rules and the cloud on public pages.",
    );
    // One download link and one set of install steps on the page, not two that could disagree.
    expect(doc.querySelectorAll('a[href="sayable.zip"]').length).toBe(1);
    expect(doc.querySelectorAll("ol.install-steps").length).toBe(1);
  });

  it("is rules-only, and asks no other site for anything", () => {
    const doc = page("index.html");
    expect(wantsFullEngine(doc, "https:")).toBe(false);
    const urls = Array.from(doc.querySelectorAll("link[href], script[src], img[src], source[src], iframe[src]")).map((el) => el.getAttribute("href") ?? el.getAttribute("src") ?? "");
    expect(urls.length).toBeGreaterThan(5);
    expect(urls.filter((u) => /^(https?:)?\/\//.test(u))).toEqual([]);
  });
});

describe("the demo pages' switch", () => {
  it.each(["bank.html", "shop.html", "form.html"])("%s has a named switch, a status line, and asks for the full engine", (file) => {
    const doc = page(file);
    const input = doc.getElementById("sayable-try") as HTMLInputElement;
    expect(input.getAttribute("role")).toBe("switch");
    expect(input.labels?.[0]?.textContent?.trim()).toBe("Try Sayable on this page");
    expect(findUnnamed(doc, NO_LAYOUT)).not.toContain(input);
    expect(doc.getElementById("sayable-status")!.getAttribute("role")).toBe("status");
    expect(doc.querySelector(".demo-banner")!.getAttribute("aria-label")).toBe("Demo notice");
    expect(wantsFullEngine(doc, "https:")).toBe(true);
    // Opened straight from disk a module script cannot load, so the page uses the built-in rules.
    expect(wantsFullEngine(doc, "file:")).toBe(false);
  });
});

describe("status line", () => {
  it("rules path", () => {
    expect(rulesStatus(1)).toBe("On. 1 control named by Sayable's built-in rules, in this page. Nothing was sent anywhere.");
    expect(rulesStatus(25, 5)).toBe("On. 25 controls named by Sayable's built-in rules, in this page. Nothing was sent anywhere. 5 still have no name.");
  });

  it("full engine", () => {
    expect(engineStatus({ state: "loading", counts, unnamed: 0, privateReason: "" })).toBe(STARTING);
    expect(engineStatus({ state: "error", counts, unnamed: 0, privateReason: "" })).toBe(ENGINE_FAILED);
    expect(engineStatus({ state: "on", counts: { ...counts, rule: 7, device: 2 }, unnamed: 2, privateReason: "" })).toBe("On. 9 controls named. 2 still have no name.");
    expect(engineStatus({ state: "on", counts: { ...counts, rule: 9 }, unnamed: 1, privateReason: "" })).toBe("On. 9 controls named. 1 still has no name.");
    expect(engineStatus({ state: "on", counts: { ...counts, rule: 11 }, unnamed: 0, privateReason: "This page has a password field" })).toBe(
      `On. 11 controls named. ${PRIVATE_PAGE} This page has a password field.`,
    );
  });
});

describe("the built page script (test-site/assets/site.js)", () => {
  it("exists and cannot send anything anywhere", () => {
    const file = join(root, "test-site/assets/site.js");
    expect(existsSync(file)).toBe(true);
    const js = readFileSync(file, "utf8");
    expect(js.length).toBeGreaterThan(1000);
    for (const banned of ["fetch(", "XMLHttpRequest", "googleapis", "firebase", "sourceMappingURL", "sendBeacon", "WebSocket", "EventSource"]) {
      expect(js.includes(banned), `site.js contains "${banned}"`).toBe(false);
    }
  });
});
