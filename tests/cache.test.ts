import { describe, expect, it } from "vitest";
import { CACHE_PREFIX, LabelCache, MAX_ENTRIES, memoryStore, signatureOf, TTL_MS } from "../src/shared/cache";

const parts = { origin: "https://shop.example", tag: "button", role: "button", attrs: { class: "next", type: "button" }, iconKey: "chevron-right", heading: "New arrivals" };

describe("element signature", () => {
  it("is a stable sha256 hex, independent of attribute order", async () => {
    const a = await signatureOf(parts);
    const b = await signatureOf({ ...parts, attrs: { type: "button", class: "next" } });
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
  });
  it("changes with the origin, so names never leak across sites", async () => {
    expect(await signatureOf(parts)).not.toBe(await signatureOf({ ...parts, origin: "https://other.example" }));
  });
});

describe("LabelCache", () => {
  it("returns what was stored, so a re-render gets its name with no model call", async () => {
    const cache = new LabelCache(memoryStore(), "p1");
    await cache.put("s1", { label: "Next", confidence: "high", source: "device" });
    expect((await cache.getMany(["s1", "s2"])).get("s1")).toMatchObject({ label: "Next", source: "device", promptVersion: "p1" });
  });

  it("skips entries older than 30 days", async () => {
    let now = 1_000_000;
    const cache = new LabelCache(memoryStore(), "p1", () => now);
    await cache.put("s1", { label: "Next", confidence: "high", source: "rule" });
    now += TTL_MS + 1;
    expect((await cache.getMany(["s1"])).size).toBe(0);
  });

  it("skips entries from an older prompt version", async () => {
    const store = memoryStore();
    await new LabelCache(store, "p1").put("s1", { label: "Next", confidence: "high", source: "device" });
    expect((await new LabelCache(store, "p2").getMany(["s1"])).size).toBe(0);
  });

  it("keeps user names and Wrong marks forever", async () => {
    let now = 0;
    const store = memoryStore();
    const cache = new LabelCache(store, "p1", () => now);
    await cache.setUserName("u1", "Pay bill");
    await cache.markWrong("w1");
    now += TTL_MS * 10;
    const got = await new LabelCache(store, "p9", () => now).getMany(["u1", "w1"]);
    expect(got.get("u1")).toMatchObject({ label: "Pay bill", source: "user" });
    expect(got.get("w1")?.wrong).toBe(true);
    expect(await cache.evict()).toBe(0);
  });

  it("evicts expired entries, then the oldest past 5,000, never pinned ones", async () => {
    let now = 0;
    const store = memoryStore();
    const cache = new LabelCache(store, "p1", () => now);
    await cache.put("old", { label: "Old", confidence: "high", source: "rule" });
    now = TTL_MS + 10;
    await cache.setUserName("mine", "Mine");
    for (let i = 0; i < MAX_ENTRIES + 3; i++) {
      now += 1;
      await cache.put(`s${i}`, { label: "X", confidence: "high", source: "rule" });
    }
    const removed = await cache.evict();
    expect(removed).toBe(1 + 4); // the expired one, plus 4 oldest so 4,999 live + 1 pinned = 5,000
    expect(store.data.has(`${CACHE_PREFIX}old`)).toBe(false);
    expect(store.data.has(`${CACHE_PREFIX}s0`)).toBe(false);
    expect(store.data.has(`${CACHE_PREFIX}s4`)).toBe(true);
    expect(store.data.has(`${CACHE_PREFIX}mine`)).toBe(true);
    expect(store.data.size).toBe(MAX_ENTRIES);
  });
});
