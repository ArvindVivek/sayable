// The release build never carries an App Check debug token or a sourcemap. Runs the real build script.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const script = join(root, "scripts/build.mjs");
const TOKEN = "0d4c1e2f-test-debug-token-5a6b";
const outs: string[] = [];

/** Runs the build into a fresh folder, with only the environment given (plus PATH). */
function runBuild(env: Record<string, string>, args: string[] = []) {
  const out = mkdtempSync(join(tmpdir(), "sayable-build-"));
  outs.push(out);
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", SAYABLE_OUT_DIR: out, SAYABLE_IGNORE_ENV_LOCAL: "1", ...env },
  });
  const files = r.status === 0 ? readdirSync(out, { recursive: true }).map(String) : [];
  const text = files.filter((f) => /\.(js|html|json)$/.test(f)).map((f) => readFileSync(join(out, f), "utf8")).join("\n");
  return { status: r.status, stderr: r.stderr, files, text };
}

afterAll(() => {
  for (const out of outs) rmSync(out, { recursive: true, force: true });
});

describe("release build", { timeout: 60_000 }, () => {
  it("fails when a debug token is set", () => {
    const r = runBuild({ SAYABLE_APPCHECK_DEBUG_TOKEN: TOKEN });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Refusing to build");
  });

  it("emits no sourcemaps and no debug token", () => {
    const r = runBuild({});
    expect(r.status).toBe(0);
    expect(r.files).toContain("offscreen.js");
    expect(r.files.filter((f) => f.endsWith(".map"))).toEqual([]);
    expect(r.text).not.toContain("sourceMappingURL=");
    expect(r.text).not.toMatch(/FIREBASE_APPCHECK_DEBUG_TOKEN\s*=\s*["'`][^"'`]+/);
  });

  it("ignores a token in .env.local: the release build succeeds and never contains it", () => {
    const dir = mkdtempSync(join(tmpdir(), "sayable-env-"));
    outs.push(dir);
    const file = join(dir, ".env.local");
    writeFileSync(file, `SAYABLE_APPCHECK_DEBUG_TOKEN=${TOKEN}\n`);
    const release = runBuild({ SAYABLE_IGNORE_ENV_LOCAL: "", SAYABLE_ENV_LOCAL: file });
    expect(release.status).toBe(0);
    expect(release.text).not.toContain(TOKEN);
    const devBuild = runBuild({ SAYABLE_IGNORE_ENV_LOCAL: "", SAYABLE_ENV_LOCAL: file }, ["--dev"]);
    expect(devBuild.text).toContain(TOKEN);
  });

  it("only the explicit dev build inlines the token (so the check above is meaningful)", () => {
    const viaFlag = runBuild({ SAYABLE_APPCHECK_DEBUG_TOKEN: TOKEN }, ["--dev"]);
    expect(viaFlag.status).toBe(0);
    expect(viaFlag.text).toContain(TOKEN);
    expect(viaFlag.files.some((f) => f.endsWith(".map"))).toBe(true);
    const viaEnv = runBuild({ SAYABLE_APPCHECK_DEBUG_TOKEN: TOKEN, SAYABLE_DEV: "1" });
    expect(viaEnv.text).toContain(TOKEN);
  });
});
