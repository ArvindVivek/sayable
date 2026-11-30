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
import {
  AVAILABILITY_TIMEOUT_MS,
  COLD_MODEL_TIMEOUT_MS,
  MODEL_TIMEOUT_MS,
  deviceStatus,
  labelBatch,
  nameHybrid,
  parseHostList,
  PrivacyBreach,
  setFirebaseConfigForTests,
  warmDevice,
} from "../src/offscreen/ai";
import type { LabelRequest } from "../src/shared/contracts";

const request = (isPrivate: boolean, cloudAllowed = true): LabelRequest => ({
  host: isPrivate ? "maple-cu.example" : "shop.example",
  pageTitle: "Demo",
  isPrivate,
  cloudAllowed,
  controls: [{ id: "c1", tag: '<button class="tb-1">', iconKey: "svg:1a2b", heading: "Statements", nearbyText: [], position: "1st of 6 buttons in toolbar", formContext: "" }],
});

/** The same request with an image crop on every control, so Nano gives both a text and an image answer. */
const withCrop = (req: LabelRequest): LabelRequest => ({ ...req, controls: req.controls.map((c) => ({ ...c, pngBase64: "iVBORw0KGgo=" })) });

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
    vi.spyOn(console, "info").mockImplementation(() => {});
    const r = await labelBatch(withCrop(request(true)));
    // Both answers agree; "statement" comes only from the heading, so the page-noun guard lowers high to medium
    // (still applied, since min_inject_confidence is medium).
    expect(r.labels).toEqual([{ id: "c1", label: "Download statement", confidence: "medium", source: "device" }]);
    // Step 3 (text only), then step 4 (with the crop), both on the device.
    expect(modesUsed()).toEqual([InferenceMode.ONLY_ON_DEVICE, InferenceMode.ONLY_ON_DEVICE]);
    expect(sdk.initializeApp.mock.calls.map((c) => c[1])).toEqual(["sayable-device"]);
    expect(sdk.initializeAppCheck).not.toHaveBeenCalled();
    expect(sdk.fetchAndActivate).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(r.cloudLog).toBeUndefined();
  });

  it("caps a Nano name at low (never applied) when text and image disagree or only one answer exists", async () => {
    installLanguageModel("available");
    sdk.generate
      .mockResolvedValueOnce(answer(InferenceSource.ON_DEVICE, "Download statement"))
      .mockResolvedValueOnce(answer(InferenceSource.ON_DEVICE, "Print"));
    vi.spyOn(console, "info").mockImplementation(() => {});
    const disagree = await labelBatch(withCrop(request(true)));
    expect(disagree.labels).toEqual([{ id: "c1", label: "Print", confidence: "low", source: "device" }]);

    sdk.generate.mockReset().mockResolvedValue(answer(InferenceSource.ON_DEVICE));
    const noCrop = await labelBatch(request(true));
    expect(noCrop.labels).toEqual([{ id: "c1", label: "Download statement", confidence: "low", source: "device" }]);
    expect(sdk.generate).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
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
    const r = await labelBatch(withCrop(request(false)));
    // Step 3 text answer on the device, step 4 image answer through the hybrid model; they agree.
    expect(modesUsed()).toEqual([InferenceMode.ONLY_ON_DEVICE, InferenceMode.PREFER_ON_DEVICE]);
    expect(r.labels[0]?.source).toBe("device");
    expect(r.cloudLog).toBeUndefined();
  });

  it("send only low-confidence controls on to the cloud", async () => {
    installLanguageModel("available");
    const low = { response: { inferenceSource: InferenceSource.ON_DEVICE, text: () => '{"labels":[{"id":"c1","label":"Arrow","confidence":"low"}]}' } };
    sdk.generate
      .mockResolvedValueOnce(low)
      .mockResolvedValueOnce(low)
      .mockResolvedValueOnce(answer(InferenceSource.IN_CLOUD, "Next slide"));
    const r = await labelBatch(withCrop(request(false)));
    expect(modesUsed()).toEqual([InferenceMode.ONLY_ON_DEVICE, InferenceMode.PREFER_ON_DEVICE, InferenceMode.ONLY_IN_CLOUD]);
    expect(r.labels).toEqual([{ id: "c1", label: "Next slide", confidence: "high", source: "cloud" }]);
  });

  it("send a Nano name the two answers disagree on to the cloud instead of applying it", async () => {
    installLanguageModel("available");
    vi.spyOn(console, "info").mockImplementation(() => {});
    sdk.generate
      .mockResolvedValueOnce(answer(InferenceSource.ON_DEVICE, "Add to wishlist"))
      .mockResolvedValueOnce(answer(InferenceSource.ON_DEVICE, "Download Jacket"))
      .mockResolvedValueOnce(answer(InferenceSource.IN_CLOUD, "Add to wishlist"));
    const r = await labelBatch(withCrop(request(false)));
    expect(modesUsed()).toEqual([InferenceMode.ONLY_ON_DEVICE, InferenceMode.PREFER_ON_DEVICE, InferenceMode.ONLY_IN_CLOUD]);
    expect(r.labels).toEqual([{ id: "c1", label: "Add to wishlist", confidence: "high", source: "cloud" }]);
  });
});

// Measured live (scripts/eval-ladder.mjs, Chrome 158, a profile with no model and component updates off):
// LanguageModel.availability() never settled, so the ladder stalled and the public page got no cloud names.
describe("an availability() call that never answers", () => {
  const hangingLanguageModel = () => {
    (globalThis as Record<string, unknown>).LanguageModel = { availability: vi.fn(() => new Promise(() => {})), create: vi.fn() };
  };
  afterEach(() => vi.useRealTimers());

  it("on a public page, falls back to the cloud after the timeout", async () => {
    vi.useFakeTimers();
    hangingLanguageModel();
    sdk.generate.mockResolvedValue(answer(InferenceSource.IN_CLOUD, "Next slide"));
    const pending = labelBatch(withCrop(request(false)));
    await vi.advanceTimersByTimeAsync(AVAILABILITY_TIMEOUT_MS);
    const r = await pending;
    expect(modesUsed()).toEqual([InferenceMode.ONLY_IN_CLOUD]);
    expect(r.labels).toEqual([{ id: "c1", label: "Next slide", confidence: "high", source: "cloud" }]);
  });

  it("on a private page, gives up with no model and no network", async () => {
    vi.useFakeTimers();
    hangingLanguageModel();
    const pending = labelBatch(request(true));
    await vi.advanceTimersByTimeAsync(AVAILABILITY_TIMEOUT_MS);
    expect(await pending).toEqual({ labels: [], skipped: "device-not-ready" });
    expect(sdk.getGenerativeModel).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reports the status as unknown instead of waiting forever", async () => {
    vi.useFakeTimers();
    hangingLanguageModel();
    const pending = deviceStatus();
    await vi.advanceTimersByTimeAsync(AVAILABILITY_TIMEOUT_MS);
    expect(await pending).toBe("unknown");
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

describe("Nano's first prompt also loads the model", () => {
  afterEach(() => vi.useRealTimers());
  /** An on-device answer that takes `ms` to arrive, like a cold or warm Nano. */
  const slowAnswer = (ms: number) => () => new Promise((r) => setTimeout(() => r(answer(InferenceSource.ON_DEVICE)), ms));

  it("gives the first prompt the cold budget, then the normal one once Nano has answered", async () => {
    vi.useFakeTimers();
    installLanguageModel("available");
    const slow = (MODEL_TIMEOUT_MS + COLD_MODEL_TIMEOUT_MS) / 2; // 40 s: too slow warm, fine cold.
    sdk.generate.mockImplementation(slowAnswer(slow));
    const first = labelBatch(request(true));
    await vi.advanceTimersByTimeAsync(slow);
    expect((await first).labels).toMatchObject([{ id: "c1", label: "Download statement" }]);

    const second = labelBatch(request(true));
    await vi.advanceTimersByTimeAsync(slow);
    expect((await second).labels.filter((l) => l.label)).toEqual([]);
  });

  it("still gives up on a cold prompt that never answers", async () => {
    vi.useFakeTimers();
    installLanguageModel("available");
    sdk.generate.mockImplementation(() => new Promise(() => {}));
    const r = labelBatch(request(true));
    await vi.advanceTimersByTimeAsync(COLD_MODEL_TIMEOUT_MS);
    expect((await r).labels.filter((l) => l.label)).toEqual([]);
  });

  it("warm-up loads Nano with one local session and no network, and skips when Nano is not ready", async () => {
    installLanguageModel("available");
    const lm = (globalThis as unknown as { LanguageModel: { create: ReturnType<typeof vi.fn> } }).LanguageModel;
    const destroy = vi.fn();
    lm.create.mockResolvedValue({ destroy });
    await warmDevice();
    await warmDevice();
    expect(lm.create).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    setFirebaseConfigForTests(null);
    installLanguageModel("downloadable");
    await warmDevice();
    expect((globalThis as unknown as { LanguageModel: { create: ReturnType<typeof vi.fn> } }).LanguageModel.create).not.toHaveBeenCalled();
  });
});
