// Builds the unpacked extension into dist/. Load dist/ with chrome://extensions > "Load unpacked".
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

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
  const file = join(root, ".env.local");
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}
const env = readEnvLocal();

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const common = {
  bundle: true,
  target: "chrome120",
  sourcemap: true,
  logLevel: "warning",
  plugins: [firebaseConfigPlugin],
  loader: { ".svg": "text" },
  define: {
    __APPCHECK_DEBUG_TOKEN__: JSON.stringify(env.SAYABLE_APPCHECK_DEBUG_TOKEN ?? ""),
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
console.log(`Built ${existsSync(realConfig) ? "with" : "without"} a Firebase config into dist/`);
