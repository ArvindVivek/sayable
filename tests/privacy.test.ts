import { describe, expect, it } from "vitest";
import { classifyPage, domPrivacy, hostIsSensitive, PUBLIC, REASONS, stricter, urlPrivacy } from "../src/rules/privacy";

const dom = (html: string) => {
  document.body.innerHTML = html;
  return domPrivacy(document);
};

describe("rule 1: page contents", () => {
  it("a password field makes the page private", () => {
    expect(dom('<form><input type="password"></form>')).toEqual({ isPrivate: true, reason: REASONS.password });
  });
  it.each(["cc-number", "cc-csc", "cc-exp", "one-time-code", "current-password", "new-password", "billing cc-number"])(
    "autocomplete=%s makes the page private",
    (token) => {
      expect(dom(`<input autocomplete="${token}">`).isPrivate).toBe(true);
    },
  );
  it.each(["cc-name", "cc-given-name", "cc-exp-month", "cc-exp-year", "cc-type", "cc-additional-name", "shipping cc-csc"])(
    "any cc- token (%s) makes the page private",
    (token) => {
      expect(dom(`<input autocomplete="${token}">`)).toEqual({ isPrivate: true, reason: REASONS.payment });
    },
  );
  it("type=PASSWORD in any case is caught", () => {
    expect(dom('<input type=" PASSWORD ">')).toEqual({ isPrivate: true, reason: REASONS.password });
  });
  it("a password field inside nested open shadow roots is caught", () => {
    document.body.innerHTML = "<login-card></login-card>";
    const outer = document.querySelector("login-card")!.attachShadow({ mode: "open" });
    outer.innerHTML = "<div><pw-box></pw-box></div>";
    const inner = outer.querySelector("pw-box")!.attachShadow({ mode: "open" });
    inner.innerHTML = '<input type="password">';
    expect(domPrivacy(document)).toEqual({ isPrivate: true, reason: REASONS.password });
  });
  it("a card field inside a same-origin iframe is caught", () => {
    document.body.innerHTML = "<iframe></iframe>";
    const frameDoc = document.querySelector("iframe")!.contentDocument!;
    frameDoc.body.innerHTML = '<input autocomplete="cc-number">';
    expect(domPrivacy(document)).toEqual({ isPrivate: true, reason: REASONS.payment });
  });
  it("a shadow root inside a same-origin iframe is walked too", () => {
    document.body.innerHTML = "<iframe></iframe>";
    const frameDoc = document.querySelector("iframe")!.contentDocument!;
    frameDoc.body.innerHTML = "<x-pay></x-pay>";
    frameDoc.querySelector("x-pay")!.attachShadow({ mode: "open" }).innerHTML = '<input autocomplete="one-time-code">';
    expect(domPrivacy(document).isPrivate).toBe(true);
  });
  it("an added subtree can be checked on its own, root element included", () => {
    const el = document.createElement("input");
    el.type = "password";
    expect(domPrivacy(el as unknown as ParentNode).isPrivate).toBe(true);
  });
  it("ordinary fields stay public", () => {
    expect(dom('<input type="email" autocomplete="email"><input type="search">')).toEqual(PUBLIC);
  });
});

describe("rules 2 and 3: the address", () => {
  it.each([
    ["chrome://settings", REASONS.scheme],
    ["file:///Users/me/a.html", REASONS.scheme],
    ["http://localhost:8080/bank.html", REASONS.local],
    ["http://127.0.0.1/", REASONS.local],
    ["http://192.168.1.4/", REASONS.local],
    ["http://10.0.0.1/", REASONS.local],
    ["http://172.20.0.1/", REASONS.local],
    ["https://printer.local/", REASONS.local],
    ["https://wiki.corp.internal/", REASONS.local],
    ["http://intranet/", REASONS.local],
    ["https://www.chase.com/", REASONS.host],
    ["https://secure.mapleschoolbank.com/", REASONS.host],
    ["https://mychart.example.org/", REASONS.host],
    ["https://www.irs.gov/", REASONS.host],
    ["https://mail.google.com/mail/u/0", REASONS.host],
    ["https://docs.google.com/document/d/1", REASONS.host],
    ["not a url", REASONS.unknown],
  ])("%s is private", (url, reason) => {
    expect(urlPrivacy(url)).toEqual({ isPrivate: true, reason });
  });

  it.each(["https://www.bbc.com/news", "https://shop.example.com/", "https://developer.mozilla.org/en-US/"])("%s is public", (url) => {
    expect(urlPrivacy(url)).toEqual(PUBLIC);
  });

  it.each([
    ["http://localhost./", REASONS.local],
    ["http://LOCALHOST../", REASONS.local],
    ["https://intranet.local./", REASONS.local],
    ["https://wiki.corp.internal./", REASONS.local],
    ["http://intranet./", REASONS.local],
    ["https://www.chase.com./", REASONS.host],
  ])("trailing-dot host %s is still private", (url, reason) => {
    expect(urlPrivacy(url)).toEqual({ isPrivate: true, reason });
  });

  it.each([
    "http://[::1]/",
    "http://[::]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:7f00:1]/",
    "http://[::ffff:c0a8:0104]/",
    "http://[fe80::1]/",
    "http://[febf::1]/",
    "http://[fc00::1]/",
    "http://[fd12:3456::1]/",
    "http://[fec0::1]/",
    "http://[2001:db8::1]/",
    "http://100.64.0.1/",
    "http://100.127.255.254/",
    "http://8.8.8.8/",
    "http://0x7f.1/",
    "http://2130706433/",
    "http://127.1/",
    "http://127.0.0.1./",
  ])("IP-literal host %s is private", (url) => {
    expect(urlPrivacy(url)).toEqual({ isPrivate: true, reason: REASONS.local });
  });

  it("hostIsSensitive ignores trailing dots and case", () => {
    expect(hostIsSensitive("WWW.CHASE.COM.")).toBe(true);
    expect(hostIsSensitive("tax.example.com.", ["tax.*"])).toBe(true);
  });

  it("Remote Config extra_private_hosts adds hosts", () => {
    expect(hostIsSensitive("app.newbroker.io")).toBe(true);
    expect(hostIsSensitive("tax.example.com")).toBe(false);
    expect(hostIsSensitive("tax.example.com", ["tax.*"])).toBe(true);
  });
});

describe("rules 4 and 5, and combining", () => {
  const base = { url: "https://shop.example.com/", dom: PUBLIC, keepOnDevice: false, incognito: false };
  it("a public shop is public", () => expect(classifyPage(base)).toEqual(PUBLIC));
  it("the user's switch wins", () => expect(classifyPage({ ...base, keepOnDevice: true }).reason).toBe(REASONS.user));
  it("incognito is private", () => expect(classifyPage({ ...base, incognito: true }).reason).toBe(REASONS.incognito));
  it("a password field on a public host is private", () => {
    expect(classifyPage({ ...base, dom: { isPrivate: true, reason: REASONS.password } }).reason).toBe(REASONS.password);
  });
  it("a frame takes the stricter of itself and its tab", () => {
    const priv = { isPrivate: true, reason: REASONS.password };
    expect(stricter(PUBLIC, priv)).toBe(priv);
    expect(stricter(priv, PUBLIC)).toBe(priv);
    expect(stricter(PUBLIC, PUBLIC)).toEqual(PUBLIC);
  });
});
