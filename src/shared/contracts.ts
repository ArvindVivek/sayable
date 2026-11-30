// Frozen contracts shared by the content script, service worker, offscreen document, and popup.

export type Confidence = "high" | "medium" | "low";
export type LabelKind = "action" | "link" | "field" | "toggle" | "unknown";
/**
 * Where a name came from. Shown as a badge and counted per page. "shared" is the shared name cache in
 * Firestore (public pages only): a name another person's Nano or cloud call gave the same control.
 */
export type LabelSource = "rule" | "device" | "cloud" | "cache" | "user" | "shared";

/** One name the ladder produced for one control. */
export interface LabelResult {
  id: string;
  label: string;
  confidence: Confidence;
  kind?: LabelKind;
  source: LabelSource;
}

/** The trimmed, privacy-safe context for one control (about 300 tokens). Never holds input values or body text. */
export interface ControlContext {
  /** Short id used in the prompt, for example "c3". */
  id: string;
  /** The element's own tag with whitelisted attributes, each capped at 80 characters. */
  tag: string;
  iconKey: string;
  heading: string;
  /** Up to 3 nearby visible texts, 60 characters each. */
  nearbyText: string[];
  /** For example "3rd of 5 buttons in toolbar after 'Statements'". */
  position: string;
  formContext: string;
  /** Base64 PNG crop for step 4, only when the control is in view. Filled in by the service worker. */
  pngBase64?: string;
  /** Viewport rectangle in CSS pixels, top frame only, used to crop the PNG. Never sent to a model. */
  rect?: { x: number; y: number; width: number; height: number };
  /** The control's local cache signature (src/shared/cache.ts). Keys the shared cache; never sent to a model. */
  sig?: string;
}

/** A batch of up to `batch_size` controls sent to the offscreen document for steps 3-5. */
export interface LabelRequest {
  /** Hostname only. Never the path or query. */
  host: string;
  pageTitle: string;
  isPrivate: boolean;
  /** The user's "Ask Google's cloud for hard ones on public pages" switch. */
  cloudAllowed: boolean;
  /** devicePixelRatio, for cropping at full resolution. */
  dpr?: number;
  /**
   * The frame's origin, set by the service worker from the sender's URL (never by the page). Keys the
   * shared cache on public pages; never sent to a model.
   */
  origin?: string;
  controls: ControlContext[];
}

export interface LabelResponse {
  labels: LabelResult[];
  /** Set when the ladder stopped early, for example "device-not-ready" on a private page. */
  skipped?: string;
  /** Exact text of a cloud request and its answer, for the "Sent to Google's cloud" log. */
  cloudLog?: { request: string; response: string; inferenceSource?: string };
}

/**
 * One schema for both paths: on-device `responseConstraint` and cloud `responseJsonSchema`.
 * Enums instead of a number because a small model gives steadier enums than numbers.
 */
export const LABEL_SCHEMA = {
  type: "object",
  required: ["labels"],
  properties: {
    labels: {
      type: "array",
      maxItems: 8,
      items: {
        type: "object",
        required: ["id", "label", "confidence"],
        properties: {
          id: { type: "string", description: "control id from the prompt, e.g. c3" },
          label: {
            type: "string",
            maxLength: 40,
            description: "1-4 words; buttons start with a verb; links name the destination; empty if unknown",
          },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          kind: { type: "string", enum: ["action", "link", "field", "toggle", "unknown"] },
        },
      },
    },
  },
} as const;

/** Remote Config keys with in-code defaults. The extension works with these alone. */
export const RC_DEFAULTS = {
  cloud_enabled: true,
  cloud_model: "gemini-3.5-flash-lite",
  max_ladder_step: 5,
  batch_size: 8,
  min_inject_confidence: "medium" as Confidence,
  extra_private_hosts: [] as string[],
  shared_cache_enabled: true,
  prompt_version: "p1",
};
export type RemoteConfigValues = typeof RC_DEFAULTS;

/** Per-tab state the service worker keeps and the popup shows. */
export interface TabState {
  host: string;
  isPrivate: boolean;
  privateReason: string;
  counts: Record<LabelSource, number>;
  /** "No name found" controls: still low or empty after the last allowed step. */
  unnamed: number;
  /** Controls Sayable is still working on (waiting for the model), so the popup never says "all named" too early. */
  pending: number;
  /** Source of the most recent model answer, for the routing badge. */
  lastModelSource: "device" | "cloud" | "none";
  deviceStatus: DeviceStatus;
}

export type DeviceStatus = "available" | "downloadable" | "downloading" | "unavailable" | "unknown";

/** Per-site settings stored in chrome.storage.local under `site:<host>`. */
export interface SiteSettings {
  enabled: boolean;
  keepOnDevice: boolean;
}

export const DEFAULT_SITE_SETTINGS: SiteSettings = { enabled: true, keepOnDevice: false };
export const siteKey = (host: string): string => `site:${host}`;

/** Settings for every site, stored in chrome.storage.local under `settings`. */
export interface GlobalSettings {
  /** "Name controls on every site". Missing means on (settings saved before this switch existed). */
  enabled?: boolean;
  /** "Ask Google's cloud for hard ones on public pages". On by default and explained on first run. */
  cloudAllowed: boolean;
  /** "Show names on screen" tags for voice-control users. */
  showTags: boolean;
  /** Put "suggested" into the name itself instead of the description. */
  suggestedInName: boolean;
}
export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = { enabled: true, cloudAllowed: true, showTags: false, suggestedInName: false };
export const SETTINGS_KEY = "settings";
export const CLOUD_LOG_KEY = "cloudLog";
export const RC_KEY = "remoteConfig";
/** The "Sent to Google's cloud" log keeps this many entries. */
export const CLOUD_LOG_MAX = 200;

export interface CloudLogEntry {
  ts: number;
  host: string;
  request: string;
  response: string;
  /** What the SDK reported answered the request ("in_cloud" for step 5). */
  inferenceSource?: string;
}

/** What the service worker tells a frame after it reports in. */
export interface PageVerdict {
  isPrivate: boolean;
  reason: string;
  cloudAllowed: boolean;
  minConfidence: Confidence;
  batchSize: number;
  promptVersion: string;
}

/** Messages. The `type` field is the router key. */
export type Message =
  | { type: "page-report"; domPrivate: boolean; domReason: string }
  /** A private signal (for example a password field) appeared after load. The frame stays private until it navigates. */
  | { type: "privacy-signal"; reason: string }
  | { type: "label-request"; request: LabelRequest }
  | { type: "labels-applied"; counts: Record<LabelSource, number>; unnamed: number; pending: number }
  /** `screenshot` is a captureVisibleTab data URL; the offscreen document crops each control's `rect` from it. */
  /**
   * `enforcedBy` says the service worker applied its own privacy record to `request`. The offscreen
   * document treats a request without it as private (on-device only).
   */
  | { type: "offscreen-label"; target: "offscreen"; request: LabelRequest; screenshot?: string; enforcedBy?: "service-worker" }
  | { type: "offscreen-rc"; target: "offscreen" }
  | { type: "get-tab-state"; tabId: number }
  | { type: "rename-focused" }
  /** "Wrong" on a name in a public frame: one vote in the shared cache. The service worker adds the origin. */
  | { type: "shared-vote"; sig: string; field: "right" | "wrong" }
  | { type: "offscreen-vote"; target: "offscreen"; origin: string; sig: string; field: "right" | "wrong"; enforcedBy: "service-worker" };

export const PROMPT_VERSION = RC_DEFAULTS.prompt_version;
