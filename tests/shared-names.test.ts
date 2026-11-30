// The shared name cache: validation, doc ids, and where it may run, with the Firebase SDK mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  initializeApp: vi.fn((_cfg: unknown, name: string) => ({ name })),
  initializeAppCheck: vi.fn(),
  fetchAndActivate: vi.fn(async () => true),
  generate: vi.fn(),
  getGenerativeModel: vi.fn(),
  rc: {} as Record<string, unknown>,
}));

vi.mock("firebase/app", () => ({ initializeApp: sdk.initializeApp }));
vi.mock("firebase/app-check", () => ({ initializeAppCheck: sdk.initializeAppCheck, CustomProvider: class {} }));
vi.mock("firebase/remote-config", () => ({
  getRemoteConfig: () => ({ settings: {}, defaultConfig: {} }),
  fetchAndActivate: sdk.fetchAndActivate,
  getValue: (_rc: unknown, key: string) => {
    const defaults: Record<string, unknown> = {
      cloud_enabled: true, cloud_model: "gemini-3.5-flash-lite", max_ladder_step: 5, batch_size: 8,
      min_inject_confidence: "medium", extra_private_hosts: "[]", shared_cache_enabled: true, prompt_version: "p1",
    };
    const v = key in sdk.rc ? sdk.rc[key] : defaults[key];
    return { asString: () => String(v), asBoolean: () => v === true, asNumber: () => Number(v) };
  },
}));
vi.mock("firebase/ai", async (importOriginal) => {
  const real = await importOriginal<typeof import("firebase/ai")>();
  return {
    InferenceMode: real.InferenceMode,
    InferenceSource: real.InferenceSource,
    GoogleAIBackend: class {},
    getAI: (app: unknown) => ({ app }),
    getGenerativeModel: sdk.getGenerativeModel,
  };
});

import { InferenceSource } from "firebase/ai";
import { labelBatch, setFirebaseConfigForTests, setSharedStoreForTests, voteShared } from "../src/offscreen/ai";
import { sha256Hex } from "../src/shared/cache";
import type { LabelRequest } from "../src/shared/contracts";
import {
  isPlainName,
  lookupShared,
  publishable,
  sameName,
  servable,
  sharedDocId,
  sharingAllowed,
  stepOf,
  validateShared,
  type SharedNameStore,
} from "../src/shared/shared-names";

const ORIGIN = "https://shop.example";

const request = (isPrivate: boolean, cloudAllowed = true): LabelRequest => ({
  host: isPrivate ? "maple-cu.example" : "shop.example",
  origin: isPrivate ? "https://maple-cu.example" : ORIGIN,
  pageTitle: "Demo",
  isPrivate,
  cloudAllowed,
  controls: [
    { id: "c1", sig: "sig-1", tag: '<button class="add">', iconKey: "svg:1", heading: "Trail Runner 2 Jacket", nearbyText: [], position: "", formContext: "" },
    { id: "c2", sig: "sig-2", tag: '<button class="fav">', iconKey: "svg:2", heading: "Trail Runner 2 Jacket", nearbyText: [], position: "", formContext: "" },
  ],
});

/** An in-memory store standing in for Firestore, seeded with docs keyed by sig. */
function fakeStore(seed: Record<string, unknown> = {}) {
  const docs = new Map<string, unknown>();
  const ready = (async () => {
    for (const [sig, d] of Object.entries(seed)) docs.set(await sharedDocId(ORIGIN, sig), d);
  })();
  const store = {
    read: vi.fn(async (ids: string[]) => {
      await ready;
      return new Map(ids.filter((id) => docs.has(id)).map((id) => [id, docs.get(id)]));
    }),
    create: vi.fn<SharedNameStore["create"]>(async () => {}),
    vote: vi.fn<SharedNameStore["vote"]>(async () => {}),
  } satisfies SharedNameStore;
  return store;
}

const cloudAnswer = (labels: Array<{ id: string; label: string }>) => ({
  response: {
    inferenceSource: InferenceSource.IN_CLOUD,
    text: () => JSON.stringify({ labels: labels.map((l) => ({ ...l, confidence: "high" })) }),
  },
});

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  sdk.rc = {};
  fetchSpy = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchSpy);
  sdk.getGenerativeModel.mockImplementation(() => ({ generateContent: sdk.generate }));
  setFirebaseConfigForTests({ apiKey: "test", projectId: "test", appId: "test" });
  delete (globalThis as Record<string, unknown>).LanguageModel;
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("shared names: validation", () => {
  it("keys a doc on sha256hex(origin | signature), never the raw origin", async () => {
    const id = await sharedDocId(ORIGIN, "abc");
    expect(id).toBe(await sha256Hex(`${ORIGIN}|abc`));
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(await sharedDocId("https://other.example", "abc")).not.toBe(id);
  });

  it("accepts plain text up to 60 characters only", () => {
    expect(isPlainName("Add to bag")).toBe(true);
    expect(isPlainName("a".repeat(60))).toBe(true);
    for (const bad of ["", "a".repeat(61), "<b>Add</b>", "Next >", "Add\nto bag", " Add", "Add ", 42, null]) {
      expect(isPlainName(bad)).toBe(false);
    }
  });

  it("rejects any doc with a wrong type, an unknown step, or a bad counter", () => {
    const ok = { name: "Add to bag", step: "cloud", right: 2, wrong: 1, createdAt: {} };
    expect(validateShared(ok)).toEqual({ name: "Add to bag", step: "cloud", right: 2, wrong: 1 });
    for (const patch of [{ name: "<img src=x>" }, { step: "rule" }, { right: -1 }, { wrong: 1.5 }, { right: "3" }, { wrong: 2e9 }]) {
      expect(validateShared({ ...ok, ...patch })).toBeNull();
    }
    expect(validateShared(null)).toBeNull();
    expect(validateShared("Add to bag")).toBeNull();
  });

  it("serves a name only with right >= 2 and wrong * 2 < right", () => {
    expect(servable({ name: "x", step: "nano", right: 0, wrong: 0 })).toBe(false);
    expect(servable({ name: "x", step: "nano", right: 1, wrong: 0 })).toBe(false);
    expect(servable({ name: "x", step: "nano", right: 2, wrong: 0 })).toBe(true);
    expect(servable({ name: "x", step: "nano", right: 3, wrong: 1 })).toBe(true);
    expect(servable({ name: "x", step: "nano", right: 4, wrong: 2 })).toBe(false);
    expect(servable({ name: "x", step: "nano", right: 3, wrong: 3 })).toBe(false);
  });

  it("compares names after normalizing case, punctuation, and plurals", () => {
    expect(sameName("Close dialog", "close dialogs.")).toBe(true);
    expect(sameName("Close dialog", "Close menu")).toBe(false);
  });

  it("publishes only names whose words are generic or come from the tag, icon key, or heading", () => {
    const ctx = { id: "c", tag: '<button class="icon-btn">', iconKey: "svg:trash", heading: "Inbox", nearbyText: ["Dana", "See you at 6"], position: "", formContext: "" };
    expect(publishable("Delete message from Dana", ctx)).toBe(false);
    expect(publishable("Close dialog", ctx)).toBe(true);
    expect(publishable("Delete message", ctx)).toBe(true);
    expect(publishable("Open inbox", ctx)).toBe(true);
    expect(publishable("Add Trail Runner jacket", { ...ctx, heading: "Trail Runner 2 Jacket" })).toBe(true);
  });

  it("shares only names Nano or the cloud gave", () => {
    expect(stepOf("device")).toBe("nano");
    expect(stepOf("cloud")).toBe("cloud");
    for (const s of ["rule", "cache", "user", "shared"] as const) expect(stepOf(s)).toBeNull();
  });
});

describe("shared names: never on a private page", () => {
  it("is not allowed for a private page, the cloud switch off, the Remote Config switch off, or no origin", () => {
    expect(sharingAllowed(request(false), true)).toBe(true);
    expect(sharingAllowed(request(true), true)).toBe(false);
    expect(sharingAllowed(request(false, false), true)).toBe(false);
    expect(sharingAllowed(request(false), false)).toBe(false);
    expect(sharingAllowed({ ...request(false), origin: undefined }, true)).toBe(false);
  });

  it("a private page never reads, writes, or votes, even with a store holding a name for it", async () => {
    const store = fakeStore({ "sig-1": { name: "Add to bag", step: "cloud", right: 1, wrong: 0 } });
    setSharedStoreForTests(store);
    const r = await labelBatch(request(true));
    expect(r.skipped).toBe("device-not-ready");
    expect(store.read).not.toHaveBeenCalled();
    expect(store.create).not.toHaveBeenCalled();
    expect(store.vote).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    // The pure step refuses on its own too, so a future caller cannot skip the check.
    expect(await lookupShared(request(true), true, store)).toMatchObject({ hits: [] });
    expect(store.read).not.toHaveBeenCalled();
  });

  it("a public page with the cloud switch off never touches the store", async () => {
    const store = fakeStore();
    setSharedStoreForTests(store);
    await labelBatch(request(false, false));
    expect(store.read).not.toHaveBeenCalled();
  });

  it("a host made private by Remote Config never touches the store", async () => {
    sdk.rc = { extra_private_hosts: '["shop.example"]' };
    const store = fakeStore();
    setSharedStoreForTests(store);
    await labelBatch(request(false));
    expect(store.read).not.toHaveBeenCalled();
    expect(await voteShared(ORIGIN, "sig-1", "wrong")).toBe(false);
    expect(store.vote).not.toHaveBeenCalled();
  });
});

describe("shared names: on a public page", () => {
  it("serves a hit two people's models agreed on before any model runs, without voting for it", async () => {
    const store = fakeStore({
      "sig-1": { name: "Add to bag", step: "cloud", right: 2, wrong: 0 },
      "sig-2": { name: "Save to favorites", step: "nano", right: 3, wrong: 1 },
    });
    setSharedStoreForTests(store);
    const r = await labelBatch(request(false));
    expect(r.labels).toEqual([
      { id: "c1", label: "Add to bag", confidence: "medium", source: "shared" },
      { id: "c2", label: "Save to favorites", confidence: "medium", source: "shared" },
    ]);
    expect(sdk.generate).not.toHaveBeenCalled();
    expect(store.vote).not.toHaveBeenCalled();
  });

  it("votes right only when this client's own model gives the same name, and never overwrites a doc", async () => {
    const store = fakeStore({
      "sig-1": { name: "Add to bag", step: "cloud", right: 1, wrong: 0 },
      "sig-2": { name: "Save to favorites", step: "nano", right: 0, wrong: 0 },
    });
    setSharedStoreForTests(store);
    sdk.generate.mockResolvedValue(cloudAnswer([{ id: "c1", label: "add to bags" }, { id: "c2", label: "Save jacket" }]));
    const r = await labelBatch(request(false));
    expect(r.labels.map((l) => l.source)).toEqual(["cloud", "cloud"]);
    await vi.waitFor(() => expect(store.vote).toHaveBeenCalledTimes(1));
    expect(store.vote).toHaveBeenCalledWith(await sharedDocId(ORIGIN, "sig-1"), "right");
    expect(store.create).not.toHaveBeenCalled();
  });

  it("treats a well-voted name the local check rejects as a miss (a page noun in a generic control)", async () => {
    const req = request(false);
    req.pageTitle = "Trail Runner 2 Jacket";
    req.controls = [{ ...req.controls[0]!, tag: '<button class="arrow">', iconKey: "svg:chevron" }];
    const store = fakeStore({ "sig-1": { name: "Next jacket", step: "cloud", right: 9, wrong: 0 } });
    setSharedStoreForTests(store);
    sdk.generate.mockResolvedValue(cloudAnswer([{ id: "c1", label: "Next photo" }]));
    const r = await labelBatch(req);
    expect(r.labels).toEqual([expect.objectContaining({ id: "c1", label: "Next photo", source: "cloud" })]);
  });

  it("keeps a name with a word from nearby text on the device, and shares a generic one", async () => {
    const req = request(false);
    req.controls = [
      { ...req.controls[0]!, tag: '<button class="icon-btn">', iconKey: "svg:trash", heading: "Inbox", nearbyText: ["Dana", "See you at 6"] },
      { ...req.controls[1]!, tag: '<button class="icon-btn">', iconKey: "svg:x", heading: "Inbox" },
    ];
    const store = fakeStore();
    setSharedStoreForTests(store);
    sdk.generate.mockResolvedValue(cloudAnswer([{ id: "c1", label: "Delete message from Dana" }, { id: "c2", label: "Close dialog" }]));
    await labelBatch(req);
    await vi.waitFor(() => expect(store.create).toHaveBeenCalledTimes(1));
    expect(store.create).toHaveBeenCalledWith(await sharedDocId(ORIGIN, "sig-2"), "Close dialog", "cloud");
    expect(JSON.stringify(store.create.mock.calls)).not.toContain("Dana");
  });

  it("skips a name with too many wrong votes, or one that fails validation, and names it as usual", async () => {
    const store = fakeStore({
      "sig-1": { name: "Add to bag", step: "cloud", right: 4, wrong: 2 },
      "sig-2": { name: "<script>alert(1)</script>", step: "cloud", right: 5, wrong: 0 },
    });
    setSharedStoreForTests(store);
    sdk.generate.mockResolvedValue(cloudAnswer([{ id: "c1", label: "Add jacket to bag" }, { id: "c2", label: "Save jacket" }]));
    const r = await labelBatch(request(false));
    expect(r.labels.map((l) => [l.label, l.source])).toEqual([["Add jacket to bag", "cloud"], ["Save jacket", "cloud"]]);
    expect(r.labels.some((l) => l.label.includes("<"))).toBe(false);
  });

  it("shares a cloud-named control after naming it, keyed by its doc id", async () => {
    const store = fakeStore();
    setSharedStoreForTests(store);
    sdk.generate.mockResolvedValue(cloudAnswer([{ id: "c1", label: "Add jacket to bag" }, { id: "c2", label: "Save jacket" }]));
    await labelBatch(request(false));
    await vi.waitFor(() => expect(store.create).toHaveBeenCalledTimes(2));
    expect(store.create).toHaveBeenCalledWith(await sharedDocId(ORIGIN, "sig-1"), "Add jacket to bag", "cloud");
    expect(store.create).toHaveBeenCalledWith(await sharedDocId(ORIGIN, "sig-2"), "Save jacket", "cloud");
  });

  it("falls through to the normal ladder when the store fails", async () => {
    const store = fakeStore();
    store.read.mockRejectedValue(new Error("offline"));
    setSharedStoreForTests(store);
    sdk.generate.mockResolvedValue(cloudAnswer([{ id: "c1", label: "Add jacket to bag" }]));
    const r = await labelBatch(request(false));
    expect(r.labels.find((l) => l.id === "c1")?.source).toBe("cloud");
  });

  it("is off when Remote Config turns shared_cache_enabled off", async () => {
    sdk.rc = { shared_cache_enabled: false };
    const store = fakeStore({ "sig-1": { name: "Add to bag", step: "cloud", right: 1, wrong: 0 } });
    setSharedStoreForTests(store);
    sdk.generate.mockResolvedValue(cloudAnswer([{ id: "c1", label: "Add jacket to bag" }]));
    await labelBatch(request(false));
    expect(store.read).not.toHaveBeenCalled();
    expect(store.create).not.toHaveBeenCalled();
    expect(await voteShared(ORIGIN, "sig-1", "wrong")).toBe(false);
  });

  it("records a wrong vote on the doc for this origin and signature", async () => {
    const store = fakeStore();
    setSharedStoreForTests(store);
    expect(await voteShared(ORIGIN, "sig-1", "wrong")).toBe(true);
    expect(store.vote).toHaveBeenCalledWith(await sharedDocId(ORIGIN, "sig-1"), "wrong");
  });

  it("never puts the signature or origin in a prompt", async () => {
    setSharedStoreForTests(fakeStore());
    sdk.generate.mockResolvedValue(cloudAnswer([{ id: "c1", label: "Add jacket to bag" }]));
    await labelBatch(request(false));
    const prompts = JSON.stringify(sdk.generate.mock.calls);
    expect(prompts).not.toContain("sig-1");
    expect(prompts).not.toContain(ORIGIN);
  });
});
