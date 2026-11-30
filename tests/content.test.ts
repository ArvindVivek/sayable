import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyName, removeAll, removeName } from "../src/content/inject";
import { findUnnamed, hasAuthorName, needsName } from "../src/content/scan";
import { buildContext, nearbyTexts, tagWithAttrs, toolbarPosition } from "../src/content/context";
import { Namer, type NamerDeps } from "../src/content/namer";
import { REASONS } from "../src/rules/privacy";
import { LabelCache, memoryStore } from "../src/shared/cache";
import type { LabelRequest, LabelResponse } from "../src/shared/contracts";

const NO_LAYOUT = { checkLayout: false };

function page(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

const $ = (sel: string) => document.querySelector(sel)!;

describe("never overwrite author names", () => {
  beforeEach(() => page(""));

  it("refuses to replace an author aria-label", () => {
    page(`<button aria-label="Close dialog"><svg></svg></button>`);
    expect(applyName($("button"), "Dismiss", "device")).toBe(false);
    expect($("button").getAttribute("aria-label")).toBe("Close dialog");
    expect($("button").hasAttribute("data-bn")).toBe(false);
  });

  it("does not treat named controls as targets", () => {
    page(`
      <button aria-label="Search"></button>
      <span id="l">Cart</span><button aria-labelledby="l"></button>
      <button title="Print"></button>
      <button>Save</button>
      <label>Email <input type="email"></label>
      <input type="submit">
      <button id="empty"><svg></svg></button>`);
    const found = findUnnamed(document.body, NO_LAYOUT);
    expect(found.map((e) => e.id)).toEqual(["empty"]);
  });

  it("treats a Material icon button ('more_vert') as unnamed, and keeps our name on it", () => {
    page(`<button id="m"><span class="material-icons">more_vert</span></button>`);
    expect(needsName($("#m"))).toBe(true);
    applyName($("#m"), "More options", "rule");
    expect(hasAuthorName($("#m"))).toBe(false);
  });

  it("notices a label the site adds to a field we named", () => {
    page(`<label for="e">Work email</label><input id="e" type="email"><input id="x" type="email">`);
    applyName($("#x"), "Email", "rule");
    expect(hasAuthorName($("#x"))).toBe(false);
    $("label").setAttribute("for", "x");
    expect(hasAuthorName($("#x"))).toBe(true);
  });

  it("keeps an author aria-description", () => {
    page(`<button aria-description="Opens a menu"></button>`);
    applyName($("button"), "More options", "rule");
    expect($("button").getAttribute("aria-description")).toBe("Opens a menu");
    removeName($("button"));
    expect($("button").getAttribute("aria-description")).toBe("Opens a menu");
    expect($("button").hasAttribute("aria-label")).toBe(false);
  });

  it("marks model names as suggested, and user names not", () => {
    page(`<button id="a"></button><button id="b"></button>`);
    applyName($("#a"), "Download statement", "device");
    expect($("#a").getAttribute("aria-description")).toBe("suggested");
    applyName($("#b"), "My name", "user");
    expect($("#b").hasAttribute("aria-description")).toBe(false);
  });

  it("can put 'suggested' in the name itself", () => {
    page(`<button></button>`);
    applyName($("button"), "Download statement", "cloud", { suggestedInName: true });
    expect($("button").getAttribute("aria-label")).toBe("Download statement, suggested");
  });

  it("removes every name it added when turned off, and nothing else", () => {
    page(`<button aria-label="Site"></button><button id="a"></button><a id="b" href="/x"></a>`);
    applyName($("#a"), "Print", "rule");
    applyName($("#b"), "Go home", "device");
    expect(removeAll(document)).toBe(2);
    expect(document.querySelectorAll("[data-bn]").length).toBe(0);
    expect($("button").getAttribute("aria-label")).toBe("Site");
    expect($("#a").hasAttribute("aria-label")).toBe(false);
  });

  it("our own name does not count as the site's name, but a site change does", () => {
    page(`<button><svg></svg></button>`);
    const b = $("button");
    applyName(b, "Print", "rule");
    expect(hasAuthorName(b)).toBe(false);
    expect(needsName(b)).toBe(false);
    b.setAttribute("aria-label", "Print this page");
    expect(hasAuthorName(b)).toBe(true);
  });

  it("leaves the site's aria-label in place when removing ours after the site changed it", () => {
    page(`<button></button>`);
    applyName($("button"), "Print", "rule");
    $("button").setAttribute("aria-label", "Print page");
    removeName($("button"));
    expect($("button").getAttribute("aria-label")).toBe("Print page");
  });
});

describe("eligibility", () => {
  it("skips aria-hidden, inert, and hidden controls", () => {
    page(`
      <div aria-hidden="true"><button id="a"></button></div>
      <div inert><button id="b"></button></div>
      <button id="c" hidden></button>
      <button id="d"></button>`);
    expect(findUnnamed(document.body, NO_LAYOUT).map((e) => e.id)).toEqual(["d"]);
  });

  it("finds controls inside open shadow roots", () => {
    page(`<div id="host"></div>`);
    const root = $("#host").attachShadow({ mode: "open" });
    root.innerHTML = `<button id="inner"><svg></svg></button>`;
    expect(findUnnamed(document.body, NO_LAYOUT).map((e) => e.id)).toEqual(["inner"]);
  });

  it("counts a clickable div only with a pointer cursor", () => {
    page(`<div id="a" onclick="x()" style="cursor:pointer"></div><div id="b" tabindex="0"></div>`);
    expect(findUnnamed(document.body, NO_LAYOUT).map((e) => e.id)).toEqual(["a"]);
  });
});

describe("context stays privacy-safe", () => {
  it("never includes input values, and strips query and hash from links", () => {
    page(`<form aria-label="Pay"><input id="i" type="text" name="acct" value="12345678"></form>
          <a id="a" href="https://bank.example/stmt?id=999&token=abc#top"></a>`);
    ($("#i") as HTMLInputElement).value = "secret";
    const ctx = JSON.stringify(buildContext($("#i"), "c1"));
    expect(ctx).not.toContain("12345678");
    expect(ctx).not.toContain("secret");
    expect(ctx).toContain("in 'Pay'");
    const tag = tagWithAttrs($("#a"));
    expect(tag).toContain("https://bank.example/stmt");
    expect(tag).not.toContain("token");
    expect(tag).not.toContain("999");
  });

  it("caps nearby text at 3 items of 60 characters", () => {
    page(`<div><span>${"a".repeat(100)}</span><button></button><span>after</span> own text <span>x</span></div>`);
    const t = nearbyTexts($("button"));
    expect(t.length).toBeLessThanOrEqual(3);
    expect(t[0]!.length).toBe(60);
  });

  it("describes toolbar position", () => {
    page(`<div role="toolbar"><button>Statements</button><button></button><button></button></div>`);
    expect(toolbarPosition(document.querySelectorAll("button")[1]!)).toBe("2nd of 3 buttons in toolbar after 'Statements'");
  });
});

describe("Namer", () => {
  function deps(over: Partial<NamerDeps> = {}): NamerDeps & { calls: LabelRequest[] } {
    const calls: LabelRequest[] = [];
    return {
      origin: "https://shop.example",
      host: "shop.example",
      isTop: false,
      verdict: { isPrivate: false, reason: "", cloudAllowed: true, minConfidence: "medium", batchSize: 8, promptVersion: "p1" },
      settings: { cloudAllowed: true, showTags: false, suggestedInName: false },
      cache: new LabelCache(memoryStore(), "p1"),
      scan: NO_LAYOUT,
      requestLabels: async (req) => {
        calls.push(req);
        return {
          labels: req.controls.map((c) => ({ id: c.id, label: "Add to wishlist", confidence: "high", source: "device" })),
        } satisfies LabelResponse;
      },
      report: () => {},
      notifyPrivate: async () => {},
      calls,
      ...over,
    };
  }

  it("names by rules first and only asks the model for the rest", async () => {
    page(`<button id="r"><i class="fa fa-print"></i></button><button id="m"><svg><path d="M1 2L3 4"/></svg></button>`);
    const d = deps();
    const n = new Namer(document, d);
    await n.pass(document);
    expect($("#r").getAttribute("aria-label")).toBe("Print");
    expect($("#r").getAttribute("data-bn")).toBe("rule");
    expect($("#m").getAttribute("aria-label")).toBe("Add to wishlist");
    expect(d.calls.length).toBe(1);
    expect(d.calls[0]!.controls.length).toBe(1);
    expect(n.counts).toMatchObject({ rule: 1, device: 1 });
  });

  it("reports the rule names and the controls still pending before the model answers", async () => {
    page(`<button id="r"><i class="fa fa-print"></i></button><button id="m"><svg><path d="M1 2L3 4"/></svg></button>`);
    const reports: Array<{ rule: number; device: number; unnamed: number; pending: number }> = [];
    let answer: (res: LabelResponse) => void = () => {};
    let asked: () => void = () => {};
    const wasAsked = new Promise<void>((resolve) => (asked = resolve));
    const d = deps({
      requestLabels: (req) => {
        asked();
        return new Promise<LabelResponse>((resolve) => {
          answer = resolve;
        }).then(() => ({ labels: req.controls.map((c) => ({ id: c.id, label: "Add to wishlist", confidence: "high", source: "device" })) }));
      },
      report: (counts, unnamed, pending) => reports.push({ rule: counts.rule, device: counts.device, unnamed, pending }),
    });
    const done = new Namer(document, d).pass(document);
    await wasAsked;
    // The model has not answered yet, but the popup already hears about the rule name and the one still in flight.
    expect(reports).toEqual([{ rule: 1, device: 0, unnamed: 0, pending: 1 }]);
    answer({ labels: [] });
    await done;
    expect(reports.at(-1)).toEqual({ rule: 1, device: 1, unnamed: 0, pending: 0 });
  });

  it("uses the cache on the second visit with no model call", async () => {
    const cache = new LabelCache(memoryStore(), "p1");
    const html = `<button id="m"><svg><path d="M1 2L3 4"/></svg></button>`;
    page(html);
    await new Namer(document, deps({ cache })).pass(document);
    page(html);
    const d2 = deps({ cache });
    const n2 = new Namer(document, d2);
    await n2.pass(document);
    expect(d2.calls.length).toBe(0);
    expect($("#m").getAttribute("aria-label")).toBe("Add to wishlist");
    expect(n2.counts.cache).toBe(1);
  });

  it("never injects low-confidence names and counts them as unnamed", async () => {
    page(`<button id="m"><svg><path d="M9 9"/></svg></button>`);
    const d = deps({
      requestLabels: async (req) => ({ labels: [{ id: req.controls[0]!.id, label: "Thing", confidence: "low", source: "device" }] }),
    });
    const n = new Namer(document, d);
    await n.pass(document);
    expect($("#m").hasAttribute("aria-label")).toBe(false);
    expect(n.unnamed).toBe(1);
  });

  it("does not apply a model name if the site named the control while we waited", async () => {
    page(`<button id="m"><svg><path d="M9 9"/></svg></button>`);
    const d = deps({
      requestLabels: async (req) => {
        $("#m").setAttribute("aria-label", "Site name");
        return { labels: [{ id: req.controls[0]!.id, label: "Ours", confidence: "high", source: "cloud" }] };
      },
    });
    await new Namer(document, d).pass(document);
    expect($("#m").getAttribute("aria-label")).toBe("Site name");
    expect($("#m").hasAttribute("data-bn")).toBe(false);
  });

  it("site wins: removes our name when the site adds its own later", async () => {
    page(`<button id="r"><i class="fa fa-print"></i></button>`);
    const n = new Namer(document, deps());
    await n.pass(document);
    const b = $("#r");
    b.setAttribute("title", "Print receipt");
    n.onMutations([{ type: "attributes", target: b, attributeName: "title" } as unknown as MutationRecord]);
    expect(b.hasAttribute("data-bn")).toBe(false);
    expect(b.hasAttribute("aria-label")).toBe(false);
    expect(n.counts.rule).toBe(0);
  });

  it("a user name always wins and survives the next visit", async () => {
    const cache = new LabelCache(memoryStore(), "p1");
    page(`<button id="r"><i class="fa fa-print"></i></button>`);
    const n = new Namer(document, deps({ cache }));
    await n.pass(document);
    expect(await n.rename($("#r"), "Print receipt")).toBe(true);
    expect($("#r").getAttribute("data-bn")).toBe("user");
    page(`<button id="r"><i class="fa fa-print"></i></button>`);
    await new Namer(document, deps({ cache })).pass(document);
    expect($("#r").getAttribute("aria-label")).toBe("Print receipt");
  });

  it("'Wrong' leaves the control unnamed from then on", async () => {
    const cache = new LabelCache(memoryStore(), "p1");
    page(`<button id="r"><i class="fa fa-print"></i></button>`);
    const n = new Namer(document, deps({ cache }));
    await n.pass(document);
    await n.markWrong($("#r"));
    expect($("#r").hasAttribute("aria-label")).toBe(false);
    page(`<button id="r"><i class="fa fa-print"></i></button>`);
    await new Namer(document, deps({ cache })).pass(document);
    expect($("#r").hasAttribute("aria-label")).toBe(false);
  });

  it("sends each model request the controls' signatures, and 'Wrong' votes only on a public page", async () => {
    const html = `<button id="m"><svg><path d="M1 2L3 4"/></svg></button>`;
    page(html);
    const votes: string[] = [];
    const d = deps({ voteWrong: (sig) => void votes.push(sig) });
    const n = new Namer(document, d);
    await n.pass(document);
    const sig = d.calls[0]!.controls[0]!.sig;
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    await n.markWrong($("#m"));
    expect(votes).toEqual([sig]);

    page(html);
    const privateVotes: string[] = [];
    const p = new Namer(
      document,
      deps({
        verdict: { isPrivate: true, reason: "bank", cloudAllowed: false, minConfidence: "medium", batchSize: 8, promptVersion: "p1" },
        voteWrong: (s) => void privateVotes.push(s),
      }),
    );
    await p.pass(document);
    await p.markWrong($("#m"));
    expect(privateVotes).toEqual([]);
  });

  it("a failed request leaves controls unnamed instead of throwing", async () => {
    page(`<button id="m"><svg><path d="M9 9"/></svg></button>`);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const n = new Namer(document, deps({ requestLabels: () => Promise.reject(new Error("offline")) }));
    await n.pass(document);
    expect(n.unnamed).toBe(1);
    warn.mockRestore();
  });

  it("names controls added later by the page", async () => {
    vi.useFakeTimers();
    page(`<div id="app"></div>`);
    const n = new Namer(document, deps());
    await n.start();
    const b = document.createElement("button");
    b.innerHTML = `<i class="fa fa-trash"></i>`;
    $("#app").append(b);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(400);
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 20));
    expect(b.getAttribute("aria-label")).toBe("Delete");
    n.stop();
    expect(b.hasAttribute("aria-label")).toBe(false);
  });

  describe("a private signal after load", () => {
    const icon = () => {
      const b = document.createElement("button");
      b.innerHTML = `<svg class="mystery"></svg>`;
      return b;
    };

    it("a password field injected later turns every later request private, after the service worker hears it", async () => {
      page(`<div id="app"></div>`);
      const order: string[] = [];
      const d = deps({
        notifyPrivate: async (reason) => {
          order.push(`notify:${reason}`);
        },
      });
      const base = d.requestLabels;
      d.requestLabels = (req) => {
        order.push(`request:${req.isPrivate}:${req.cloudAllowed}`);
        return base(req);
      };
      const n = new Namer(document, d);
      await n.start();
      const form = document.createElement("form");
      form.innerHTML = `<input type="password">`;
      $("#app").append(form);
      n.onMutations([{ type: "childList", target: $("#app"), addedNodes: [form] as unknown as NodeList } as unknown as MutationRecord]);
      expect(n.isPrivate).toBe(true);
      $("#app").append(icon());
      await n.pass(document);
      expect(order).toEqual([`notify:${REASONS.password}`, "request:true:false"]);
    });

    it("a field changed to type=password is caught from the attribute change", () => {
      page(`<input id="pw" type="text">`);
      const n = new Namer(document, deps());
      $("#pw").setAttribute("type", "password");
      n.onMutations([{ type: "attributes", target: $("#pw"), attributeName: "type", addedNodes: [] } as unknown as MutationRecord]);
      expect(n.isPrivate).toBe(true);
    });

    it("a card field filled into an open shadow root later is caught before the next request", async () => {
      page(`<div id="app"><x-pay></x-pay></div>`);
      const shadow = $("x-pay").attachShadow({ mode: "open" });
      const d = deps();
      const n = new Namer(document, d);
      await n.start();
      // The observer cannot see this change: it happens inside a shadow root.
      shadow.innerHTML = `<input autocomplete="cc-exp-month">`;
      $("#app").append(icon());
      await n.pass(document);
      expect(d.calls.length).toBeGreaterThan(0);
      expect(d.calls.every((c) => c.isPrivate && !c.cloudAllowed)).toBe(true);
    });

    it("notifies the service worker only once", () => {
      page(`<div id="app"></div>`);
      let count = 0;
      const n = new Namer(document, deps({ notifyPrivate: async () => void count++ }));
      for (let i = 0; i < 3; i++) {
        const f = document.createElement("input");
        f.type = "password";
        $("#app").append(f);
        n.onMutations([{ type: "childList", target: $("#app"), addedNodes: [f] as unknown as NodeList } as unknown as MutationRecord]);
      }
      expect(count).toBe(1);
    });
  });
});
