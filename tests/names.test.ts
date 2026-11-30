// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { applyName } from "../src/content/inject";
import { elementFor, listNames } from "../src/content/names";

const ORIGIN = "https://shop.example";

beforeEach(() => {
  document.body.innerHTML = `
    <h2>Orders</h2>
    <button id="a" class="icon-search"></button>
    <button id="b" class="icon-close"></button>
    <button id="c" class="icon-more"></button>
    <button id="d">Checkout</button>`;
});

const el = (id: string) => document.getElementById(id)!;

describe("listNames", () => {
  it("lists every name Sayable put on the page, in page order, with where it came from", async () => {
    applyName(el("b"), "Close", "cloud");
    applyName(el("a"), "Search", "rule");
    applyName(el("c"), "My menu", "user");
    const names = await listNames(document, ORIGIN);
    expect(names.map(({ label, source }) => ({ label, source }))).toEqual([
      { label: "Search", source: "rule" },
      { label: "Close", source: "cloud" },
      { label: "My menu", source: "user" },
    ]);
    expect(new Set(names.map((n) => n.id)).size).toBe(3);
  });

  it("leaves out controls the site named itself", async () => {
    el("d").setAttribute("aria-label", "Checkout now");
    expect(await listNames(document, ORIGIN)).toEqual([]);
  });

  it("shows the name without the spoken \", suggested\" ending", async () => {
    applyName(el("a"), "Search", "device", { suggestedInName: true });
    expect(el("a").getAttribute("aria-label")).toBe("Search, suggested");
    expect((await listNames(document, ORIGIN))[0]!.label).toBe("Search");
  });

  it("gives look-alike controls different ids", async () => {
    document.body.innerHTML = `<button class="x"></button><button class="x"></button>`;
    const [first, second] = Array.from(document.querySelectorAll("button"));
    applyName(first!, "Close", "rule");
    applyName(second!, "Close", "rule");
    const [a, b] = await listNames(document, ORIGIN);
    expect(b!.id).toBe(`${a!.id}#2`);
  });

  it("finds names inside open shadow roots", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const inner = document.createElement("button");
    host.attachShadow({ mode: "open" }).append(inner);
    applyName(inner, "Share", "rule");
    expect((await listNames(document, ORIGIN)).map((n) => n.label)).toEqual(["Share"]);
  });
});

describe("elementFor", () => {
  it("finds the control behind a row, and nothing once its name is gone", async () => {
    applyName(el("a"), "Search", "rule");
    applyName(el("b"), "Close", "rule");
    const names = await listNames(document, ORIGIN);
    expect(await elementFor(document, ORIGIN, names[1]!.id)).toBe(el("b"));
    el("b").removeAttribute("data-bn");
    expect(await elementFor(document, ORIGIN, names[1]!.id)).toBeNull();
  });
});
