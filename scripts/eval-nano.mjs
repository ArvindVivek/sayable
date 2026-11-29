// Bundles the live Gemini Nano eval (eval/nano/) and runs it. Needs branded Chrome with the on-device model
// and SAYABLE_NANO_PROFILE (see eval/nano/cli.ts). On-device only: the harness always gets the example
// Firebase config (null), so no request can go to the cloud.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cache = join(root, "node_modules", ".cache");
const harness = join(cache, "sayable-nano-harness.js");
const cli = join(cache, "sayable-nano-cli.mjs");

const noFirebaseConfig = {
  name: "no-firebase-config",
  setup(b) {
    b.onResolve({ filter: /^#firebase-config$/ }, () => ({ path: join(root, "src/offscreen/firebase-config.example.ts") }));
  },
};

await build({
  entryPoints: [join(root, "eval", "nano", "harness.ts")],
  outfile: harness,
  bundle: true,
  platform: "browser",
  format: "iife",
  define: { __APPCHECK_DEBUG_TOKEN__: '""' },
  plugins: [noFirebaseConfig],
  logLevel: "warning",
});
await build({
  entryPoints: [join(root, "eval", "nano", "cli.ts")],
  outfile: cli,
  bundle: true,
  platform: "node",
  format: "esm",
  external: ["playwright", "jsdom"],
  logLevel: "warning",
});
process.argv[2] = root;
process.argv[3] = harness;
await import(cli);
