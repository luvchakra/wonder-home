import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { isTestEnvironment } from "../platform/environment";
import { TEST_ICON_DIR, TEST_MARKED_FILES, testIconRewrites } from "./test-icons";

const PUBLIC = join(__dirname, "..", "..", "..", "..", "apps", "web", "public");

describe("test environment icons", () => {
  it("leaves production's icons alone", () => {
    expect(testIconRewrites(isTestEnvironment({ VERCEL_ENV: "production" }))).toEqual([]);
    expect(testIconRewrites(isTestEnvironment({}))).toEqual([]);
  });

  it("serves the marked copy of every icon and the manifest on test", () => {
    for (const env of [{ WONDERHOME_ENV: "test" }, { VERCEL_ENV: "preview" }]) {
      const rewrites = testIconRewrites(isTestEnvironment(env));
      expect(rewrites).toHaveLength(TEST_MARKED_FILES.length);
      expect(rewrites).toContainEqual({ source: "/apple-touch-icon.png", destination: "/test/apple-touch-icon.png" });
      expect(rewrites).toContainEqual({ source: "/manifest.webmanifest", destination: "/test/manifest.webmanifest" });
    }
  });

  it("has a production file and a marked copy on disk for every rewrite", () => {
    for (const file of TEST_MARKED_FILES) {
      expect(existsSync(join(PUBLIC, file)), file).toBe(true);
      expect(existsSync(join(PUBLIC, TEST_ICON_DIR, file)), `test/${file}`).toBe(true);
    }
  });
});
