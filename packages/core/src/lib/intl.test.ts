import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { dateTimeFormat, listFormat, numberFormat, pluralRules } from "./intl";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name.startsWith(".next") ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("the shared Intl formatters", () => {
  it("builds one formatter per locale and options, and gives the same one back", () => {
    const first = dateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" });
    expect(dateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" })).toBe(first);
    expect(dateTimeFormat("en-IN", { timeZone: "America/New_York", dateStyle: "medium" })).not.toBe(first);
    expect(dateTimeFormat("hi-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" })).not.toBe(first);
  });

  it("says exactly what a new formatter says", () => {
    const at = new Date("2026-12-23T20:00:00Z");
    const zone = { timeZone: "Asia/Kolkata", dateStyle: "full" } as const;
    expect(dateTimeFormat("en-GB", zone).format(at)).toBe(new Intl.DateTimeFormat("en-GB", zone).format(at));
    expect(numberFormat("en-IN", { style: "currency", currency: "INR" }).format(123456.5)).toBe(new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(123456.5));
    expect(pluralRules("en").select(1)).toBe("one");
    expect(listFormat("en", { type: "conjunction" }).format(["a", "b"])).toBe("a and b");
  });

  it("throws for an unknown time zone every time, as the constructor does", () => {
    for (let i = 0; i < 2; i++) expect(() => dateTimeFormat("en", { timeZone: "Not/AZone" })).toThrow(RangeError);
  });

  it("stays right past its bound", () => {
    for (let i = 0; i < 1100; i++) numberFormat("en", { minimumIntegerDigits: (i % 20) + 1, maximumFractionDigits: i % 60 });
    expect(numberFormat("en", { minimumIntegerDigits: 3 }).format(7)).toBe("007");
  });

  // Building a formatter per value was most of what the Calendar's server time was spent on.
  it("is the only place that constructs one", () => {
    const found = [join(ROOT, "packages/core/src"), join(ROOT, "apps/web/app")]
      .flatMap(sources)
      .map((path) => relative(ROOT, path))
      .filter((path) => path !== "packages/core/src/lib/intl.ts" && /new Intl\.\w+\(/.test(readFileSync(join(ROOT, path), "utf8")));
    expect(found).toEqual([]);
  });
});
