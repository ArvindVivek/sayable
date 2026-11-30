// "Try it, no install" (src/tryit/tryit.ts): the naming engine in the page, with the ladder mocked.
import { JSDOM } from "jsdom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ai = vi.hoisted(() => ({
  labelBatch: vi.fn(),
  loadRemoteConfigValues: vi.fn(),
  voteShared: vi.fn(async () => true),
  setAppCheckInstaller: vi.fn(),
  useSharedStore: vi.fn(),
  installDebugAppCheck: vi.fn(),
  initializeAppCheck: vi.fn(),
}));

vi.mock("../src/offscreen/ai", () => ({
  installDebugAppCheck: ai.installDebugAppCheck,
  isCloudConfigured: () => true,
  labelBatch: ai.labelBatch,
  loadRemoteConfigValues: ai.loadRemoteConfigValues,
  setAppCheckInstaller: ai.setAppCheckInstaller,
  useSharedStore: ai.useSharedStore,
  voteShared: ai.voteShared,
}));
vi.mock("firebase/auth", () => ({ getAuth: vi.fn(), signInAnonymously: vi.fn() }));
vi.mock("firebase/app-check", () => ({
  initializeAppCheck: ai.initializeAppCheck,
  ReCaptchaEnterpriseProvider: class {
    constructor(readonly key: string) {}
  },
}));

import { RC_DEFAULTS, type LabelRequest } from "../src/shared/contracts";
import { appCheckFor, createTryIt, RECAPTCHA_SITE_KEY, type TryItStatus } from "../src/tryit/tryit";

const HOSTED = "https://sayable-hybrid.web.app";
const SHOP = `<h1>Trail Runner 2 Jacket</h1><button class="mystery" id="b1"><svg><path d="M1 1"/></svg></button>`;
const BANK = `<form><input type="password" name="pw"></form><button class="mystery" id="b1"><svg><path d="M1 1"/></svg></button>`;

function page(html: string, url = `${HOSTED}/shop.html`) {
  const dom = new JSDOM(`<!doctype html><title>Demo</title><body>${html}</body>`, { url });
  const win = dom.window as unknown as Window;
  const events: TryItStatus[] = [];
  win.addEventListener("sayable-tryit", (e) => events.push((e as CustomEvent<TryItStatus>).detail));
  return { win, doc: win.document, events, tryit: createTryIt(win, { checkLayout: false }) };
}

const requests = () => ai.labelBatch.mock.calls.map((c) => c[0] as LabelRequest);
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.clearAllMocks();
  ai.loadRemoteConfigValues.mockResolvedValue({ ...RC_DEFAULTS });
  ai.labelBatch.mockImplementation(async (req: LabelRequest) => ({
    labels: req.controls.map((c) => ({ id: c.id, label: "Add to bag", confidence: "high", source: req.cloudAllowed ? "cloud" : "device" })),
  }));
});

describe("Try it in the page", () => {
  it("names a public page with the cloud allowed, keyed to the page's own origin", async () => {
    const { doc, events, tryit } = page(SHOP);
    await tryit.start();
    expect(tryit.running).toBe(true);
    expect(ai.loadRemoteConfigValues).toHaveBeenCalledTimes(1);
    expect(requests()).toHaveLength(1);
    expect(requests()[0]).toMatchObject({ isPrivate: false, cloudAllowed: true, origin: HOSTED });
    expect(doc.getElementById("b1")!.getAttribute("aria-label")).toBe("Add to bag");
    expect(events.map((e) => e.state)).toEqual(expect.arrayContaining(["loading", "on"]));
    expect(events.at(-1)!.counts.cloud).toBe(1);
  });

  it("keeps a private page on the device and never even fetches Remote Config for it", async () => {
    const { events, tryit } = page(BANK);
    await tryit.start();
    expect(ai.loadRemoteConfigValues).not.toHaveBeenCalled();
    expect(requests()[0]).toMatchObject({ isPrivate: true, cloudAllowed: false });
    expect(events.at(-1)!.privateReason).not.toBe("");
  });

  it("treats localhost as private too", async () => {
    const { tryit } = page(SHOP, "http://localhost:8080/shop.html");
    await tryit.start();
    expect(ai.loadRemoteConfigValues).not.toHaveBeenCalled();
    expect(requests()[0]).toMatchObject({ isPrivate: true, cloudAllowed: false });
  });

  it("turns private for good when a password field shows up later", async () => {
    const { doc, tryit } = page(SHOP);
    await tryit.start();
    doc.body.insertAdjacentHTML("beforeend", `<input type="password"><button class="other" id="b2"><svg><circle r="2"/></svg></button>`);
    await new Promise((r) => setTimeout(r, 400)); // the Namer's debounce
    await settle();
    expect(requests().at(-1)).toMatchObject({ isPrivate: true, cloudAllowed: false });
  });

  it("stop removes every name right away and reports off", async () => {
    const { doc, events, tryit } = page(SHOP);
    await tryit.start();
    tryit.stop();
    expect(tryit.running).toBe(false);
    expect(doc.getElementById("b1")!.hasAttribute("aria-label")).toBe(false);
    expect(events.at(-1)!.state).toBe("off");
  });

  it("reports an error state, not a broken page, when the ladder setup fails", async () => {
    ai.loadRemoteConfigValues.mockRejectedValueOnce(new Error("offline"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { events, tryit } = page(SHOP);
    await tryit.start();
    expect(events.at(-1)!.state).toBe("error");
    expect(tryit.running).toBe(false);
    warn.mockRestore();
  });
});

describe("App Check for the page", () => {
  it("uses reCAPTCHA Enterprise on the hosted origin and the debug provider elsewhere", () => {
    const app = { name: "sayable-cloud" } as never;
    appCheckFor("sayable-hybrid.web.app")(app);
    expect(ai.initializeAppCheck).toHaveBeenCalledTimes(1);
    const opts = ai.initializeAppCheck.mock.calls[0]![1] as { provider: { key: string } };
    expect(opts.provider.key).toBe(RECAPTCHA_SITE_KEY);
    expect(appCheckFor("sayable-hybrid.firebaseapp.com")).not.toBe(ai.installDebugAppCheck);
    expect(appCheckFor("localhost")).toBe(ai.installDebugAppCheck);
    expect(appCheckFor("evil-sayable-hybrid.web.app.example")).toBe(ai.installDebugAppCheck);
  });
});
