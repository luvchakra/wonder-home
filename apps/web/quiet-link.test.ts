import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

/** A plain `next/link` asks the server for its page as soon as it is on screen (docs/vercel-usage.md). */
const ROOT = join(__dirname, "../..");
const OWN = "packages/core/src/components/ui/quiet-link.tsx";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" || name === ".next" ? [] : files(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("links load their page only when someone is about to open it", () => {
  it("no screen imports next/link itself", () => {
    const found = ["apps/web/app", "packages/core/src"]
      .flatMap((dir) => files(join(ROOT, dir)))
      .filter((path) => /from "next\/link"/.test(readFileSync(path, "utf8")))
      .map((path) => relative(ROOT, path));
    expect(found).toEqual([OWN]);
  });
});
