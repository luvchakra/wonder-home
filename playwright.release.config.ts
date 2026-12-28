import { existsSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

import { BEHIND_SIGN_IN } from "./scripts/release-way-in.mjs";

/**
 * The release pipeline's browser checks (docs/releases.md). Unlike `e2e/`,
 * which starts its own server and database, these open a deployed site:
 *
 *   RELEASE_BASE_URL=https://test.home.wonderapps.biz  every check in e2e-release/
 *   RELEASE_BASE_URL=https://home.wonderapps.biz       only live.spec.ts, which reads and never writes
 *
 * The test site sits behind Vercel's own sign-in, which lets only the release
 * workflow through (scripts/release-way-in.mjs), so its checks run there alone.
 */
const baseURL = (process.env.RELEASE_BASE_URL ?? "").replace(/\/+$/, "");
if (!/^https:\/\//.test(baseURL)) throw new Error("Set RELEASE_BASE_URL to the site to check.");
const { hostname } = new URL(baseURL);
const onTest = hostname === "test.home.wonderapps.biz";
const onLive = !BEHIND_SIGN_IN.test(hostname);

const pinned = "/opt/pw-browsers/chromium";
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined;
const launch = channel ? { channel } : { launchOptions: { executablePath: existsSync(pinned) ? pinned : undefined } };

export default defineConfig({
  testDir: "./e2e-release",
  // Anywhere but the test site, only the checks that change nothing exist.
  testMatch: onTest ? "*.spec.ts" : !onLive ? ["live.spec.ts", "locked.spec.ts"] : "live.spec.ts",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // One at a time: the test project's database is the smallest size there is.
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["json", { outputFile: process.env.RELEASE_REPORT || "test-results/release.json" }]],
  outputDir: "test-results/release",
  // A trace of the test site would hold the way in and a session, and this repository's artifacts are public.
  use: { baseURL, trace: "off", serviceWorkers: "block", screenshot: "off" },
  projects: [
    { name: "mobile", use: { ...devices["Pixel 7"], ...launch } },
    // The live site opens each page once, on a phone, as most people do: its free server time is counted (docs/vercel-usage.md).
    ...(onLive ? [] : [{ name: "desktop", use: { ...devices["Desktop Chrome"], ...launch } }]),
  ],
});
