import { describe, expect, it } from "vitest";
import { placeTags, type Box } from "../src/content/tags";

const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("placeTags", () => {
  it("puts a lone tag just above its control", () => {
    const [b] = placeTags([{ control: { x: 100, y: 100, w: 40, h: 40 }, w: 60, h: 20 }], 0, 1000, 0);
    expect(b).toEqual({ x: 100, y: 78, w: 60, h: 20 });
  });

  it("keeps tags inside the viewport", () => {
    const [b] = placeTags([{ control: { x: 960, y: 100, w: 40, h: 40 }, w: 120, h: 20 }], 2, 998, 0);
    expect(b!.x + b!.w).toBeLessThanOrEqual(998);
  });

  it("moves a tag below its control when there is no room above", () => {
    const [b] = placeTags([{ control: { x: 10, y: 5, w: 40, h: 40 }, w: 60, h: 20 }], 0, 1000, 0);
    expect(b!.y).toBe(47);
  });

  it("never overlaps tags of a tight toolbar", () => {
    const items = [0, 1, 2, 3, 4, 5].map((i) => ({ control: { x: 100 + i * 48, y: 200, w: 40, h: 40 }, w: 90, h: 20 }));
    const boxes = placeTags(items, 0, 1000, 0);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i]!, boxes[j]!)).toBe(false);
  });
});
