// Builds the unpacked extension into dist/. Load dist/ with chrome://extensions > "Load unpacked".
//
// `npm run build` is the release build: no sourcemaps, and it refuses to run if an App Check debug token
// is set anywhere, so a token can never ship. `npm run build:dev` (or SAYABLE_DEV=1) is the only build
// that inlines the token, for local testing against a real Firebase project.
//
// `npm run build:judge` (--judge) is a release build for the hackathon judges: no sourcemaps, but it inlines
// SAYABLE_JUDGE_DEBUG_TOKEN from .env.local, a separate App Check debug token made only for judging (revoke it
// in the Firebase console when judging ends). It writes judge/sayable-judge/ and judge/sayable-judge.zip, both
// git-ignored. Never publish the zip.
import { spawnSync } from "node:child_process";
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildUi } from "../tools/ui/build-ui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dev = process.argv.includes("--dev") || process.env.SAYABLE_DEV === "1";
const judge = !dev && process.argv.includes("--judge");
// SAYABLE_OUT_DIR (and SAYABLE_JUDGE_ZIP) let the build test write somewhere else.
const dist = process.env.SAYABLE_OUT_DIR || join(root, judge ? "judge/sayable-judge" : "dist");
const judgeZip = process.env.SAYABLE_JUDGE_ZIP || join(root, "judge/sayable-judge.zip");
const tryitOut = process.env.SAYABLE_TRYIT_OUT || join(root, "test-site/tryit.js");

// The real Firebase web config is git-ignored. Without it the build uses the example file,
// which exports null, and the extension runs rules + on-device only (no cloud step).
const realConfig = join(root, "src/offscreen/firebase-config.ts");
const exampleConfig = join(root, "src/offscreen/firebase-config.example.ts");
const firebaseConfigPlugin = {
  name: "firebase-config",
  setup(b) {
    b.onResolve({ filter: /^#firebase-config$/ }, () => ({
      path: existsSync(realConfig) ? realConfig : exampleConfig,
    }));
  },
};

// App Check debug token comes from .env.local (git-ignored), never from the repo.
function readEnvLocal() {
  // The build test sets SAYABLE_IGNORE_ENV_LOCAL so a developer's own token cannot change its result.
  if (process.env.SAYABLE_IGNORE_ENV_LOCAL === "1") return {};
  // SAYABLE_ENV_LOCAL lets the build test point at its own file.
  const file = process.env.SAYABLE_ENV_LOCAL || join(root, ".env.local");
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}
const env = readEnvLocal();
// .env.local is the developer's dev-token store, so only a dev build reads the token from it. A release build
// ignores it (and checks below that its value never reaches dist/), but refuses a token passed explicitly.
const localToken = (env.SAYABLE_APPCHECK_DEBUG_TOKEN || "").trim();
const explicitToken = (process.env.SAYABLE_APPCHECK_DEBUG_TOKEN || "").trim();
// The judge token lives only in .env.local; it is never read from the environment, so a CI or shell variable
// cannot slip one into a build.
const judgeToken = (env.SAYABLE_JUDGE_DEBUG_TOKEN || "").trim();
const debugToken = dev ? explicitToken || localToken : judge ? judgeToken : "";

if (explicitToken && !dev) {
  console.error(
    "Refusing to build: an App Check debug token is set (SAYABLE_APPCHECK_DEBUG_TOKEN). " +
      "A release build must never carry it. Use `npm run build:dev` for local testing, or unset it.",
  );
  process.exit(1);
}
if (judge && !judgeToken) {
  console.error("Refusing to build the judge build: SAYABLE_JUDGE_DEBUG_TOKEN is not set in .env.local.");
  process.exit(1);
}
if (judge && judgeToken === localToken) {
  console.error("Refusing to build the judge build: the judge token must not be the same as the dev token.");
  process.exit(1);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const common = {
  bundle: true,
  target: "chrome120",
  // Sourcemaps only in dev builds: a release ships the code it runs and nothing else.
  sourcemap: dev,
  logLevel: "warning",
  plugins: [firebaseConfigPlugin],
  loader: { ".svg": "text" },
  define: {
    __APPCHECK_DEBUG_TOKEN__: JSON.stringify(debugToken),
  },
};

await Promise.all([
  // Content scripts cannot be ES modules, so this one is an IIFE.
  build({ ...common, entryPoints: [join(root, "src/content/content.ts")], outfile: join(dist, "content.js"), format: "iife" }),
  build({ ...common, entryPoints: [join(root, "src/sw.ts")], outfile: join(dist, "sw.js"), format: "esm" }),
  build({ ...common, entryPoints: [join(root, "src/offscreen/offscreen.ts")], outfile: join(dist, "offscreen.js"), format: "esm" }),
  build({ ...common, entryPoints: [join(root, "src/popup/popup.ts")], outfile: join(dist, "popup.js"), format: "esm" }),
  // Try it, for the hosted demo pages (git-ignored, published with Hosting). It is a web page script, so it is
  // always built like a release, whatever the mode: no sourcemap and never a debug token, not even in dev.
  build({
    ...common,
    sourcemap: false,
    define: { __APPCHECK_DEBUG_TOKEN__: JSON.stringify("") },
    entryPoints: [join(root, "src/tryit/tryit.ts")],
    outfile: tryitOut,
    format: "esm",
    minify: true,
  }),
]);
// The options page (dist/options.js) and the landing page's script (test-site/assets/site.js).
await buildUi({ root, dist, common });

cpSync(join(root, "static"), dist, { recursive: true });

// Release check: no sourcemaps and no debug token anywhere in the output.
if (!dev) {
  const problems = [];
  for (const name of readdirSync(dist, { recursive: true })) {
    const file = join(dist, String(name));
    if (/\.map$/.test(file)) problems.push(`${name}: sourcemap`);
    if (!/\.(js|html|json)$/.test(file)) continue;
    const text = readFileSync(file, "utf8");
    if (/sourceMappingURL=/.test(text)) problems.push(`${name}: sourcemap link`);
    if (!judge && /FIREBASE_APPCHECK_DEBUG_TOKEN\s*=\s*["'`][^"'`]+/.test(text)) problems.push(`${name}: inlined debug token`);
    if (localToken && text.includes(localToken)) problems.push(`${name}: the .env.local debug token`);
    if (!judge && judgeToken && text.includes(judgeToken)) problems.push(`${name}: the judge debug token`);
  }
  if (problems.length) {
    console.error(`Release build check failed:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
}
{
  // The Try it bundle is published on the open web: it must never carry any token.
  const text = readFileSync(tryitOut, "utf8");
  const leaked = [localToken, judgeToken, explicitToken].some((t) => t && text.includes(t));
  if (leaked || /FIREBASE_APPCHECK_DEBUG_TOKEN\s*=\s*["'`][^"'`]+/.test(text) || /sourceMappingURL=/.test(text)) {
    console.error(`Build check failed: ${tryitOut} carries a debug token or a sourcemap link`);
    process.exit(1);
  }
}

if (judge) {
  writeFileSync(join(dist, "README.txt"), judgeReadme());
  rmSync(judgeZip, { force: true });
  mkdirSync(dirname(judgeZip), { recursive: true });
  const z = spawnSync("zip", ["-qr", judgeZip, "."], { cwd: dist, encoding: "utf8" });
  if (z.status !== 0) {
    console.error(`Could not write ${judgeZip}: ${z.stderr || z.error}`);
    process.exit(1);
  }
  console.log(`Wrote the judge build to ${judgeZip}`);
}
console.log(`Built ${dev ? "a dev build" : judge ? "the judge build" : "a release build"} ${existsSync(realConfig) ? "with" : "without"} a Firebase config into ${dist}`);

// A function declaration, so it is hoisted and the judge step above can call it.
function judgeReadme() {
  return `Sayable: judge build

This is the release build of Sayable with one addition: it carries an App Check debug token made only for
judging, so the cloud step (Gemini through Firebase AI Logic) works in an unpacked extension. The token is
revocable and will be revoked when judging ends. Please do not share it or this zip.

To try it:
1. Unzip this folder.
2. Open chrome://extensions, turn on Developer mode, click "Load unpacked", and pick the unzipped folder.
3. Open https://sayable-hybrid.web.app/shop.html. Icon-only buttons get names you can say, for example
   "Click Add to bag". Names from Gemini in the cloud show in the toolbar popup.

Private pages (password or card fields, and sites like banks) never reach the cloud: they get rules and
on-device Gemini Nano only.
`;
}
