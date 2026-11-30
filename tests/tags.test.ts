import { describe, expect, it } from "vitest";
import { layoutTags, placeTags, tagText, type Box } from "../src/content/tags";

const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const page = { minX: 0, maxX: 1000, minY: 0 };

describe("placeTags", () => {
  it("puts a lone tag just above its control", () => {
    // 10 px above: a 6 px pointer plus a 4 px gap to the control.
    const [b] = placeTags([{ control: { x: 100, y: 100, w: 40, h: 40 }, w: 60, h: 20 }], 0, 1000, 0);
    expect(b).toEqual({ x: 100, y: 70, w: 60, h: 20 });
  });

  it("keeps tags inside the viewport", () => {
    const [b] = placeTags([{ control: { x: 960, y: 100, w: 40, h: 40 }, w: 120, h: 20 }], 2, 998, 0);
    expect(b!.x + b!.w).toBeLessThanOrEqual(998);
  });

  it("moves a tag below its control when there is no room above", () => {
    const [b] = placeTags([{ control: { x: 10, y: 5, w: 40, h: 40 }, w: 60, h: 20 }], 0, 1000, 0);
    expect(b!.y).toBe(55);
  });

  it("never overlaps tags of a tight toolbar", () => {
    const items = [0, 1, 2, 3, 4, 5].map((i) => ({ control: { x: 100 + i * 48, y: 200, w: 40, h: 40 }, w: 90, h: 20 }));
    const boxes = placeTags(items, 0, 1000, 0);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i]!, boxes[j]!)).toBe(false);
  });
});

describe("layoutTags", () => {
  it("aims the pointer at the middle of the control", () => {
    const [p] = layoutTags([{ control: { x: 100, y: 100, w: 40, h: 40 }, w: 60, h: 20 }], page);
    expect(p).toMatchObject({ side: "above", tier: 0, pointer: 20 });
  });

  it("keeps the pointer on the control when the tag is pushed back inside the window", () => {
    const [p] = layoutTags([{ control: { x: 960, y: 100, w: 40, h: 40 }, w: 120, h: 20 }], { minX: 2, maxX: 998, minY: 0 });
    expect(p!.x).toBe(878);
    expect(p!.x + p!.pointer).toBe(980);
  });

  it("puts a whole line below when one of its tags has no room above", () => {
    // The second control has another control right above it, so "above" would cover that control.
    const items = [100, 300].map((x) => ({ control: { x, y: 100, w: 40, h: 40 }, w: 60, h: 20 }));
    const placed = layoutTags(items, page, [{ x: 300, y: 60, w: 60, h: 30 }]);
    expect(placed.map((p) => p.side)).toEqual(["below", "below"]);
  });

  it("moves a tag out a tier, with a leader that crosses no other tag", () => {
    const items = [0, 1].map((i) => ({ control: { x: 100 + i * 48, y: 200, w: 40, h: 40 }, w: 90, h: 20 }));
    const [left, right] = layoutTags(items, page);
    expect(right).toMatchObject({ side: "above", tier: 0 });
    expect(left).toMatchObject({ side: "above", tier: 1 });
    // The leader runs straight down from the outer tag's pointer; the inner tag starts to its right.
    expect(left!.x + left!.pointer).toBeLessThan(right!.x);
  });

  it("never uses more than three tiers on a side while the line can be split", () => {
    const items = [0, 1, 2, 3, 4, 5].map((i) => ({ control: { x: 100 + i * 48, y: 200, w: 40, h: 40 }, w: 90, h: 20 }));
    const placed = layoutTags(items, page);
    expect(Math.max(...placed.map((p) => p.tier))).toBeLessThanOrEqual(2);
    expect(placed.slice(3).every((p) => p.side === "above")).toBe(true);
    expect(placed.slice(0, 3).every((p) => p.side === "below")).toBe(true);
  });

  it("puts a tight column of controls' tags at the right, never on the next row's control", () => {
    const items = [0, 1, 2].map((i) => ({ control: { x: 500, y: 100 + i * 44, w: 40, h: 40 }, w: 100, h: 22 }));
    const placed = layoutTags(items, page);
    expect(placed.map((p) => p.side)).toEqual(["right", "right", "right"]);
    placed.forEach((p, i) => items.forEach((it2, j) => expect(i !== j && overlap(p, it2.control)).toBe(false)));
  });

  it("uses the left when the right is off the page", () => {
    const items = [0, 1, 2].map((i) => ({ control: { x: 950, y: 100 + i * 44, w: 40, h: 40 }, w: 100, h: 22 }));
    expect(layoutTags(items, page).map((p) => p.side)).toEqual(["left", "left", "left"]);
  });

  it("stays off the page's words when the other side is free", () => {
    const items = [{ control: { x: 100, y: 100, w: 40, h: 40 }, w: 60, h: 20 }];
    const heading = { x: 60, y: 66, w: 200, h: 28 };
    expect(layoutTags(items, page, [], [heading])[0]!.side).toBe("below");
    // Words on both sides: the tag still goes above rather than nowhere.
    const more = { x: 60, y: 146, w: 200, h: 28 };
    expect(layoutTags(items, page, [], [heading, more])[0]!.side).toBe("above");
  });
});

describe("tagText", () => {
  it("shows the name exactly as it is spoken", () => {
    expect(tagText("  Sign   out ")).toBe("Sign out");
  });

  it("cuts a long name at 28 characters with an ellipsis", () => {
    const cut = tagText("Download the full statement for October 2026");
    expect(cut).toHaveLength(28);
    expect(cut.endsWith("…")).toBe(true);
  });
});
