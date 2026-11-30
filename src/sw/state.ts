// Pure service-worker logic, kept apart from the chrome.* wiring so it can be unit tested.

import { classifyPage, PUBLIC, stricter, type PrivacyVerdict } from "../rules/privacy";
import {
  CLOUD_LOG_MAX,
  DEFAULT_GLOBAL_SETTINGS,
  RC_DEFAULTS,
  type CloudLogEntry,
  type GlobalSettings,
  type LabelRequest,
  type LabelResponse,
  type LabelSource,
  type PageVerdict,
  type RemoteConfigValues,
  type SiteSettings,
  type TabState,
} from "../shared/contracts";

export const emptyCounts = (): Record<LabelSource, number> => ({ rule: 0, device: 0, cloud: 0, cache: 0, user: 0, shared: 0 });

export function hostOf(url: string | undefined): string {
  try {
    return url ? new URL(url).hostname : "";
  } catch {
    return "";
  }
}

/** The origin of a frame URL ("https://shop.example"), or "" for anything that is not http(s). */
export function originOf(url: string | undefined): string {
  try {
    const u = new URL(url ?? "");
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : "";
  } catch {
    return "";
  }
}

/** A shared-cache vote needs a known frame that is public with the cloud allowed. Unknown counts as private. */
export const voteAllowed = (known: PageVerdict | undefined): boolean => !!known && !known.isPrivate && known.cloudAllowed;

export interface FrameFacts {
  frameUrl: string;
  topUrl: string;
  isTop: boolean;
  domPrivate: boolean;
  domReason: string;
  incognito: boolean;
}

/** A frame is private if it or the page it sits in is private (a bank page with a public iframe stays private). */
export function frameVerdict(f: FrameFacts, site: SiteSettings, topSite: SiteSettings, rc: RemoteConfigValues): PrivacyVerdict {
  const dom: PrivacyVerdict = { isPrivate: f.domPrivate, reason: f.domReason };
  const own = classifyPage({ url: f.frameUrl, dom, keepOnDevice: site.keepOnDevice, incognito: f.incognito, extraHosts: rc.extra_private_hosts });
  if (f.isTop) return own;
  const top = classifyPage({
    url: f.topUrl,
    dom: { isPrivate: false, reason: "" },
    keepOnDevice: topSite.keepOnDevice,
    incognito: f.incognito,
    extraHosts: rc.extra_private_hosts,
  });
  return stricter(own, top);
}

export function pageVerdict(privacy: PrivacyVerdict, settings: GlobalSettings, rc: RemoteConfigValues): PageVerdict {
  return {
    isPrivate: privacy.isPrivate,
    reason: privacy.reason,
    cloudAllowed: !privacy.isPrivate && settings.cloudAllowed && rc.cloud_enabled,
    minConfidence: rc.min_inject_confidence,
    batchSize: rc.batch_size,
    promptVersion: rc.prompt_version,
  };
}

/** A page's identity for privacy records: the URL without its fragment. */
export function pageKey(url: string | undefined): string {
  return (url ?? "").split("#")[0]!;
}

/** What the service worker remembers about one frame, for the page it was showing. */
export interface FrameRecord {
  url: string;
  /** Sticky: once a frame's page showed a private signal, it stays private until the frame navigates. */
  dom: PrivacyVerdict;
  verdict: PageVerdict;
}

/** The record only counts if it is for the page the frame shows now. */
export function currentRecord(rec: FrameRecord | undefined, frameUrl: string | undefined): FrameRecord | undefined {
  return rec && rec.url === pageKey(frameUrl) ? rec : undefined;
}

/** A late private signal from the frame: it can only make the record stricter. */
export function markPrivate(rec: FrameRecord | undefined, frameUrl: string, reason: string): FrameRecord {
  const signal: PrivacyVerdict = { isPrivate: true, reason };
  const cur = currentRecord(rec, frameUrl);
  const base = cur?.verdict ?? pageVerdict(signal, DEFAULT_GLOBAL_SETTINGS, RC_DEFAULTS);
  return {
    url: pageKey(frameUrl),
    dom: stricter(cur?.dom ?? PUBLIC, signal),
    verdict: { ...base, isPrivate: true, reason: base.isPrivate ? base.reason : reason, cloudAllowed: false },
  };
}

/**
 * The service worker never trusts the privacy flags on a request: its own record of the frame decides,
 * and a frame it has no current record for is private. A request's flags can only make it stricter.
 */
export function enforceRequest(req: LabelRequest, known: PageVerdict | undefined): LabelRequest {
  const isPrivate = (known ? known.isPrivate : true) || req.isPrivate === true;
  const cloudAllowed = !isPrivate && (known ? known.cloudAllowed : false) && req.cloudAllowed === true;
  return { ...req, isPrivate, cloudAllowed };
}

/**
 * A screenshot shows every frame in the viewport, so its crops may go to the cloud only when every
 * frame in the tab has a current, public, cloud-allowed record. Any unknown frame counts as private.
 */
export function wholeTabPublic(
  frames: ReadonlyArray<{ frameId: number; url: string }> | null | undefined,
  records: ReadonlyMap<number, FrameRecord | undefined>,
): boolean {
  if (!frames || frames.length === 0) return false;
  return frames.every((f) => {
    const rec = currentRecord(records.get(f.frameId), f.url);
    return !!rec && !rec.verdict.isPrivate && rec.verdict.cloudAllowed;
  });
}

export interface TabRecord {
  /** pageKey() of the top-level page. A new page starts a new record. */
  url: string;
  host: string;
  privacy: PrivacyVerdict;
  /** Counts per frame id, summed for the popup. */
  frames: Record<string, { counts: Record<LabelSource, number>; unnamed: number; pending: number }>;
  lastModelSource: "device" | "cloud" | "none";
}

export const newTab = (url: string): TabRecord => ({
  url: pageKey(url),
  host: hostOf(url),
  privacy: { isPrivate: false, reason: "" },
  frames: {},
  lastModelSource: "none",
});

/** The tab is shown as private if any of its frames is private. */
export function recordFrame(tab: TabRecord, privacy: PrivacyVerdict): TabRecord {
  return { ...tab, privacy: stricter(tab.privacy, privacy) };
}

export function recordCounts(
  tab: TabRecord,
  frameId: number,
  counts: Record<LabelSource, number>,
  unnamed: number,
  pending: number,
): TabRecord {
  return { ...tab, frames: { ...tab.frames, [String(frameId)]: { counts, unnamed, pending } } };
}

export function recordResponse(tab: TabRecord, res: LabelResponse): TabRecord {
  const sources = res.labels.map((l) => l.source);
  const last = sources.includes("cloud") ? "cloud" : sources.includes("device") ? "device" : tab.lastModelSource;
  return { ...tab, lastModelSource: last };
}

export function tabState(tab: TabRecord): TabState {
  const counts = emptyCounts();
  let unnamed = 0;
  let pending = 0;
  for (const f of Object.values(tab.frames)) {
    for (const k of Object.keys(counts) as LabelSource[]) counts[k] += f.counts[k] ?? 0;
    unnamed += f.unnamed;
    // Records saved before `pending` existed have none.
    pending += f.pending ?? 0;
  }
  return {
    host: tab.host,
    isPrivate: tab.privacy.isPrivate,
    privateReason: tab.privacy.reason,
    counts,
    unnamed,
    pending,
    lastModelSource: tab.lastModelSource,
    deviceStatus: "unknown",
  };
}

/** Newest first, capped at CLOUD_LOG_MAX. */
export function appendCloudLog(log: CloudLogEntry[], entry: CloudLogEntry): CloudLogEntry[] {
  return [entry, ...log].slice(0, CLOUD_LOG_MAX);
}
