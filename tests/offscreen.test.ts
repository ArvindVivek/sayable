// The offscreen document only listens to the extension itself, and fails closed on unchecked requests.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LabelRequest, Message } from "../src/shared/contracts";

const EXT_ID = "sayable-test-id";
const EXT = `chrome-extension://${EXT_ID}/`;

const mocks = vi.hoisted(() => {
  const state = { listener: undefined as unknown };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      id: "sayable-test-id",
      getURL: (p: string) => `chrome-extension://sayable-test-id/${p}`,
      onMessage: { addListener: (l: unknown) => (state.listener = l) },
    },
  };
  return {
    state,
    labelBatch: vi.fn(async (_req: unknown) => ({ labels: [] })),
    voteShared: vi.fn(async (..._a: unknown[]) => true),
    useSharedStore: vi.fn(),
  };
});

vi.mock("../src/offscreen/ai", () => ({
  labelBatch: mocks.labelBatch,
  remoteConfigValues: () => ({ cloud_enabled: true }),
  useSharedStore: mocks.useSharedStore,
  voteShared: mocks.voteShared,
  warmDevice: vi.fn(async () => {}),
}));
vi.mock("firebase/auth/web-extension", () => ({ getAuth: vi.fn(), signInAnonymously: vi.fn() }));

import { handleMessage, isTrustedSender } from "../src/offscreen/offscreen";

const request: LabelRequest = {
  host: "shop.example",
  pageTitle: "Shop",
  isPrivate: false,
  cloudAllowed: true,
  controls: [{ id: "c1", tag: "<button>", iconKey: "", heading: "", nearbyText: [], position: "", formContext: "" }],
};
const label = (enforced = true): Message => ({
  type: "offscreen-label",
  target: "offscreen",
  request,
  ...(enforced ? { enforcedBy: "service-worker" as const } : {}),
});
const worker: chrome.runtime.MessageSender = { id: EXT_ID, url: `${EXT}sw.js` };
const tab = { id: 7, url: "https://shop.example/" } as chrome.tabs.Tab;

function send(msg: Message, sender: chrome.runtime.MessageSender): Promise<unknown> {
  return new Promise((resolve) => {
    if (handleMessage(msg, sender, resolve) !== true) resolve("not-handled");
  });
}

beforeEach(() => {
  mocks.labelBatch.mockClear();
  mocks.voteShared.mockClear();
});

describe("offscreen sender check", () => {
  it("is the listener the document registers", () => {
    expect(mocks.state.listener).toBe(handleMessage);
  });

  it("serves the service worker", async () => {
    expect(await send(label(), worker)).toEqual({ labels: [] });
    expect(mocks.labelBatch).toHaveBeenCalledWith(expect.objectContaining({ isPrivate: false, cloudAllowed: true }));
  });

  it.each([
    ["a message that came from a tab (content script)", { ...worker, tab }],
    ["a tab sender even with no URL", { id: EXT_ID, tab }],
    ["another extension", { id: "other-extension", url: "chrome-extension://other-extension/sw.js" }],
    ["a web page", { id: EXT_ID, url: "https://evil.example/" }],
    ["a sender with no URL", { id: EXT_ID }],
  ])("never handles %s", async (_what, sender) => {
    expect(await send(label(), sender as chrome.runtime.MessageSender)).toBe("not-handled");
    expect(await send({ type: "offscreen-rc", target: "offscreen" }, sender as chrome.runtime.MessageSender)).toBe("not-handled");
    expect(mocks.labelBatch).not.toHaveBeenCalled();
  });

  it("takes a shared-cache vote only from the service worker, with its mark", async () => {
    const vote = (enforced: boolean): Message =>
      ({ type: "offscreen-vote", target: "offscreen", origin: "https://shop.example", sig: "s", field: "wrong", ...(enforced ? { enforcedBy: "service-worker" } : {}) }) as Message;
    expect(await send(vote(true), { ...worker, tab })).toBe("not-handled");
    expect(await send(vote(false), worker)).toBe("not-handled");
    expect(mocks.voteShared).not.toHaveBeenCalled();
    expect(await send(vote(true), worker)).toBe(true);
    expect(mocks.voteShared).toHaveBeenCalledWith("https://shop.example", "s", "wrong");
  });

  it("isTrustedSender wants the extension's own origin", () => {
    expect(isTrustedSender(worker)).toBe(true);
    expect(isTrustedSender({ id: EXT_ID, url: `chrome-extension://${EXT_ID}.evil/` })).toBe(false);
  });
});

describe("fail closed on an unchecked request", () => {
  it("a request without the service worker's mark is named on the device only", async () => {
    await send(label(false), worker);
    expect(mocks.labelBatch).toHaveBeenCalledWith(expect.objectContaining({ isPrivate: true, cloudAllowed: false }));
  });
});
