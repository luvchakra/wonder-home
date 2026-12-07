/**
 * The test environment's home-screen icon carries a "TEST" band
 * (owner, 2026-12-07: "put a test marker on the mobile app icon"), so an
 * installed test app is never mistaken for the household's real WonderHome.
 *
 * `npm run brand` writes a marked copy of every icon, and a test manifest,
 * under `apps/web/public/test/`. On a test server `next.config.ts` rewrites
 * each production path to its marked copy before public files are served,
 * so the manifest, `layout.tsx` and the service worker keep naming the same
 * paths and production serves exactly what it did. Which server is test
 * comes from `platform/environment.ts` (the deployment's own variables).
 */
export const TEST_ICON_DIR = "test";

/** Every file the test server swaps for its marked copy, as served from `/`. */
export const TEST_MARKED_FILES = [
  "icon.svg",
  "icon-dark.svg",
  "icon-192.png",
  "icon-192-dark.png",
  "icon-512.png",
  "icon-512-dark.png",
  "icon-maskable-512.png",
  "icon-maskable-512-dark.png",
  "apple-touch-icon.png",
  "manifest.webmanifest",
] as const;

/** The name under the icon on a test install's home screen. */
export const TEST_APP_NAME = "WonderHome Test";
export const TEST_APP_SHORT_NAME = "WH Test";

/** The band's colour: `--wh-attention` (ui-theme.css, oklch(0.555 0.146 49)) in sRGB, as the TEST badge uses. */
export const TEST_BAND_COLOR = "#b45307";

/**
 * `beforeFiles` rewrites for `next.config.ts`, which passes
 * `isTestEnvironment()`: none outside the test environment. This file imports
 * nothing so `scripts/build-brand-assets.ts` can read it under plain Node.
 */
export function testIconRewrites(isTest: boolean): { source: string; destination: string }[] {
  if (!isTest) return [];
  return TEST_MARKED_FILES.map((file) => ({ source: `/${file}`, destination: `/${TEST_ICON_DIR}/${file}` }));
}
