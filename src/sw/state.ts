// Pure service-worker logic, kept apart from the chrome.* wiring so it can be unit tested.

import { classifyPage, stricter, type PrivacyVerdict } from "../rules/privacy";
import {
  CLOUD_LOG_MAX,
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

export const emptyCounts = (): Record<LabelSource, number> => ({ rule: 0, device: 0, cloud: 0, cache: 0, user: 0 });

export function hostOf(url: string | undefined): string {
  try {
    return url ? new URL(url).hostname : "";
  } catch {
    return "";
  }
}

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

/**
 * The service worker never trusts the content script's privacy flags: a request is private if either
 * side says so, and the cloud is allowed only if both sides allow it.
 */
export function enforceRequest(req: LabelRequest, known: PageVerdict | undefined): LabelRequest {
  const isPrivate = req.isPrivate || (known ? known.isPrivate : true);
  const cloudAllowed = !isPrivate && req.cloudAllowed && (known ? known.cloudAllowed : false);
  return { ...req, isPrivate, cloudAllowed };
}

export interface TabRecord {
  host: string;
  privacy: PrivacyVerdict;
  /** Counts per frame id, summed for the popup. */
  frames: Record<string, { counts: Record<LabelSource, number>; unnamed: number }>;
  lastModelSource: "device" | "cloud" | "none";
}

export const newTab = (host: string): TabRecord => ({
  host,
  privacy: { isPrivate: false, reason: "" },
  frames: {},
  lastModelSource: "none",
});

/** The tab is shown as private if any of its frames is private. */
export function recordFrame(tab: TabRecord, privacy: PrivacyVerdict): TabRecord {
  return { ...tab, privacy: stricter(tab.privacy, privacy) };
}

export function recordCounts(tab: TabRecord, frameId: number, counts: Record<LabelSource, number>, unnamed: number): TabRecord {
  return { ...tab, frames: { ...tab.frames, [String(frameId)]: { counts, unnamed } } };
}

export function recordResponse(tab: TabRecord, res: LabelResponse): TabRecord {
  const sources = res.labels.map((l) => l.source);
  const last = sources.includes("cloud") ? "cloud" : sources.includes("device") ? "device" : tab.lastModelSource;
  return { ...tab, lastModelSource: last };
}

export function tabState(tab: TabRecord): TabState {
  const counts = emptyCounts();
  let unnamed = 0;
  for (const f of Object.values(tab.frames)) {
    for (const k of Object.keys(counts) as LabelSource[]) counts[k] += f.counts[k] ?? 0;
    unnamed += f.unnamed;
  }
  return {
    host: tab.host,
    isPrivate: tab.privacy.isPrivate,
    privateReason: tab.privacy.reason,
    counts,
    unnamed,
    lastModelSource: tab.lastModelSource,
    deviceStatus: "unknown",
  };
}

/** Newest first, capped at CLOUD_LOG_MAX. */
export function appendCloudLog(log: CloudLogEntry[], entry: CloudLogEntry): CloudLogEntry[] {
  return [entry, ...log].slice(0, CLOUD_LOG_MAX);
}
