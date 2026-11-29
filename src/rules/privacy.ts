// Sensitive-page rules. A private page gets on-device naming only: no cloud and no shared-cache
// reads or writes. When unsure, the page is private.

import SENSITIVE_HOSTS from "./sensitive-hosts.json";

export interface PrivacyVerdict {
  isPrivate: boolean;
  /** Plain-English reason shown in the popup, or "" for public pages. */
  reason: string;
}

export const PUBLIC: PrivacyVerdict = { isPrivate: false, reason: "" };

export const REASONS = {
  password: "This page has a password field.",
  payment: "This page asks for card or sign-in codes.",
  scheme: "This is not a normal web page.",
  local: "This is a local or internal address.",
  host: "This site is on the private list (banking, health, mail, or government).",
  user: "You chose to keep this site on your device.",
  incognito: "This is an incognito window.",
  unknown: "Sayable could not check this page, so it stays on your device.",
} as const;

const SENSITIVE_AUTOCOMPLETE = ["cc-number", "cc-csc", "cc-exp", "one-time-code", "current-password", "new-password"];

/** Rule 1: password fields and payment or one-time-code fields. */
export function domPrivacy(root: ParentNode): PrivacyVerdict {
  if (root.querySelector("input[type=password i]")) return { isPrivate: true, reason: REASONS.password };
  const fields = root.querySelectorAll("[autocomplete]");
  for (const f of Array.from(fields)) {
    const tokens = (f.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);
    if (tokens.some((t) => SENSITIVE_AUTOCOMPLETE.includes(t))) {
      const reason = tokens.some((t) => t.endsWith("password")) ? REASONS.password : REASONS.payment;
      return { isPrivate: true, reason };
    }
  }
  return PUBLIC;
}

/**
 * Any IP-literal host counts as private. Telling public from private addresses means covering
 * IPv4-mapped IPv6, link-local, unique-local, site-local, carrier-grade NAT and more, and a miss
 * fails open. Real public sites use names, so treating every literal as private costs nothing.
 * The URL parser has already turned forms like "0x7f.1" or "2130706433" into dotted IPv4, and
 * wraps IPv6 in brackets.
 */
function isIpLiteral(host: string): boolean {
  return host.startsWith("[") || host.includes(":") || /^\d+\.\d+\.\d+\.\d+$/.test(host);
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.toLowerCase().replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`);
}

const BUILT_IN = (SENSITIVE_HOSTS as string[]).map(globToRegExp);

/**
 * Lowercases and drops trailing dots: "LocalHost." and "bank.com." are the same hosts as
 * "localhost" and "bank.com", and must not slip past the suffix checks.
 */
export function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.+$/, "");
}

/** Rule 3: the built-in list plus Remote Config `extra_private_hosts`. */
export function hostIsSensitive(host: string, extraHosts: readonly string[] = []): boolean {
  const h = normalizeHost(host);
  return BUILT_IN.some((re) => re.test(h)) || extraHosts.map(globToRegExp).some((re) => re.test(h));
}

/** Rules 2 and 3: scheme, local or private hosts, and the sensitive-host list. */
export function urlPrivacy(rawUrl: string, extraHosts: readonly string[] = []): PrivacyVerdict {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { isPrivate: true, reason: REASONS.unknown };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { isPrivate: true, reason: REASONS.scheme };
  const host = normalizeHost(url.hostname);
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    isIpLiteral(host) ||
    !host.includes(".")
  ) {
    return { isPrivate: true, reason: REASONS.local };
  }
  if (hostIsSensitive(host, extraHosts)) return { isPrivate: true, reason: REASONS.host };
  return PUBLIC;
}

export interface PageFacts {
  url: string;
  /** The page's DOM verdict from the content script (rule 1). */
  dom: PrivacyVerdict;
  /** Rule 4: the user's "Keep this site on my device" switch. */
  keepOnDevice: boolean;
  /** Rule 5. */
  incognito: boolean;
  extraHosts?: readonly string[];
}

/** All five rules. Any one makes the page private. */
export function classifyPage(f: PageFacts): PrivacyVerdict {
  if (f.incognito) return { isPrivate: true, reason: REASONS.incognito };
  if (f.keepOnDevice) return { isPrivate: true, reason: REASONS.user };
  if (f.dom.isPrivate) return f.dom;
  return urlPrivacy(f.url, f.extraHosts);
}

/** A frame's privacy is the stricter of the frame and its top-level tab. */
export function stricter(a: PrivacyVerdict, b: PrivacyVerdict): PrivacyVerdict {
  if (a.isPrivate) return a;
  if (b.isPrivate) return b;
  return PUBLIC;
}
