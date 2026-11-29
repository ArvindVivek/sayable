import { describe, expect, it } from "vitest";
import { LABEL_SCHEMA, type LabelRequest } from "../src/shared/contracts";
import { buildPrompt, cleanLabel, meetsFloor, parseLabels } from "../src/shared/labels";

const req: LabelRequest = {
  host: "shop.example",
  pageTitle: "Spring sale",
  isPrivate: false,
  cloudAllowed: true,
  controls: [
    { id: "c1", tag: '<button class="carousel-next">', iconKey: "", heading: "New arrivals", nearbyText: ["Linen shirt"], position: "2nd of 2 buttons", formContext: "" },
    { id: "c2", tag: "<a href=/wishlist>", iconKey: "heart", heading: "", nearbyText: [], position: "", formContext: "" },
  ],
};

describe("LABEL_SCHEMA", () => {
  it("matches the spec: enums for confidence and kind, 40-char labels, 8 items", () => {
    expect(LABEL_SCHEMA.properties.labels.maxItems).toBe(8);
    const item = LABEL_SCHEMA.properties.labels.items;
    expect(item.required).toEqual(["id", "label", "confidence"]);
    expect(item.properties.label.maxLength).toBe(40);
    expect(item.properties.confidence.enum).toEqual(["high", "medium", "low"]);
    expect(item.properties.kind.enum).toEqual(["action", "link", "field", "toggle", "unknown"]);
  });
});

describe("parseLabels post-checks", () => {
  it("parses a clean answer", () => {
    const text = '{"labels":[{"id":"c1","label":"Next slide","confidence":"high","kind":"action"}]}';
    expect(parseLabels(text, req, "device")).toEqual([{ id: "c1", label: "Next slide", confidence: "high", kind: "action", source: "device" }]);
  });

  it("accepts JSON inside a code fence", () => {
    const text = '```json\n{"labels":[{"id":"c2","label":"Wishlist","confidence":"medium"}]}\n```';
    expect(parseLabels(text, req, "cloud")[0]).toMatchObject({ id: "c2", label: "Wishlist" });
  });

  it("strips trailing punctuation and quotes", () => {
    expect(cleanLabel('"Next slide."')).toBe("Next slide");
    expect(cleanLabel("Open menu!  ")).toBe("Open menu");
  });

  it("rejects stop-list names and names over 40 characters", () => {
    const text = JSON.stringify({
      labels: [
        { id: "c1", label: "Button", confidence: "high" },
        { id: "c2", label: "x".repeat(41), confidence: "high" },
      ],
    });
    expect(parseLabels(text, req, "device")).toEqual([
      { id: "c1", label: "", confidence: "low", source: "device" },
      { id: "c2", label: "", confidence: "low", source: "device" },
    ]);
  });

  it("rejects ids that were not in the request, and duplicates", () => {
    const text = '{"labels":[{"id":"c9","label":"Pay now","confidence":"high"},{"id":"c1","label":"Next","confidence":"high"},{"id":"c1","label":"Other","confidence":"high"}]}';
    expect(parseLabels(text, req, "device").map((l) => l.label)).toEqual(["Next"]);
  });

  it("treats an unknown confidence as low and drops an unknown kind", () => {
    const text = '{"labels":[{"id":"c1","label":"Next","confidence":"0.9","kind":"widget"}]}';
    expect(parseLabels(text, req, "device")).toEqual([{ id: "c1", label: "Next", confidence: "low", source: "device" }]);
  });

  it("returns nothing for broken JSON", () => {
    expect(parseLabels("Sure! Here are the labels", req, "device")).toEqual([]);
    expect(parseLabels('{"labels": "none"}', req, "device")).toEqual([]);
  });
});

describe("prompt and floor", () => {
  it("the prompt holds the trimmed context and the hostname only", () => {
    const p = buildPrompt(req);
    expect(p).toContain("Site: shop.example");
    expect(p).toContain('c1: <button class="carousel-next"> | heading="New arrivals"');
    expect(p).toContain("icon=heart");
    expect(buildPrompt(req, true)).toContain("too hard for a small on-device model");
  });

  it("never injects low names, even if the floor is set to low", () => {
    expect(meetsFloor({ label: "Next", confidence: "low" }, "low")).toBe(false);
    expect(meetsFloor({ label: "Next", confidence: "medium" }, "medium")).toBe(true);
    expect(meetsFloor({ label: "Next", confidence: "medium" }, "high")).toBe(false);
    expect(meetsFloor({ label: "", confidence: "high" }, "medium")).toBe(false);
  });
});
