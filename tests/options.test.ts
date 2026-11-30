import { describe, expect, it } from "vitest";
import { DEFAULT_GLOBAL_SETTINGS } from "../src/shared/contracts";
import {
  LOG_SHOWN,
  canDownload,
  downloadText,
  inlineIcon,
  keptSites,
  logCountLine,
  logRowParts,
  logSummary,
  modelMessage,
  nameStats,
  namingOn,
  nextFocusIndex,
  percent,
  readSettings,
  readable,
  shownLog,
  typedNames,
  unkeep,
  withSetting,
} from "../src/options/logic";

describe("options lists", () => {
  it("keptSites lists only hosts kept on this computer, A to Z", () => {
    const all = {
      "site:shop.example": { enabled: true, keepOnDevice: true },
      "site:bank.example": { enabled: false, keepOnDevice: true },
      "site:news.example": { enabled: true, keepOnDevice: false },
      "c:abc": { label: "Search", source: "user", ts: 1 },
      settings: { cloudAllowed: true },
    };
    expect(keptSites(all)).toEqual(["bank.example", "shop.example"]);
    expect(keptSites({})).toEqual([]);
  });

  it("typedNames keeps user names that are not marked wrong, newest first, with the site when known", () => {
    const all = {
      "c:1": { label: "Add to bag", source: "user", ts: 10, host: "shop.example" },
      "c:2": { label: "Close", source: "user", ts: 30 },
      "c:3": { label: "Menu", source: "device", ts: 40 },
      "c:4": { label: "Bad", source: "user", ts: 50, wrong: true },
      "site:x": { label: "Not a cache entry", source: "user", ts: 60 },
    };
    expect(typedNames(all)).toEqual([
      { key: "c:2", label: "Close", ts: 30 },
      { key: "c:1", label: "Add to bag", ts: 10, host: "shop.example" },
    ]);
  });

  it("shownLog keeps the newest entries in stored order and drops broken ones", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ ts: 100 - i, host: `h${i}`, request: "{}", response: "{}" }));
    const { total, entries } = shownLog([...many, null, { host: "no-ts" }]);
    expect(total).toBe(60);
    expect(entries).toHaveLength(LOG_SHOWN);
    expect(entries[0]?.host).toBe("h0");
    expect(shownLog(undefined)).toEqual({ total: 0, entries: [] });
  });

  it("logCountLine says how many and in what order", () => {
    expect(logCountLine(3)).toBe("3 requests, newest first.");
    expect(logCountLine(1)).toBe("1 request.");
    expect(logCountLine(120)).toBe("120 requests. The newest 50 are shown, newest first.");
  });

  it("nextFocusIndex lands on the next row, then the one above, then the heading", () => {
    expect(nextFocusIndex(0, 2)).toBe(0);
    expect(nextFocusIndex(2, 2)).toBe(1);
    expect(nextFocusIndex(0, 0)).toBe(-1);
  });
});

describe("options writes keep other fields", () => {
  it("withSetting changes one field and keeps the rest, unknown fields included", () => {
    const stored = { cloudAllowed: false, showTags: true, suggestedInName: false, enabled: false, futureField: 7 };
    expect(withSetting(stored, "showTags", false)).toEqual({ ...stored, showTags: false });
    // Nothing stored yet: the shared defaults (whatever fields they hold) plus the one change.
    expect(withSetting(undefined, "cloudAllowed", false)).toEqual({ ...DEFAULT_GLOBAL_SETTINGS, cloudAllowed: false });
  });

  it("naming is on unless enabled is exactly false", () => {
    expect(namingOn(readSettings(undefined))).toBe(true);
    expect(namingOn(readSettings({ enabled: true }))).toBe(true);
    expect(namingOn(readSettings({ enabled: false }))).toBe(false);
  });

  it("unkeep stops keeping the site and leaves enabled alone", () => {
    expect(unkeep({ enabled: false, keepOnDevice: true })).toEqual({ enabled: false, keepOnDevice: false });
    expect(unkeep(undefined)).toEqual({ enabled: true, keepOnDevice: false });
  });
});

describe("options copy", () => {
  it("downloadText says whole percents only, clamped", () => {
    expect(downloadText(0.4321)).toBe("Downloading, 43%. You can close this tab; the download keeps going.");
    expect(percent(0.999)).toBe(99);
    expect(percent(1.5)).toBe(100);
    expect(percent(Number.NaN)).toBe(0);
  });

  it("modelMessage gives each model state its sentence, and the button only when a download can start", () => {
    expect(modelMessage("available")).toBe("Ready. Names are made on this computer first.");
    expect(modelMessage("downloadable")).toContain("one-time download of about 2 GB");
    expect(modelMessage("unknown")).toBe(modelMessage("unavailable"));
    expect(modelMessage("unavailable")).toMatch(/^This computer can't run Chrome's built-in AI\./);
    expect(modelMessage("failed")).toBe("The download didn't finish. Check your connection and free disk space, then try again.");
    expect(canDownload("downloadable")).toBe(true);
    expect(canDownload("failed")).toBe(true);
    expect(canDownload("available")).toBe(false);
    expect(canDownload("downloading")).toBe(false);
  });

  it("no sentence on the page says device or uses an em dash", () => {
    const all = (["available", "downloadable", "downloading", "unavailable", "failed"] as const).map(modelMessage).join(" ");
    expect(all).not.toMatch(/device|—/i);
  });

  it("readable indents JSON and leaves other text alone", () => {
    expect(readable('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(readable("not json")).toBe("not json");
  });

  it("inlineIcon makes a hidden 20px icon from a Lucide file", () => {
    const svg = inlineIcon('<!-- @license -->\n<svg\n  class="lucide lucide-x"\n  width="24"><path d="M1 1"/></svg>');
    expect(svg.startsWith('<svg class="icon icon-20" aria-hidden="true" focusable="false"')).toBe(true);
    expect(svg).not.toContain("lucide-x");
    expect(svg).not.toContain("license");
  });
});

describe("hero counts and cloud log rows", () => {
  it("nameStats counts remembered names by where they were made, skipping wrong ones", () => {
    const all = {
      "c:1": { label: "Search", source: "rule", ts: 1 },
      "c:2": { label: "Open cart", source: "device", ts: 2 },
      "c:3": { label: "Play video", source: "cloud", ts: 3 },
      "c:4": { label: "Close", source: "user", ts: 4 },
      "c:5": { label: "Menu", source: "device", ts: 5, wrong: true },
      "c:6": { label: "", source: "device", ts: 6 },
      "site:x.example": { label: "nope", source: "device" },
    };
    expect(nameStats(all)).toEqual({ local: 2, cloud: 1, typed: 1 });
    expect(nameStats({})).toEqual({ local: 0, cloud: 0, typed: 0 });
  });

  it("logSummary reads the first name, how many more, and the confidence", () => {
    const one = JSON.stringify({ labels: [{ id: "a", label: "Open cart", confidence: "high" }] });
    expect(logSummary(one)).toEqual({ name: "Open cart", confidence: "high confidence" });
    const three = JSON.stringify({ labels: [{ id: "a", label: "Like" , confidence: "medium" }, { id: "b", label: "Share" }, { id: "c", label: "" }, { id: "d", label: "Save" }] });
    expect(logSummary(three)).toEqual({ name: "Like and 2 more", confidence: "medium confidence" });
    expect(logSummary("not json")).toEqual({ name: "No name came back" });
    expect(logSummary(JSON.stringify({ labels: [] }))).toEqual({ name: "No name came back" });
  });

  it("logRowParts gives name, site, confidence and time in order", () => {
    const entry = { ts: 0, host: "shop.example", request: "Site: shop.example", response: JSON.stringify({ labels: [{ id: "a", label: "Open cart", confidence: "high" }] }) };
    expect(logRowParts(entry, "9:00 AM")).toEqual(["Open cart", "shop.example", "high confidence", "9:00 AM"]);
    expect(logRowParts({ ...entry, response: "" }, "9:00 AM")).toEqual(["No name came back", "shop.example", "9:00 AM"]);
  });
});
