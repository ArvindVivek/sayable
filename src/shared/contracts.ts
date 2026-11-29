// Frozen contracts shared by the content script, service worker, offscreen document, and popup.

export type Confidence = "high" | "medium" | "low";
export type LabelKind = "action" | "link" | "field" | "toggle" | "unknown";
/** Where a name came from. Shown as a badge and counted per page. */
export type LabelSource = "rule" | "device" | "cloud" | "cache" | "user";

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
  /** Base64 PNG crop for step 4, only when the control is in view. */
  pngBase64?: string;
}

/** A batch of up to `batch_size` controls sent to the offscreen document for steps 3-5. */
export interface LabelRequest {
  /** Hostname only. Never the path or query. */
  host: string;
  pageTitle: string;
  isPrivate: boolean;
  /** The user's "Ask Google's cloud for hard ones on public pages" switch. */
  cloudAllowed: boolean;
  controls: ControlContext[];
}

export interface LabelResponse {
  labels: LabelResult[];
  /** Set when the ladder stopped early, for example "device-not-ready" on a private page. */
  skipped?: string;
  /** Exact text of a cloud request and its answer, for the "Sent to Google's cloud" log. */
  cloudLog?: { request: string; response: string };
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

/** Messages. The `type` field is the router key. */
export type Message =
  | { type: "page-report"; host: string; isPrivate: boolean; privateReason: string; isTop: boolean }
  | { type: "label-request"; request: LabelRequest }
  | { type: "labels-applied"; counts: Partial<Record<LabelSource, number>>; unnamed: number }
  | { type: "offscreen-label"; request: LabelRequest }
  | { type: "device-status" }
  | { type: "get-tab-state"; tabId: number }
  | { type: "site-settings-changed"; host: string; settings: SiteSettings }
  | { type: "get-privacy"; host: string };

export const PROMPT_VERSION = RC_DEFAULTS.prompt_version;
