import { describe, expect, it } from "vitest";
import { DEFAULT_GLOBAL_SETTINGS, DEFAULT_SITE_SETTINGS, type LabelSource } from "../src/shared/contracts";
import {
  SOURCE_LABELS,
  SOURCE_ORDER,
  WRONG_NAME_HINT,
  framesLine,
  inlineIcon,
  nameCount,
  namesInFrames,
  needsSetup,
  onEverywhere,
  pageInfo,
  parseNames,
  readGlobal,
  readSite,
  sourceGroups,
  statusView,
  tickValue,
  totalNamed,
  whereView,
  withoutName,
  wrongNameLabel,
  type NameEntry,
  type PopupInput,
} from "../src/popup/view";

const counts = (over: Partial<Record<LabelSource, number>> = {}): Record<LabelSource, number> => ({
  rule: 0,
  device: 0,
  cloud: 0,
  cache: 0,
  user: 0,
  shared: 0,
  ...over,
});

function input(
  over: Partial<Record<LabelSource, number>> = {},
  more: Partial<PopupInput> & { unnamed?: number; pending?: number; isPrivate?: boolean; privateReason?: string } = {},
): PopupInput {
  const { unnamed = 0, pending = 0, isPrivate = false, privateReason = "", ...rest } = more;
  return {
    supported: true,
    failed: false,
    state: { counts: counts(over), unnamed, pending, isPrivate, privateReason },
    site: DEFAULT_SITE_SETTINGS,
    settings: DEFAULT_GLOBAL_SETTINGS,
    ...rest,
  };
}

describe("the status sentence", () => {
  it("says how many controls were named", () => {
    const v = statusView(input({ rule: 4, device: 2, cloud: 1 }));
    expect(v.kind).toBe("named");
    expect(v.text).toBe("7 controls named on this page.");
    expect(v.parts).toEqual([7, " controls named on this page."]);
    expect(v.detail).toBe("");
    expect(v.action).toBe("");
  });

  it("adds how many still have no name", () => {
    const v = statusView(input({ rule: 4, device: 3 }, { unnamed: 2 }));
    expect(v.text).toBe("7 controls named on this page. 2 still have no name.");
    expect(v.parts).toEqual([7, " controls named on this page.", " ", 2, " still have no name."]);
  });

  it("uses the singular for one control and for one without a name", () => {
    expect(statusView(input({ user: 1 })).text).toBe("1 control named on this page.");
    expect(statusView(input({ rule: 1 }, { unnamed: 1 })).text).toBe("1 control named on this page. 1 still has no name.");
    expect(statusView(input({ rule: 3 }, { unnamed: 1 })).text).toBe("3 controls named on this page. 1 still has no name.");
  });

  it("counts every source, shared names too", () => {
    expect(statusView(input({ rule: 1, device: 1, cloud: 1, cache: 1, user: 1, shared: 2 })).text).toBe("7 controls named on this page.");
  });

  it("says so when the page needed nothing", () => {
    const v = statusView(input());
    expect(v.kind).toBe("clear");
    expect(v.text).toBe("Every button and link on this page already has a name.");
    expect(v.parts).toEqual([v.text]);
  });

  it("never says the page is all named while controls are still being named", () => {
    const v = statusView(input({}, { pending: 3 }));
    expect(v.kind).toBe("working");
    expect(v.text).toBe("3 controls being named…");
    expect(v.parts).toEqual([3, " controls being named…"]);
    expect(v.detail).toBe("");
    expect(statusView(input({}, { pending: 1 })).text).toBe("1 control being named…");
    // Pending wins over "still have no name" too: those are not final yet.
    expect(statusView(input({}, { pending: 2, unnamed: 1 })).kind).toBe("working");
  });

  it("keeps the named sentence and adds a quiet line while more are being named", () => {
    const v = statusView(input({ rule: 4 }, { pending: 2, unnamed: 1 }));
    expect(v.kind).toBe("named");
    expect(v.text).toBe("4 controls named on this page. 1 still has no name.");
    expect(v.detail).toBe("Still naming 2…");
    expect(statusView(input({ rule: 4 })).detail).toBe("");
  });

  it("says how many have no name when none could be named", () => {
    expect(statusView(input({}, { unnamed: 2 })).text).toBe("2 controls on this page still have no name.");
    expect(statusView(input({}, { unnamed: 1 })).text).toBe("1 control on this page still has no name.");
    expect(statusView(input({}, { unnamed: 2 })).kind).toBe("unnamed-only");
  });

  it("says Sayable is off on this site, and how to turn it on", () => {
    const v = statusView(input({ rule: 7 }, { site: { enabled: false, keepOnDevice: false } }));
    expect(v.kind).toBe("off-site");
    expect(v.text).toBe("Sayable is off on this site.");
    expect(v.detail).toBe("Turn on “Name controls on this site” below to start.");
    expect(v.action).toBe("");
  });

  it("says Sayable is off for every site, with the Open settings button", () => {
    const v = statusView(input({ rule: 7 }, { settings: { ...DEFAULT_GLOBAL_SETTINGS, enabled: false } }));
    expect(v.kind).toBe("off-all");
    expect(v.text).toBe("Sayable is off for every site.");
    expect(v.action).toBe("open-settings");
    // Off everywhere wins over off on this site.
    const both = statusView(input({}, { site: { enabled: false, keepOnDevice: false }, settings: { ...DEFAULT_GLOBAL_SETTINGS, enabled: false } }));
    expect(both.kind).toBe("off-all");
  });

  it("treats settings saved before the every-site switch existed as on", () => {
    const old = { cloudAllowed: true, showTags: false, suggestedInName: false };
    expect(statusView(input({ rule: 2 }, { settings: old })).text).toBe("2 controls named on this page.");
  });

  it("explains a page Chrome keeps extensions out of", () => {
    const v = statusView({ ...input(), supported: false, state: null });
    expect(v.kind).toBe("blocked");
    expect(v.text).toBe("Sayable can't run on this page.");
    expect(v.detail).toBe("Chrome doesn't let extensions change its own pages or the Web Store.");
    // Blocked wins over every switch: turning Sayable on would not help here.
    expect(statusView({ ...input(), supported: false, settings: { ...DEFAULT_GLOBAL_SETTINGS, enabled: false } }).kind).toBe("blocked");
  });

  it("says it could not load when loading failed or the state never came", () => {
    const text = "Sayable couldn't load. Close this window and open it again.";
    expect(statusView({ ...input(), failed: true }).text).toBe(text);
    expect(statusView({ ...input(), state: null }).text).toBe(text);
    expect(statusView({ ...input(), state: null }).kind).toBe("error");
  });

  it("ignores counts that are missing, negative or not numbers", () => {
    const broken = { rule: 2, device: -3, cloud: Number.NaN } as Record<LabelSource, number>;
    expect(totalNamed(broken)).toBe(2);
    expect(totalNamed(undefined)).toBe(0);
    expect(statusView({ ...input(), state: { counts: broken, unnamed: -1, pending: -2, isPrivate: false, privateReason: "" } }).text).toBe(
      "2 controls named on this page.",
    );
  });

  it("never says device, local or a vendor name", () => {
    const all = [
      statusView(input({ rule: 1 })),
      statusView(input()),
      statusView(input({}, { unnamed: 3 })),
      statusView(input({}, { site: { enabled: false, keepOnDevice: false } })),
      statusView(input({}, { settings: { ...DEFAULT_GLOBAL_SETTINGS, enabled: false } })),
      statusView({ ...input(), supported: false }),
      statusView({ ...input(), failed: true }),
    ];
    for (const v of all) expect(`${v.text} ${v.detail}`).not.toMatch(/device|local|gemini|nano|firebase/i);
  });
});

describe("the where line", () => {
  it("made on this computer", () => {
    const w = whereView(input({ rule: 3, device: 4 }));
    expect(w).toEqual({ kind: "device", icon: "cpu", text: "All names were made on this computer.", link: null, reason: "" });
    expect(whereView(input({ device: 1 }))?.text).toBe("The name was made on this computer.");
    // Remembered and typed names were made here too.
    expect(whereView(input({ cache: 2, user: 1 }))?.kind).toBe("device");
  });

  it("some came from Google's cloud, with the link to what was sent", () => {
    const w = whereView(input({ rule: 3, device: 2, cloud: 2 }));
    expect(w?.kind).toBe("cloud");
    expect(w?.icon).toBe("cloud");
    expect(w?.text).toBe("2 names came from Google's cloud.");
    expect(w?.link).toEqual({ text: "See what was sent", href: "options.html#sent" });
    expect(whereView(input({ cloud: 1 }))?.text).toBe("1 name came from Google's cloud.");
  });

  it("built-in rules only", () => {
    const w = whereView(input({ rule: 5 }));
    expect(w).toEqual({ kind: "rules", icon: "list-checks", text: "All names came from built-in rules. No AI was needed.", link: null, reason: "" });
    expect(whereView(input({ rule: 1 }))?.text).toBe("The name came from built-in rules. No AI was needed.");
  });

  it("a private page gets the lock line and the reason", () => {
    const w = whereView(input({ rule: 2, device: 1 }, { isPrivate: true, privateReason: " This page has a password field. " }));
    expect(w).toEqual({
      kind: "private",
      icon: "lock",
      text: "Private page. Nothing from this page leaves this computer.",
      link: null,
      reason: "This page has a password field.",
    });
    // Private wins even with nothing named.
    expect(whereView(input({}, { isPrivate: true }))?.kind).toBe("private");
  });

  it("names from other people are not called made on this computer", () => {
    const w = whereView(input({ rule: 2, shared: 3 }));
    expect(w?.kind).toBe("shared");
    expect(w?.icon).toBe("users");
    expect(w?.text).toBe("3 names came from other people on this site.");
    expect(whereView(input({ shared: 1 }))?.text).toBe("1 name came from other people on this site.");
    // The cloud line wins when both happened: it carries the link to what was sent.
    expect(whereView(input({ cloud: 1, shared: 3 }))?.kind).toBe("cloud");
  });

  it("says nothing was added when no name was", () => {
    expect(whereView(input())).toEqual({ kind: "none", icon: "check", text: "Nothing was added to this page.", link: null, reason: "" });
    expect(whereView(input({}, { unnamed: 2 }))?.kind).toBe("none");
  });

  it("is left out when Sayable is off, blocked or failed", () => {
    expect(whereView(input({ rule: 3 }, { site: { enabled: false, keepOnDevice: false } }))).toBeNull();
    expect(whereView(input({ rule: 3 }, { settings: { ...DEFAULT_GLOBAL_SETTINGS, enabled: false } }))).toBeNull();
    expect(whereView({ ...input({ rule: 3 }), supported: false })).toBeNull();
    expect(whereView({ ...input({ rule: 3 }), failed: true })).toBeNull();
    expect(whereView({ ...input(), state: null })).toBeNull();
  });

  it("never says device, local or a vendor other than Google's cloud", () => {
    const lines = [
      whereView(input({ device: 2 })),
      whereView(input({ cloud: 2 })),
      whereView(input({ rule: 2 })),
      whereView(input({ shared: 2 })),
      whereView(input()),
      whereView(input({}, { isPrivate: true })),
    ];
    for (const w of lines) expect(w?.text).not.toMatch(/device|local|gemini|nano|firebase/i);
  });
});

describe("where the names came from", () => {
  const LIST: NameEntry[] = [
    { id: "a", label: "Search", source: "rule" },
    { id: "b", label: "Open cart", source: "cloud" },
    { id: "c", label: "Close", source: "rule" },
    { id: "d", label: "Add to bag", source: "user" },
    { id: "e", label: "Next photo", source: "shared" },
  ];

  it("has one label per source, in plain words", () => {
    expect(SOURCE_ORDER).toEqual(["rule", "device", "cloud", "cache", "user", "shared"]);
    expect(SOURCE_ORDER.map((s) => SOURCE_LABELS[s])).toEqual([
      "Built-in rules",
      "AI on this computer",
      "Google's cloud",
      "Remembered from before",
      "Named by you",
      "Named by others on this site",
    ]);
  });

  it("lists only the sources that were used, in the fixed order", () => {
    const groups = sourceGroups(counts({ shared: 1, user: 1, cloud: 1, rule: 2 }), LIST);
    expect(groups.map((g) => g.source)).toEqual(["rule", "cloud", "user", "shared"]);
    expect(groups.map((g) => g.label)).toEqual(["Built-in rules", "Google's cloud", "Named by you", "Named by others on this site"]);
    expect(groups.map((g) => g.count)).toEqual([2, 1, 1, 1]);
    expect(groups[0]?.names.map((n) => n.label)).toEqual(["Search", "Close"]);
  });

  it("keeps the order when every source was used", () => {
    const groups = sourceGroups(counts({ shared: 6, user: 5, cache: 4, cloud: 3, device: 2, rule: 1 }), null);
    expect(groups.map((g) => g.source)).toEqual([...SOURCE_ORDER]);
    expect(groups.map((g) => g.count)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("gives no Wrong name button to names the user typed", () => {
    const groups = sourceGroups(counts({ rule: 2, cloud: 1, user: 1, shared: 1 }), LIST);
    expect(groups.find((g) => g.source === "user")?.canMarkWrong).toBe(false);
    expect(groups.filter((g) => g.source !== "user").every((g) => g.canMarkWrong)).toBe(true);
  });

  it("shows the counts with no rows when the page gave no list", () => {
    const groups = sourceGroups(counts({ rule: 3, device: 2 }), null);
    expect(groups.map((g) => [g.source, g.count, g.names.length])).toEqual([
      ["rule", 3, 0],
      ["device", 2, 0],
    ]);
    expect(namesInFrames(counts({ rule: 3, device: 2 }), null)).toBe(0);
  });

  it("never shows a count smaller than the rows under it", () => {
    const groups = sourceGroups(counts({ rule: 1 }), LIST);
    expect(groups.find((g) => g.source === "rule")?.count).toBe(2);
    expect(groups.find((g) => g.source === "cloud")?.count).toBe(1);
  });

  it("counts the names that are inside embedded frames", () => {
    // 10 counted, 5 listed in the top frame: 3 rule names, 1 device name and 1 cloud name are in frames.
    expect(namesInFrames(counts({ rule: 5, device: 1, cloud: 2, user: 1, shared: 1 }), LIST)).toBe(5);
    expect(namesInFrames(counts({ rule: 2, cloud: 1, user: 1, shared: 1 }), LIST)).toBe(0);
    expect(namesInFrames(counts({ rule: 5, cloud: 1, user: 1, shared: 1 }), LIST)).toBe(3);
    // A list longer than the counts (the page changed in between) is not a negative number.
    expect(namesInFrames(counts(), LIST)).toBe(0);
    expect(namesInFrames(counts({ rule: 4 }), [])).toBe(4);
  });

  it("words the embedded-frames line for one and for many", () => {
    expect(framesLine(3)).toBe("3 more are inside embedded frames.");
    expect(framesLine(1)).toBe("1 more is inside an embedded frame.");
    expect(framesLine(12)).toBe("12 more are inside embedded frames.");
  });

  it("names the Wrong name button after its row", () => {
    expect(wrongNameLabel("Search")).toBe("Wrong name: Search");
    expect(nameCount(1)).toBe("1 name");
    expect(nameCount(3)).toBe("3 names");
  });

  it("tells the user how to fix a name by hand", () => {
    expect(WRONG_NAME_HINT).toBe("To fix it now, move to that control on the page, press Alt+Shift+N and type the right name.");
  });

  it("removes a name and lowers its source's count", () => {
    const next = withoutName(counts({ rule: 2, cloud: 1, user: 1, shared: 1 }), LIST, "b");
    expect(next.counts.cloud).toBe(0);
    expect(next.counts.rule).toBe(2);
    expect(next.names?.map((n) => n.id)).toEqual(["a", "c", "d", "e"]);
    // An id that is not in the list changes nothing.
    const same = withoutName(counts({ rule: 2 }), LIST, "zz");
    expect(same.counts.rule).toBe(2);
    expect(same.names).toBe(LIST);
    expect(withoutName(counts({ rule: 2 }), null, "a").names).toBeNull();
  });

  it("reads the content script's reply and drops rows it cannot use", () => {
    expect(parseNames(undefined)).toBeNull();
    expect(parseNames({})).toBeNull();
    expect(parseNames({ names: "no" })).toBeNull();
    expect(parseNames({ names: [] })).toEqual([]);
    const got = parseNames({
      names: [
        { id: "a", label: " Search ", source: "rule" },
        { id: "", label: "No id", source: "rule" },
        { id: "b", label: "   ", source: "rule" },
        { id: "c", label: "Odd source", source: "magic" },
        { id: "d", label: "Next photo", source: "shared" },
        null,
        "text",
      ],
    });
    expect(got).toEqual([
      { id: "a", label: "Search", source: "rule" },
      { id: "d", label: "Next photo", source: "shared" },
    ]);
  });
});

describe("the page and the settings", () => {
  it("knows which pages Sayable can run on", () => {
    expect(pageInfo("https://shop.example/cart?x=1")).toEqual({ supported: true, host: "shop.example", siteHost: "shop.example" });
    expect(pageInfo("http://localhost:5173/")).toEqual({ supported: true, host: "localhost", siteHost: "localhost" });
    expect(pageInfo("file:///Users/me/page.html")).toEqual({ supported: true, host: "A file on this computer", siteHost: "" });
  });

  it("knows Chrome's own pages and the Web Store are blocked", () => {
    const blocked = { supported: false, host: "", siteHost: "" };
    expect(pageInfo("chrome://extensions")).toEqual(blocked);
    expect(pageInfo("chrome-extension://abc/options.html")).toEqual(blocked);
    expect(pageInfo("about:blank")).toEqual(blocked);
    expect(pageInfo("https://chromewebstore.google.com/detail/x")).toEqual(blocked);
    expect(pageInfo("https://chrome.google.com/webstore/detail/x")).toEqual(blocked);
    expect(pageInfo(undefined)).toEqual(blocked);
    expect(pageInfo("")).toEqual(blocked);
    // The rest of chrome.google.com is an ordinary site.
    expect(pageInfo("https://chrome.google.com/sync").supported).toBe(true);
  });

  it("fills in missing settings and keeps unknown fields", () => {
    expect(readGlobal(undefined)).toEqual(DEFAULT_GLOBAL_SETTINGS);
    expect(readGlobal({ showTags: true, future: 1 })).toEqual({ ...DEFAULT_GLOBAL_SETTINGS, showTags: true, future: 1 });
    expect(readSite(undefined)).toEqual(DEFAULT_SITE_SETTINGS);
    expect(readSite({ keepOnDevice: true })).toEqual({ enabled: true, keepOnDevice: true });
    expect(readSite("broken")).toEqual(DEFAULT_SITE_SETTINGS);
  });

  it("treats a missing every-site switch as on", () => {
    expect(onEverywhere({ cloudAllowed: true, showTags: false, suggestedInName: false })).toBe(true);
    expect(onEverywhere({ ...DEFAULT_GLOBAL_SETTINGS, enabled: false })).toBe(false);
  });

  it("shows the setup row only when the model can be downloaded", () => {
    expect(needsSetup("downloadable")).toBe(true);
    expect(needsSetup("downloading")).toBe(true);
    expect(needsSetup("available")).toBe(false);
    expect(needsSetup("unavailable")).toBe(false);
    expect(needsSetup("unknown")).toBe(false);
  });
});

describe("motion helpers", () => {
  it("counts from the start to the end and never past it", () => {
    expect(tickValue(0, 7, 0)).toBe(0);
    expect(tickValue(0, 7, 1)).toBe(7);
    expect(tickValue(0, 7, 2)).toBe(7);
    expect(tickValue(0, 7, -1)).toBe(0);
    const steps = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1].map((t) => tickValue(0, 120, t));
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    expect(steps.every((n) => Number.isInteger(n) && n >= 0 && n <= 120)).toBe(true);
    // Counting down after a name is removed.
    expect(tickValue(7, 6, 1)).toBe(6);
    expect(tickValue(7, 6, 0)).toBe(7);
  });

  it("turns a Lucide file into an inline icon screen readers skip", () => {
    const svg = '<!-- @license lucide-static -->\n<svg\n  class="lucide lucide-cpu"\n  width="24"\n>\n  <path d="M1 1" />\n</svg>\n';
    const out = inlineIcon(svg);
    expect(out.startsWith('<svg class="icon" aria-hidden="true" focusable="false"')).toBe(true);
    expect(out).not.toContain("lucide-cpu");
    expect(out).not.toContain("<!--");
  });
});
