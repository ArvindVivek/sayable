// The on-device gate for private pages, with the Firebase SDK mocked so we can see every call.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  initializeApp: vi.fn((_cfg: unknown, name: string) => ({ name })),
  initializeAppCheck: vi.fn(),
  fetchAndActivate: vi.fn(async () => true),
  getAI: vi.fn((app: unknown) => ({ app })),
  generate: vi.fn(),
  getGenerativeModel: vi.fn(),
  /** Remote Config values a test sets on top of the defaults below. */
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
    getAI: sdk.getAI,
    getGenerativeModel: sdk.getGenerativeModel,
  };
});

import { InferenceMode, InferenceSource } from "firebase/ai";
import { labelBatch, nameHybrid, parseHostList, PrivacyBreach, setFirebaseConfigForTests } from "../src/offscreen/ai";
import type { LabelRequest } from "../src/shared/contracts";

const request = (isPrivate: boolean, cloudAllowed = true): LabelRequest => ({
  host: isPrivate ? "maple-cu.example" : "shop.example",
  pageTitle: "Demo",
  isPrivate,
  cloudAllowed,
  controls: [{ id: "c1", tag: '<button class="tb-1">', iconKey: "svg:1a2b", heading: "Statements", nearbyText: [], position: "1st of 6 buttons in toolbar", formContext: "" }],
});

const answer = (source: string, label = "Download statement") => ({
  response: { inferenceSource: source, text: () => JSON.stringify({ labels: [{ id: "c1", label, confidence: "high" }] }) },
});

function installLanguageModel(state: "available" | "downloadable") {
  (globalThis as Record<string, unknown>).LanguageModel = { availability: vi.fn(async () => state), create: vi.fn() };
}

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  sdk.rc = {};
  fetchSpy = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchSpy);
  sdk.getGenerativeModel.mockImplementation(() => ({ generateContent: sdk.generate }));
  setFirebaseConfigForTests({ apiKey: "test", projectId: "test", appId: "test" });
  delete (globalThis as Record<string, unknown>).LanguageModel;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as Record<string, unknown>).LanguageModel;
});

const modesUsed = () => sdk.getGenerativeModel.mock.calls.map((c) => (c[1] as { mode: string }).mode);

describe("private pages: on device or nothing", () => {
  it("with no LanguageModel, makes zero network calls and builds no model at all", async () => {
    const r = await labelBatch(request(true));
    expect(r).toEqual({ labels: [], skipped: "device-not-ready" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sdk.getGenerativeModel).not.toHaveBeenCalled();
    expect(sdk.initializeApp).not.toHaveBeenCalled();
    expect(sdk.initializeAppCheck).not.toHaveBeenCalled();
    expect(sdk.fetchAndActivate).not.toHaveBeenCalled();
  });

  it("with Nano still downloading, also returns nothing and never reaches the cloud", async () => {
    installLanguageModel("downloadable");
    const r = await labelBatch(request(true));
    expect(r.skipped).toBe("device-not-ready");
    expect(sdk.getGenerativeModel).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("with Nano ready, uses only an ONLY_ON_DEVICE model on an app without App Check", async () => {
    installLanguageModel("available");
    sdk.generate.mockResolvedValue(answer(InferenceSource.ON_DEVICE));
    const r = await labelBatch(request(true));
    expect(r.labels).toEqual([{ id: "c1", label: "Download statement", confidence: "high", source: "device" }]);
    expect(modesUsed()).toEqual([InferenceMode.ONLY_ON_DEVICE]);
    expect(sdk.initializeApp.mock.calls.map((c) => c[1])).toEqual(["sayable-device"]);
    expect(sdk.initializeAppCheck).not.toHaveBeenCalled();
    expect(sdk.fetchAndActivate).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(r.cloudLog).toBeUndefined();
  });

  it("throws the privacy tripwire if the SDK answers from the cloud anyway (issue #10635)", async () => {
    installLanguageModel("available");
    sdk.generate.mockResolvedValue(answer(InferenceSource.IN_CLOUD));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(labelBatch(request(true))).rejects.toBeInstanceOf(PrivacyBreach);
  });

  it("refuses to run the hybrid path for a private page", async () => {
    await expect(nameHybrid(request(true))).rejects.toBeInstanceOf(PrivacyBreach);
    expect(sdk.getGenerativeModel).not.toHaveBeenCalled();
  });
});

describe("public pages", () => {
  it("with the cloud switch off, behave like private pages", async () => {
    const r = await labelBatch(request(false, false));
    expect(r.skipped).toBe("device-not-ready");
    expect(sdk.getGenerativeModel).not.toHaveBeenCalled();
  });

  it("with no Nano and the cloud allowed, ask the cloud and log the exact text sent", async () => {
    sdk.generate.mockResolvedValue(answer(InferenceSource.IN_CLOUD, "Next slide."));
    const r = await labelBatch(request(false));
    expect(modesUsed()).toEqual([InferenceMode.ONLY_IN_CLOUD]);
    expect(r.labels).toEqual([{ id: "c1", label: "Next slide", confidence: "high", source: "cloud" }]);
    expect(r.cloudLog?.request).toContain("c1: <button");
    expect(r.cloudLog?.request).not.toContain("http");
  });

  it("with Nano ready and a confident answer, never reach the cloud step", async () => {
    installLanguageModel("available");
    sdk.generate.mockResolvedValue(answer(InferenceSource.ON_DEVICE));
    const r = await labelBatch(request(false));
    expect(modesUsed()).toEqual([InferenceMode.PREFER_ON_DEVICE]);
    expect(r.labels[0]?.source).toBe("device");
    expect(r.cloudLog).toBeUndefined();
  });

  it("send only low-confidence controls on to the cloud", async () => {
    installLanguageModel("available");
    sdk.generate
      .mockResolvedValueOnce({ response: { inferenceSource: InferenceSource.ON_DEVICE, text: () => '{"labels":[{"id":"c1","label":"Arrow","confidence":"low"}]}' } })
      .mockResolvedValueOnce(answer(InferenceSource.IN_CLOUD, "Next slide"));
    const r = await labelBatch(request(false));
    expect(modesUsed()).toEqual([InferenceMode.PREFER_ON_DEVICE, InferenceMode.ONLY_IN_CLOUD]);
    expect(r.labels).toEqual([{ id: "c1", label: "Next slide", confidence: "high", source: "cloud" }]);
  });
});

describe("a host made private only in Remote Config", () => {
  beforeEach(() => {
    sdk.rc = { extra_private_hosts: JSON.stringify(["*.bank.example", 42, null, "", "SHOP.example", "bad host!"]) };
  });

  it("never calls the cloud, even though the request arrived public", async () => {
    sdk.generate.mockResolvedValue(answer(InferenceSource.IN_CLOUD));
    const r = await labelBatch(request(false));
    expect(sdk.fetchAndActivate).toHaveBeenCalled();
    expect(r).toEqual({ labels: [], skipped: "device-not-ready" });
    expect(sdk.generate).not.toHaveBeenCalled();
    expect(modesUsed()).not.toContain(InferenceMode.ONLY_IN_CLOUD);
  });

  it("with Nano ready, uses only the ONLY_ON_DEVICE model and keeps the tripwire", async () => {
    installLanguageModel("available");
    sdk.generate.mockResolvedValue(answer(InferenceSource.ON_DEVICE));
    const r = await labelBatch(request(false));
    expect(modesUsed()).toEqual([InferenceMode.ONLY_ON_DEVICE]);
    expect(r.labels[0]?.source).toBe("device");
    expect(r.cloudLog).toBeUndefined();
  });

  it("other hosts still reach the cloud", async () => {
    sdk.generate.mockResolvedValue(answer(InferenceSource.IN_CLOUD, "Next slide"));
    const r = await labelBatch({ ...request(false), host: "news.example" });
    expect(modesUsed()).toEqual([InferenceMode.ONLY_IN_CLOUD]);
    expect(r.labels[0]?.source).toBe("cloud");
  });
});

describe("parseHostList", () => {
  it("keeps host-shaped strings and drops everything else", () => {
    expect(parseHostList(JSON.stringify(["*.bank.example", 42, null, "", " SHOP.example ", "bad host!", { a: 1 }]))).toEqual([
      "*.bank.example",
      "shop.example",
    ]);
  });
  it("a value that is not a JSON array gives an empty list", () => {
    expect(parseHostList("not json")).toEqual([]);
    expect(parseHostList('"shop.example"')).toEqual([]);
    expect(parseHostList('{"0":"shop.example"}')).toEqual([]);
    expect(parseHostList("null")).toEqual([]);
  });
});
