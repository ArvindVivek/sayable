import { describe, expect, it } from "vitest";
import {
  appendCloudLog,
  emptyCounts,
  enforceRequest,
  frameVerdict,
  newTab,
  pageVerdict,
  recordCounts,
  recordFrame,
  recordResponse,
  tabState,
} from "../src/sw/state";
import { DEFAULT_GLOBAL_SETTINGS, DEFAULT_SITE_SETTINGS, RC_DEFAULTS, type LabelRequest } from "../src/shared/contracts";

const site = DEFAULT_SITE_SETTINGS;
const facts = (over: Partial<Parameters<typeof frameVerdict>[0]> = {}) => ({
  frameUrl: "https://shop.example/p/1",
  topUrl: "https://shop.example/p/1",
  isTop: true,
  domPrivate: false,
  domReason: "",
  incognito: false,
  ...over,
});

describe("frame verdicts", () => {
  it("public shop page is public and may use the cloud", () => {
    const v = pageVerdict(frameVerdict(facts(), site, site, RC_DEFAULTS), DEFAULT_GLOBAL_SETTINGS, RC_DEFAULTS);
    expect(v.isPrivate).toBe(false);
    expect(v.cloudAllowed).toBe(true);
  });

  it("an iframe on a bank page is private even if the iframe host is public", () => {
    const v = frameVerdict(facts({ isTop: false, frameUrl: "https://widgets.example/x", topUrl: "https://www.chase.com/" }), site, site, RC_DEFAULTS);
    expect(v.isPrivate).toBe(true);
  });

  it("a payment iframe on a public page is private", () => {
    const v = frameVerdict(facts({ isTop: false, frameUrl: "https://js.stripe.com/v3/" }), site, site, RC_DEFAULTS);
    expect(v.isPrivate).toBe(true);
  });

  it("incognito and keep-on-device are private", () => {
    expect(frameVerdict(facts({ incognito: true }), site, site, RC_DEFAULTS).isPrivate).toBe(true);
    expect(frameVerdict(facts(), { enabled: true, keepOnDevice: true }, site, RC_DEFAULTS).isPrivate).toBe(true);
  });

  it("Remote Config extra hosts and the cloud kill switch apply", () => {
    const rc = { ...RC_DEFAULTS, extra_private_hosts: ["shop.example"] };
    expect(frameVerdict(facts(), site, site, rc).isPrivate).toBe(true);
    const off = pageVerdict({ isPrivate: false, reason: "" }, DEFAULT_GLOBAL_SETTINGS, { ...RC_DEFAULTS, cloud_enabled: false });
    expect(off.cloudAllowed).toBe(false);
  });

  it("the user's cloud switch turns the cloud off everywhere", () => {
    const v = pageVerdict({ isPrivate: false, reason: "" }, { ...DEFAULT_GLOBAL_SETTINGS, cloudAllowed: false }, RC_DEFAULTS);
    expect(v.cloudAllowed).toBe(false);
  });
});

describe("enforceRequest never trusts the page", () => {
  const req = (isPrivate: boolean, cloudAllowed: boolean): LabelRequest => ({ host: "h", pageTitle: "", isPrivate, cloudAllowed, controls: [] });
  const known = (isPrivate: boolean) => ({ isPrivate, reason: "", cloudAllowed: !isPrivate, minConfidence: "medium" as const, batchSize: 8, promptVersion: "p1" });

  it("a page claiming public on a private frame stays private", () => {
    expect(enforceRequest(req(false, true), known(true))).toMatchObject({ isPrivate: true, cloudAllowed: false });
  });
  it("an unknown frame is treated as private", () => {
    expect(enforceRequest(req(false, true), undefined)).toMatchObject({ isPrivate: true, cloudAllowed: false });
  });
  it("a public frame keeps its request", () => {
    expect(enforceRequest(req(false, true), known(false))).toMatchObject({ isPrivate: false, cloudAllowed: true });
  });
});

describe("tab records", () => {
  it("sums counts over frames and remembers the last model source", () => {
    let t = newTab("shop.example");
    t = recordCounts(t, 0, { ...emptyCounts(), rule: 3, device: 1 }, 1);
    t = recordCounts(t, 7, { ...emptyCounts(), cloud: 2 }, 0);
    t = recordCounts(t, 0, { ...emptyCounts(), rule: 4, device: 1 }, 2);
    t = recordResponse(t, { labels: [{ id: "c1", label: "x", confidence: "high", source: "cloud" }] });
    t = recordResponse(t, { labels: [] });
    const s = tabState(t);
    expect(s.counts).toMatchObject({ rule: 4, device: 1, cloud: 2 });
    expect(s.unnamed).toBe(2);
    expect(s.lastModelSource).toBe("cloud");
  });

  it("a tab is private if any frame is private", () => {
    let t = newTab("shop.example");
    t = recordFrame(t, { isPrivate: true, reason: "payment" });
    t = recordFrame(t, { isPrivate: false, reason: "" });
    expect(tabState(t).isPrivate).toBe(true);
  });

  it("the cloud log keeps the newest 200", () => {
    let log: ReturnType<typeof appendCloudLog> = [];
    for (let i = 0; i < 205; i++) log = appendCloudLog(log, { ts: i, host: "h", request: "q", response: "a" });
    expect(log.length).toBe(200);
    expect(log[0]!.ts).toBe(204);
  });
});
