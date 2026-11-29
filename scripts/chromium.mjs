// Finds a Chromium for the icon and screenshot scripts: $SAYABLE_CHROMIUM, then Playwright's own
// browser, then any Chrome for Testing build already in the Playwright cache (no download needed).
import { chromium } from "playwright";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function chromiumPath() {
  if (process.env.SAYABLE_CHROMIUM) return process.env.SAYABLE_CHROMIUM;
  const own = chromium.executablePath();
  if (existsSync(own)) return own;
  const cache = join(homedir(), "Library/Caches/ms-playwright");
  if (!existsSync(cache)) return undefined;
  const builds = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  for (const b of builds) {
    const mac = join(cache, b, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
    if (existsSync(mac)) return mac;
  }
  return undefined;
}
