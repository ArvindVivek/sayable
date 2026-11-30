// Accessibility checks for the landing page and the three demo sites, in a real browser:
//
//   1. axe-core, every default rule.
//      index.html, switch on (light and dark): no violations at all.
//      index.html, switch off: only the six demo buttons fail, and only for having no name.
//      each demo page, switch off: only "no name" rules fail, only on controls listed in
//      test-site/answers.json, and never on the "Try Sayable on this page" switch.
//   2. The keyboard: Tab from the top of index.html reaches every control in page order, each one shows
//      a focus ring, and Space flips the switch.
//   3. The network: index.html asks no other site for anything, switch off or on.
//   4. Narrow screens: no sideways scrolling at 390px or at 320px (1280px zoomed to 400%).
//   5. Contrast, measured on the rendered pixels of index.html in light and dark: text on glass and on
//      the yellow wash is 4.5:1 or more against whatever is really behind it.
//
//   node tools/ui/site-axe.mjs [base-url]      (serve test-site first; default http://localhost:8741)
// Exits 1 when a check fails.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromiumPath } from "../../scripts/chromium.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const base = process.argv[2] || "http://localhost:8741";
const axePath = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const answerIds = new Set(JSON.parse(readFileSync(join(root, "test-site/answers.json"), "utf8")).controls.map((c) => c.id));
/** axe rules that mean "this control has no name". */
const NAME_RULES = new Set(["button-name", "link-name", "label", "select-name", "input-button-name", "aria-command-name", "aria-input-field-name", "aria-toggle-field-name", "image-alt", "input-image-alt"]);

const browser = await chromium.launch({ executablePath: chromiumPath() });
let failed = 0;
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failed++;
};

async function open(file, { scheme = "light", width = 1440, height = 900, on = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme });
  const page = await context.newPage();
  const external = [];
  page.on("request", (request) => {
    const url = request.url();
    if (!url.startsWith(base) && !url.startsWith("data:")) external.push(url);
  });
  await page.goto(`${base}/${file}`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  // The landing page opens with a short rise and fade; check the page once it has come to rest.
  await page.waitForTimeout(700);
  if (on) {
    await page.locator("#sayable-try").press("Space");
    await page.waitForFunction(() => document.getElementById("sayable-status")?.textContent?.startsWith("On."), null, { timeout: 15000 });
    await page.waitForTimeout(1500);
  }
  return { context, page, external };
}

/**
 * Runs axe with its default rules and returns [{ id, nodes: [{ target, id, hero, isSwitch }] }].
 * `id` is the failing element's id, or the id of the control it sits in: the store's "add to bag" button
 * holds an <img> with no alt, and axe reports the picture as well as the button.
 */
async function axe(page) {
  await page.addScriptTag({ path: axePath });
  return page.evaluate(async () => {
    const result = await window.axe.run(document);
    return result.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => {
        const el = document.querySelector(n.target[0]);
        const control = el?.closest("[id]:is(a, button, input, select, textarea, summary, [role], [onclick], [tabindex])");
        return { target: n.target.join(" "), id: el?.id || control?.id || "", hero: !!el?.closest("#sayable-demo"), isSwitch: el?.id === "sayable-try" };
      }),
    }));
  });
}
const describe = (violations) => violations.map((v) => `${v.id} x${v.nodes.length} [${v.nodes.map((n) => n.id || n.target).join(", ")}]`).join("; ") || "none";

// ------------------------------------------------------------------ 1. axe

for (const scheme of ["light", "dark"]) {
  const on = await open("index.html", { scheme, on: true });
  const onViolations = await axe(on.page);
  check(onViolations.length === 0, `index.html, switch on, ${scheme}: ${onViolations.length} violations (${describe(onViolations)})`);
  check(on.external.length === 0, `index.html, switch on, ${scheme}: ${on.external.length} requests to other sites ${on.external.join(" ")}`);
  await on.context.close();

  const off = await open("index.html", { scheme });
  const offViolations = await axe(off.page);
  const nodes = offViolations.flatMap((v) => v.nodes);
  const onlyNames = offViolations.every((v) => v.id === "button-name" || v.id === "link-name");
  check(onlyNames && nodes.length === 6 && nodes.every((n) => n.hero), `index.html, switch off, ${scheme}: only the six demo buttons have no name (${describe(offViolations)})`);
  check(off.external.length === 0, `index.html, switch off, ${scheme}: ${off.external.length} requests to other sites ${off.external.join(" ")}`);
  await off.context.close();
}

for (const file of ["bank.html", "shop.html", "form.html"]) {
  const { context, page } = await open(file);
  // The form demo adds its last controls a moment after load.
  await page.waitForTimeout(800);
  const violations = await axe(page);
  const nodes = violations.flatMap((v) => v.nodes);
  const onlyNames = violations.every((v) => NAME_RULES.has(v.id));
  const strangers = nodes.filter((n) => !answerIds.has(n.id));
  check(onlyNames, `${file}, switch off: only "no name" rules fail (${[...new Set(violations.map((v) => v.id))].join(", ") || "none"})`);
  check(strangers.length === 0, `${file}, switch off: all ${nodes.length} failing nodes are controls in answers.json${strangers.length ? `, except ${strangers.map((n) => n.target).join(", ")}` : ""}`);
  check(!nodes.some((n) => n.isSwitch), `${file}: the "Try Sayable on this page" switch is not among them`);
  await context.close();

  const on = await open(file, { on: true });
  const onViolations = await axe(on.page);
  console.log(`info ${file}, switch on (localhost, so built-in rules and on-device only): ${describe(onViolations)}`);
  await on.context.close();
}

// ------------------------------------------------------------- 2. keyboard

{
  const { context, page } = await open("index.html");
  const expected = await page.evaluate(() =>
    Array.from(document.querySelectorAll("a[href], button, input, select, textarea, [tabindex]"))
      .filter((el) => !el.disabled && el.getAttribute("tabindex") !== "-1")
      .map((el) => el.outerHTML.slice(0, 60)),
  );
  const stops = [];
  for (let i = 0; i < expected.length; i++) {
    await page.keyboard.press("Tab");
    stops.push(
      await page.evaluate(() => {
        const el = document.activeElement;
        const style = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        const ring = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2;
        const name = (el.getAttribute("aria-labelledby") ? document.getElementById(el.getAttribute("aria-labelledby"))?.textContent : el.textContent)?.trim().replace(/\s+/g, " ");
        return { html: el.outerHTML.slice(0, 60), label: `${el.tagName.toLowerCase()}${name ? ` "${name}"` : ""}`, ring, inView: box.top >= 0 && box.bottom <= innerHeight && box.width > 0, where: `top ${Math.round(box.top)} bottom ${Math.round(box.bottom)} of ${innerHeight}` };
      }),
    );
  }
  console.log(`info Tab order: ${stops.map((s) => s.label).join(" > ")}`);
  check(JSON.stringify(stops.map((s) => s.html)) === JSON.stringify(expected), `index.html: Tab reaches all ${expected.length} controls in page order`);
  check(stops.every((s) => s.ring), `index.html: every stop shows a focus ring${stops.some((s) => !s.ring) ? ` (missing on ${stops.filter((s) => !s.ring).map((s) => s.label).join(", ")})` : ""}`);
  check(stops.every((s) => s.inView), `index.html: every stop is scrolled into view when focused${stops.some((s) => !s.inView) ? ` (not in view: ${stops.filter((s) => !s.inView).map((s) => `${s.label} ${s.where}`).join(", ")})` : ""}`);

  const input = page.locator("#sayable-try");
  await input.focus();
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.getElementById("sayable-status")?.textContent?.startsWith("On."));
  const lines = await page.locator("#sayable-says li").allTextContents();
  check((await input.isChecked()) && lines.every((l) => /^\w+, button, suggested$/.test(l)), `index.html: Space turns the switch on (${lines.join(" | ")})`);
  await page.keyboard.press("Space");
  await page.waitForTimeout(300);
  const linesOff = await page.locator("#sayable-says li").allTextContents();
  const leftovers = await page.locator("[data-bn], sayable-tags").count();
  check(!(await input.isChecked()) && linesOff.every((l) => l === "button") && leftovers === 0, `index.html: Space turns it off again and nothing is left behind (${linesOff.join(" | ")})`);
  await context.close();
}

// ------------------------------------ 5. contrast, on the rendered pixels

// The landing page puts text on glass and on a yellow wash, which axe cannot judge. So measure it: the
// sample's text is made see-through, the box its text fills is photographed, and the sample's own text
// color is compared with every pixel that was behind it. The worst pixel must still give 4.5:1.
const SAMPLES = [
  ".brand", ".top-links a", "h1", ".lede", ".cta-note", ".btn-marker", ".btn-quiet",
  ".install-title", ".install-steps li > span", ".install-note",
  ".demo-url", ".demo-cap", "#says-title", "#sayable-says li", "#try-label", "#try-hint", ".switch-state", "#sayable-status",
  "#why-title", ".prose p", ".prose a", ".steps li", "code", ".ladder-what span", ".ladder-key", ".ladder-val",
  ".site h3 a", ".site p", ".foot-lead", ".foot .hint", ".foot a",
];
const luminance = ([r, g, b]) => {
  const linear = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
};
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

for (const scheme of ["light", "dark"]) {
  const { context, page } = await open("index.html", { scheme, on: true });
  const reader = await context.newPage();
  await page.bringToFront();
  await page.addStyleTag({
    content: `[data-probe], [data-probe] * { color: transparent !important; -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; transition: none !important; }
      [data-probe] svg, [data-probe] img { visibility: hidden !important; }`,
  });
  const results = [];
  for (const selector of SAMPLES) {
    const sample = page.locator(selector).first();
    await sample.scrollIntoViewIfNeeded();
    const info = await sample.evaluate((el) => {
      const color = getComputedStyle(el).color;
      const range = document.createRange();
      range.selectNodeContents(el);
      let box = range.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) box = el.getBoundingClientRect();
      el.setAttribute("data-probe", "");
      return { color, x: box.x, y: box.y, width: box.width, height: box.height };
    });
    await page.waitForTimeout(120);
    const png = await page.screenshot({ clip: { x: Math.floor(info.x), y: Math.floor(info.y), width: Math.ceil(info.width), height: Math.ceil(info.height) } });
    await sample.evaluate((el) => el.removeAttribute("data-probe"));
    // Read the picture back in a blank page: the darkest and the lightest pixel behind the text.
    const behind = await reader.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const pen = canvas.getContext("2d");
      pen.drawImage(image, 0, 0);
      const pixels = pen.getImageData(0, 0, image.width, image.height).data;
      const linear = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
      let low = 1;
      let high = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const l = 0.2126 * linear(pixels[i]) + 0.7152 * linear(pixels[i + 1]) + 0.0722 * linear(pixels[i + 2]);
        if (l < low) low = l;
        if (l > high) high = l;
      }
      return { low, high };
    }, png.toString("base64"));
    const rgb = info.color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
    const text = rgb && info.color.startsWith("rgb") ? luminance(rgb) : NaN;
    results.push({ selector, worst: Math.min(ratio(text, behind.low), ratio(text, behind.high)) });
  }
  const lowest = results.reduce((a, b) => (b.worst < a.worst || Number.isNaN(b.worst) ? b : a));
  const failing = results.filter((r) => !(r.worst >= 4.5));
  check(failing.length === 0, `index.html, ${scheme}: text is 4.5:1 or more against the pixels behind it, all ${results.length} samples (lowest ${lowest.worst.toFixed(1)}:1 on ${lowest.selector})${failing.length ? `; failing: ${failing.map((r) => `${r.selector} ${r.worst.toFixed(1)}`).join(", ")}` : ""}`);
  await context.close();
}

// -------------------------------------------------------- 4. narrow screens

for (const [width, height] of [[390, 844], [320, 568]]) {
  for (const file of ["index.html", "bank.html", "shop.html", "form.html"]) {
    const { context, page } = await open(file, { width, height, on: file === "index.html" });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(overflow <= 0, `${file} at ${width}px: no sideways scrolling (${overflow}px over)`);
    await context.close();
  }
}

await browser.close();
console.log(failed ? `${failed} check(s) failed` : "All checks passed");
process.exit(failed ? 1 : 0);
