/** Chromium: Playwright's own, or the one this machine names when that was never downloaded (a cloud session). */
import { existsSync } from "node:fs";

import { chromium } from "playwright";

export function openBrowser() {
  const given = process.env.PLAYWRIGHT_CHROMIUM_PATH ?? process.env.CHROME_PATH;
  return chromium.launch(!existsSync(chromium.executablePath()) && given ? { executablePath: given } : {});
}
