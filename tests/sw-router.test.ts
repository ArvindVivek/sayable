// The service worker's router, run against a mocked chrome.* API: privacy records, screenshots, and who may ask what.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LabelRequest, Message } from "../src/shared/contracts";

const EXT_ID = "sayable-test-id";
const EXT = `chrome-extension://${EXT_ID}/`;

type Listener = (msg: Message, sender: chrome.runtime.MessageSender, sendResponse: (r: unknown) => void) => boolean | void;

interface Fake {
  listener: Listener;
  offscreen: Array<Extract<Message, { type: "offscreen-label" }>>;
  votes: Array<Extract<Message, { type: "offscreen-vote" }>>;
  captures: number;
  /** What tabs.query({active}) returns, call by call; the last entry repeats. */
  active: Array<{ id: number; url: string }>;
  frames: Array<{ frameId: number; url: string }>;
  onCapture?: () => Promise<void>;
  tabsGet: ReturnType<typeof vi.fn>;
}

function storageArea() {
  const data = new Map<string, unknown>();
  return {
    get: async (key: string | null) => {
      if (key === null) return Object.fromEntries(data);
      return data.has(key) ? { [key]: structuredClone(data.get(key)) } : {};
    },
    set: async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) data.set(k, structuredClone(v));
    },
    remove: async (keys: string | string[]) => {
      for (const k of [keys].flat()) data.delete(k);
    },
  };
}

async function loadSw(): Promise<Fake> {
  const fake = { offscreen: [], votes: [], captures: 0, active: [], frames: [] } as unknown as Fake;
  let queryCalls = 0;
  const noop = { addListener: () => {} };
  fake.tabsGet = vi.fn(async (id: number) => ({ id, url: "https://shop.example/" }));
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: { session: storageArea(), local: storageArea(), onChanged: noop },
    runtime: {
      id: EXT_ID,
      getURL: (p: string) => EXT + p,
      onMessage: { addListener: (l: Listener) => (fake.listener = l) },
      onInstalled: noop,
      onStartup: noop,
      ContextType: { OFFSCREEN_DOCUMENT: "OFFSCREEN_DOCUMENT" },
      getContexts: async () => [{}],
      sendMessage: async (msg: Message) => {
        if (msg.type === "offscreen-label") fake.offscreen.push(msg);
        if (msg.type === "offscreen-vote") {
          fake.votes.push(msg);
          return true;
        }
        return { labels: [] };
      },
    },
    offscreen: { createDocument: async () => {}, Reason: { DOM_PARSER: "DOM_PARSER" } },
    tabs: {
      get: fake.tabsGet,
      query: async () => [fake.active[Math.min(queryCalls++, fake.active.length - 1)]],
      captureVisibleTab: async () => {
        fake.captures++;
        await fake.onCapture?.();
        return "data:image/png;base64,AAAA";
      },
      sendMessage: async () => {},
      onRemoved: noop,
      onUpdated: noop,
    },
    webNavigation: { getAllFrames: async () => fake.frames },
    commands: { onCommand: noop },
  };
  vi.resetModules();
  await import("../src/sw");
  return fake;
}

const TOP = "https://shop.example/";
const PAY = "https://pay.example/card";
const tab = (url = TOP, id = 7): chrome.tabs.Tab => ({ id, url, windowId: 1, active: true, incognito: false }) as chrome.tabs.Tab;
const frameSender = (frameId: number, url: string, t = tab()): chrome.runtime.MessageSender => ({ id: EXT_ID, tab: t, frameId, url });

function send(fake: Fake, msg: Message, sender: chrome.runtime.MessageSender): Promise<unknown> {
  return new Promise((resolve) => {
    const async = fake.listener(msg, sender, resolve);
    if (async !== true) resolve("not-handled");
  });
}

const report = (fake: Fake, frameId: number, url: string, domPrivate = false) =>
  send(fake, { type: "page-report", domPrivate, domReason: domPrivate ? "card" : "" }, frameSender(frameId, url));

/** A forged request: it claims public and cloud-allowed no matter what. */
const forged = (withRect = false): LabelRequest => ({
  host: "shop.example",
  pageTitle: "Shop",
  isPrivate: false,
  cloudAllowed: true,
  controls: [{ id: "c1", tag: "button", ...(withRect ? { rect: { x: 1, y: 1, width: 20, height: 20 } } : {}) }] as LabelRequest["controls"],
});

const ask = (fake: Fake, frameId = 0, url = TOP, withRect = false) =>
  send(fake, { type: "label-request", request: forged(withRect) }, frameSender(frameId, url));

let fake: Fake;
beforeEach(async () => {
  fake = await loadSw();
  fake.active = [{ id: 7, url: TOP }];
  fake.frames = [{ frameId: 0, url: TOP }];
});

describe("shared name cache: origin and votes", () => {
  it("stamps the request with the sender frame's origin, ignoring any origin the page sent", async () => {
    await report(fake, 0, TOP);
    await send(fake, { type: "label-request", request: { ...forged(), origin: "https://bank.example" } }, frameSender(0, TOP));
    expect(fake.offscreen[0]!.request.origin).toBe("https://shop.example");
  });

  it("forwards a 'Wrong' vote from a public frame with the sender's origin", async () => {
    await report(fake, 0, TOP);
    expect(await send(fake, { type: "shared-vote", sig: "abc", field: "wrong" }, frameSender(0, TOP))).toBe(true);
    expect(fake.votes).toEqual([
      { type: "offscreen-vote", target: "offscreen", origin: "https://shop.example", sig: "abc", field: "wrong", enforcedBy: "service-worker" },
    ]);
  });

  it("sends no vote for a private frame or a frame it has no record of", async () => {
    expect(await send(fake, { type: "shared-vote", sig: "abc", field: "wrong" }, frameSender(0, TOP))).toBe(false);
    await report(fake, 0, TOP);
    await send(fake, { type: "privacy-signal", reason: "pw" }, frameSender(0, TOP));
    expect(await send(fake, { type: "shared-vote", sig: "abc", field: "wrong" }, frameSender(0, TOP))).toBe(false);
    expect(fake.votes).toEqual([]);
  });
});

describe("per-tab privacy kept by the service worker (stale verdict fix)", () => {
  it("a public frame's request may use the cloud", async () => {
    await report(fake, 0, TOP);
    await ask(fake);
    expect(fake.offscreen[0]!.request).toMatchObject({ isPrivate: false, cloudAllowed: true });
    expect(fake.offscreen[0]!.enforcedBy).toBe("service-worker");
  });

  it("after a late private signal, a forged isPrivate=false request is served on-device only", async () => {
    await report(fake, 0, TOP);
    await send(fake, { type: "privacy-signal", reason: "This page has a password field." }, frameSender(0, TOP));
    await ask(fake);
    expect(fake.offscreen[0]!.request).toMatchObject({ isPrivate: true, cloudAllowed: false });
  });

  it("stays private when the same page reports in again as public", async () => {
    await report(fake, 0, TOP);
    await send(fake, { type: "privacy-signal", reason: "pw" }, frameSender(0, TOP));
    const again = (await report(fake, 0, TOP)) as { verdict: { isPrivate: boolean } };
    expect(again.verdict.isPrivate).toBe(true);
    await ask(fake);
    expect(fake.offscreen[0]!.request.isPrivate).toBe(true);
  });

  it("a frame it has no record for is private, whatever the request says", async () => {
    await ask(fake);
    expect(fake.offscreen[0]!.request).toMatchObject({ isPrivate: true, cloudAllowed: false });
  });

  it("a record for another page does not count; a new page starts fresh", async () => {
    await report(fake, 0, TOP);
    await send(fake, { type: "privacy-signal", reason: "pw" }, frameSender(0, TOP));
    const next = "https://shop.example/other";
    await send(fake, { type: "label-request", request: forged() }, frameSender(0, next, tab(next)));
    expect(fake.offscreen[0]!.request.isPrivate).toBe(true); // no record for the new page yet
    await send(fake, { type: "page-report", domPrivate: false, domReason: "" }, frameSender(0, next, tab(next)));
    await send(fake, { type: "label-request", request: forged() }, frameSender(0, next, tab(next)));
    expect(fake.offscreen[1]!.request.isPrivate).toBe(false);
  });
});

describe("screenshots never carry a private frame to the cloud (HIGH)", () => {
  it("all frames public: the screenshot is taken and sent", async () => {
    fake.frames = [
      { frameId: 0, url: TOP },
      { frameId: 3, url: PAY },
    ];
    await report(fake, 0, TOP);
    await report(fake, 3, PAY);
    await ask(fake, 0, TOP, true);
    expect(fake.captures).toBe(1);
    expect(fake.offscreen[0]!.screenshot).toBeDefined();
  });

  it("a private iframe on a public page: no screenshot for a cloud-bound request", async () => {
    fake.frames = [
      { frameId: 0, url: TOP },
      { frameId: 3, url: PAY },
    ];
    await report(fake, 0, TOP);
    await report(fake, 3, PAY, true);
    await ask(fake, 0, TOP, true);
    expect(fake.captures).toBe(0);
    expect(fake.offscreen[0]!.screenshot).toBeUndefined();
    expect(fake.offscreen[0]!.request.isPrivate).toBe(false);
  });

  it("an iframe the service worker has not heard from counts as private", async () => {
    fake.frames = [
      { frameId: 0, url: TOP },
      { frameId: 4, url: "https://ads.example/x" },
    ];
    await report(fake, 0, TOP);
    await ask(fake, 0, TOP, true);
    expect(fake.captures).toBe(0);
  });

  it("a private request keeps its crops, and they stay on the device", async () => {
    await report(fake, 0, TOP, true);
    await ask(fake, 0, TOP, true);
    expect(fake.offscreen[0]!.screenshot).toBeDefined();
    expect(fake.offscreen[0]!.request).toMatchObject({ isPrivate: true, cloudAllowed: false });
  });

  it("a frame turning private during the capture drops the screenshot", async () => {
    fake.frames = [
      { frameId: 0, url: TOP },
      { frameId: 3, url: PAY },
    ];
    await report(fake, 0, TOP);
    await report(fake, 3, PAY);
    fake.onCapture = async () => {
      await send(fake, { type: "privacy-signal", reason: "card" }, frameSender(3, PAY));
    };
    await ask(fake, 0, TOP, true);
    expect(fake.captures).toBe(1);
    expect(fake.offscreen[0]!.screenshot).toBeUndefined();
  });

  it("the asking frame turning private during the capture makes the request private", async () => {
    await report(fake, 0, TOP);
    fake.onCapture = async () => {
      await send(fake, { type: "privacy-signal", reason: "pw" }, frameSender(0, TOP));
    };
    await ask(fake, 0, TOP, true);
    expect(fake.offscreen[0]!.request).toMatchObject({ isPrivate: true, cloudAllowed: false });
  });

  it("no frame list (webNavigation failed) means no screenshot for a public request", async () => {
    fake.frames = [];
    await report(fake, 0, TOP);
    await ask(fake, 0, TOP, true);
    expect(fake.captures).toBe(0);
  });
});

describe("the active tab must not change around the capture", () => {
  beforeEach(async () => {
    await report(fake, 0, TOP);
  });

  it("another tab in front before capture: no screenshot is taken", async () => {
    fake.active = [{ id: 9, url: "https://bank.example/" }];
    await ask(fake, 0, TOP, true);
    expect(fake.captures).toBe(0);
    expect(fake.offscreen[0]!.screenshot).toBeUndefined();
  });

  it("the user switches tabs during the capture: the screenshot is thrown away", async () => {
    fake.active = [
      { id: 7, url: TOP },
      { id: 9, url: "https://bank.example/" },
    ];
    await ask(fake, 0, TOP, true);
    expect(fake.captures).toBe(1);
    expect(fake.offscreen[0]!.screenshot).toBeUndefined();
  });

  it("the same tab navigates during the capture: the screenshot is thrown away", async () => {
    fake.active = [
      { id: 7, url: TOP },
      { id: 7, url: "https://shop.example/account" },
    ];
    await ask(fake, 0, TOP, true);
    expect(fake.offscreen[0]!.screenshot).toBeUndefined();
  });
});

describe("get-tab-state is for the popup only", () => {
  const popup: chrome.runtime.MessageSender = { id: EXT_ID, url: `${EXT}popup.html` };

  it("the popup gets the tab's state", async () => {
    await report(fake, 0, TOP);
    const state = await send(fake, { type: "get-tab-state", tabId: 7 }, popup);
    expect(state).toMatchObject({ host: "shop.example", isPrivate: false });
  });

  it("a content script is refused, even with the popup's URL", async () => {
    const r = await send(fake, { type: "get-tab-state", tabId: 7 }, { ...popup, tab: tab() });
    expect(r).toBe("not-handled");
    expect(fake.tabsGet).not.toHaveBeenCalled();
  });

  it.each([
    { id: EXT_ID, url: `${EXT}offscreen.html` },
    { id: "other-extension", url: `chrome-extension://other-extension/popup.html` },
    { id: EXT_ID },
  ])("other senders are refused (%o)", async (sender) => {
    const r = await send(fake, { type: "get-tab-state", tabId: 7 }, sender as chrome.runtime.MessageSender);
    expect(r).toBe("not-handled");
    expect(fake.tabsGet).not.toHaveBeenCalled();
  });
});
