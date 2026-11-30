// The extension (static/) and the landing page (test-site/assets/) are served from different places, so the
// shared stylesheet, the fonts and the logo exist twice. These tests keep the two copies the same file.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(root, p));

const PAIRS: Array<[string, string]> = [
  ["static/sayable.css", "test-site/assets/sayable.css"],
  ["static/fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2", "test-site/assets/fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2"],
  ["static/fonts/atkinson-hyperlegible-mono-latin-wght-normal.woff2", "test-site/assets/fonts/atkinson-hyperlegible-mono-latin-wght-normal.woff2"],
  ["static/icons/logo.svg", "test-site/assets/logo.svg"],
];

describe("shared UI assets", () => {
  it.each(PAIRS)("%s and %s are the same file", (a, b) => {
    expect(read(b).equals(read(a))).toBe(true);
  });

  it("bundles both fonts as woff2 and asks no third party for one", () => {
    const css = read("static/sayable.css").toString("utf8");
    for (const [font] of PAIRS.slice(1, 3)) {
      expect(read(font).subarray(0, 4).toString("latin1")).toBe("wOF2");
      expect(css).toContain(`url("${font.replace("static/", "")}")`);
    }
    expect(css).not.toMatch(/https?:\/\//);
  });

  it("has an icon for every size the manifest names, and an options page", () => {
    const manifest = JSON.parse(read("static/manifest.json").toString("utf8")) as {
      icons: Record<string, string>;
      options_ui?: { page: string; open_in_tab: boolean };
    };
    expect(Object.keys(manifest.icons)).toEqual(["16", "32", "48", "128"]);
    for (const file of Object.values(manifest.icons)) expect(existsSync(join(root, "static", file))).toBe(true);
    expect(manifest.options_ui).toEqual({ page: "options.html", open_in_tab: true });
    expect(existsSync(join(root, "static/options.html"))).toBe(true);
  });

  it("gives every color token a dark value and a higher-contrast value", () => {
    const css = read("static/sayable.css").toString("utf8");
    const dark = css.slice(css.indexOf("prefers-color-scheme: dark"), css.indexOf("prefers-contrast: more"));
    for (const token of ["--paper", "--wash", "--ink", "--ink2", "--edge", "--link", "--alert", "--rule"]) expect(dark).toContain(`${token}:`);
    const more = css.slice(css.indexOf("prefers-contrast: more"), css.indexOf("/* ---", css.indexOf("prefers-contrast: more")));
    for (const token of ["--ink2", "--edge", "--rule"]) expect(more).toContain(`${token}: var(--ink)`);
  });
});
