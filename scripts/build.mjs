// Builds the unpacked extension into dist/. Load dist/ with chrome://extensions > "Load unpacked".
//
// `npm run build` is the release build: no sourcemaps, and it refuses to run if an App Check debug token
// is set anywhere, so a token can never ship. `npm run build:dev` (or SAYABLE_DEV=1) is the only build
// that inlines the token, for local testing against a real Firebase project.
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// SAYABLE_OUT_DIR lets the build test write somewhere other than dist/.
const dist = process.env.SAYABLE_OUT_DIR || join(root, "dist");
const dev = process.argv.includes("--dev") || process.env.SAYABLE_DEV === "1";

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
const debugToken = dev ? explicitToken || localToken : "";

if (explicitToken && !dev) {
  console.error(
    "Refusing to build: an App Check debug token is set (SAYABLE_APPCHECK_DEBUG_TOKEN). " +
      "A release build must never carry it. Use `npm run build:dev` for local testing, or unset it.",
  );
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
    __APPCHECK_DEBUG_TOKEN__: JSON.stringify(dev ? debugToken : ""),
  },
};

await Promise.all([
  // Content scripts cannot be ES modules, so this one is an IIFE.
  build({ ...common, entryPoints: [join(root, "src/content/content.ts")], outfile: join(dist, "content.js"), format: "iife" }),
  build({ ...common, entryPoints: [join(root, "src/sw.ts")], outfile: join(dist, "sw.js"), format: "esm" }),
  build({ ...common, entryPoints: [join(root, "src/offscreen/offscreen.ts")], outfile: join(dist, "offscreen.js"), format: "esm" }),
  build({ ...common, entryPoints: [join(root, "src/popup/popup.ts")], outfile: join(dist, "popup.js"), format: "esm" }),
]);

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
    if (/FIREBASE_APPCHECK_DEBUG_TOKEN\s*=\s*["'`][^"'`]+/.test(text)) problems.push(`${name}: inlined debug token`);
    if (localToken && text.includes(localToken)) problems.push(`${name}: the .env.local debug token`);
  }
  if (problems.length) {
    console.error(`Release build check failed:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
}
console.log(`Built ${dev ? "a dev build" : "a release build"} ${existsSync(realConfig) ? "with" : "without"} a Firebase config into ${dist}`);
