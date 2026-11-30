// Builds the two UI bundles:
//   <dist>/options.js           the options page (src/options/options.ts)
//   test-site/assets/site.js    the page script for the landing page and the demo sites (src/site/site.ts):
//                               the "Try Sayable on this page" switch, the on-screen tags, the hero transcript
//
// scripts/build.mjs calls buildUi() with its own esbuild settings. To rebuild just these after a normal
// build, run this file directly:
//   node tools/ui/build-ui.mjs            both
//   node tools/ui/build-ui.mjs site       only site.js
//   node tools/ui/build-ui.mjs options    only options.js
// SAYABLE_OUT_DIR picks another dist folder (it must exist) and SAYABLE_SITE_OUT another site.js path.
//
// site.js is committed, so Hosting can serve test-site/ from a fresh clone. It is a plain page script with
// no Firebase code and no token: tests/site.test.ts checks that it never makes a network request.
import { build } from "esbuild";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** The settings both bundles share when this file runs on its own. Mirrors `common` in scripts/build.mjs. */
const standalone = { bundle: true, target: "chrome120", sourcemap: false, logLevel: "warning", loader: { ".svg": "text" } };

export async function buildUi({ root = join(here, "../.."), dist = process.env.SAYABLE_OUT_DIR || join(root, "dist"), common = standalone, only = "" } = {}) {
  const jobs = [];
  const site = join(root, "src/site/site.ts");
  if (only !== "options" && existsSync(site)) {
    const out = process.env.SAYABLE_SITE_OUT || join(root, "test-site/assets/site.js");
    jobs.push(
      build({
        ...common,
        // A page on the open web: always built like a release, whatever the mode.
        sourcemap: false,
        minify: true,
        plugins: [],
        define: {},
        entryPoints: [site],
        outfile: out,
        format: "iife",
        write: false,
      }).then((result) => {
        // The file is committed and read by tests, so it is only touched when its content changes.
        const text = result.outputFiles[0].text;
        if (!existsSync(out) || readFileSync(out, "utf8") !== text) writeFileSync(out, text);
      }),
    );
  }
  const options = join(root, "src/options/options.ts");
  if (only !== "site" && existsSync(options) && existsSync(dist)) {
    jobs.push(build({ ...common, entryPoints: [options], outfile: join(dist, "options.js"), format: "esm" }));
  }
  await Promise.all(jobs);
  return jobs.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const built = await buildUi({ only: process.argv[2] || "" });
  console.log(`Built ${built} UI bundle(s)`);
}
