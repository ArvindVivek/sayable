// The real (unmocked) Firebase SDK and the built-in example config: a private page with no
// LanguageModel must make zero network calls of any kind.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { labelBatch, setFirebaseConfigForTests } from "../src/offscreen/ai";
import type { LabelRequest } from "../src/shared/contracts";

const privateRequest: LabelRequest = {
  host: "maple-cu.example",
  pageTitle: "Maple Credit Union (demo)",
  isPrivate: true,
  cloudAllowed: true,
  controls: [{ id: "c1", tag: "<button>", iconKey: "", heading: "", nearbyText: [], position: "", formContext: "" }],
};

describe("zero network on a private page (real SDK, no mocks)", () => {
  const fetchSpy = vi.fn();
  const xhrOpen = vi.fn();
  const beacon = vi.fn();

  beforeEach(() => {
    delete (globalThis as Record<string, unknown>).LanguageModel;
    vi.stubGlobal("fetch", fetchSpy);
    vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(xhrOpen);
    Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("with no Firebase config", async () => {
    setFirebaseConfigForTests(null);
    expect(await labelBatch(privateRequest)).toEqual({ labels: [], skipped: "device-not-ready" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpen).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
  });

  it("with a Firebase config present", async () => {
    setFirebaseConfigForTests({ apiKey: "fake", projectId: "fake", appId: "1:1:web:1" });
    expect(await labelBatch(privateRequest)).toEqual({ labels: [], skipped: "device-not-ready" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpen).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
  });
});
