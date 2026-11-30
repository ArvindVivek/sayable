import { describe, expect, it, vi } from "vitest";
import type { FirebaseApp } from "firebase/app";

// Capture every Firestore write the shared store makes, without a network.
const writes: { kind: string; path: string; data: Record<string, unknown> }[] = [];
vi.mock("firebase/firestore/lite", () => {
  const doc = (_db: unknown, ...segs: string[]) => ({ path: segs.join("/") });
  return {
    doc,
    getDoc: vi.fn(),
    getFirestore: () => ({}),
    increment: (n: number) => ({ increment: n }),
    serverTimestamp: () => ({ ts: true }),
    setDoc: (ref: { path: string }, data: Record<string, unknown>) => {
      writes.push({ kind: "set", path: ref.path, data });
      return Promise.resolve();
    },
    writeBatch: () => ({
      update: (ref: { path: string }, data: Record<string, unknown>) => writes.push({ kind: "update", path: ref.path, data }),
      set: (ref: { path: string }, data: Record<string, unknown>) => writes.push({ kind: "batch-set", path: ref.path, data }),
      commit: () => Promise.resolve(),
    }),
  };
});

const { firestoreStore } = await import("../src/offscreen/shared-store");
const { LabelCache, memoryStore } = await import("../src/shared/cache");

describe("shared store writes (contract D)", () => {
  it("a new name doc has exactly name, step, right, wrong, createdAt: no host, no uid", async () => {
    writes.length = 0;
    const store = firestoreStore({} as FirebaseApp, () => Promise.resolve("u1"));
    await store.create("abc", "Close dialog", "cloud");
    expect(writes).toHaveLength(1);
    expect(Object.keys(writes[0]!.data).sort()).toEqual(["createdAt", "name", "right", "step", "wrong"]);
    expect(JSON.stringify(writes)).not.toContain("shop.example");
  });

  it("a vote writes only the counter and the vote doc", async () => {
    writes.length = 0;
    const store = firestoreStore({} as FirebaseApp, () => Promise.resolve("u1"));
    await store.vote("abc", "right");
    expect(writes.map((w) => [w.kind, Object.keys(w.data).sort()])).toEqual([
      ["update", ["right"]],
      ["batch-set", ["createdAt", "field", "uid"]],
    ]);
  });

  it("the host of a typed name stays in local storage only", async () => {
    writes.length = 0;
    const cache = new LabelCache(memoryStore(), "p1");
    await cache.setUserName("sig1", "Pay bill", "shop.example");
    expect((await cache.getMany(["sig1"])).get("sig1")).toMatchObject({ label: "Pay bill", host: "shop.example" });
    expect(writes).toHaveLength(0);
  });
});
