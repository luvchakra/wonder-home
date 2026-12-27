import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(__dirname, "../..", path), "utf8");

/** The two halves live in different packages; when they disagreed, no adult's location was sent (PR 754, for under an hour). */
describe("location sharing starts only on a member's screen", () => {
  it("looks for the mark the shell puts on every signed-in screen, a grown-up's included", () => {
    const mark = /querySelector\("\[([a-z-]+)\]"\)/.exec(read("apps/web/app/_components/location-reporter.tsx"))?.[1];
    expect(mark).toBe("data-signed-in");
    expect(read("packages/core/src/components/shell/app-shell.tsx")).toContain(`${mark}={viewer ? "" : undefined}`);
  });
});
