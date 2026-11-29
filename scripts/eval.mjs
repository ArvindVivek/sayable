// Bundles eval/cli.ts for Node and runs it. Offline: no network, no model, no keys.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outfile = join(root, "node_modules", ".cache", "sayable-eval.mjs");

await build({
  entryPoints: [join(root, "eval", "cli.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  external: ["jsdom"],
  logLevel: "warning",
});
process.argv[2] = root;
await import(outfile);
