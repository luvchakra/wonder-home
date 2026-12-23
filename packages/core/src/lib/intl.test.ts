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

  it.each([
    ["a locale that is not one", () => numberFormat("not a locale!")],
    ["a currency that is not one", () => numberFormat("en", { style: "currency", currency: "RUPEE" })],
    ["currency style with no currency", () => numberFormat("en", { style: "currency" })],
  ])("throws for %s, and goes on working", (_, build) => {
    expect(build).toThrow();
    expect(build).toThrow();
    expect(numberFormat("en").format(1234)).toBe("1,234");
  });

  it("throws for a date that is not one, and the same formatter still works after", () => {
    const day = dateTimeFormat("en-GB", { timeZone: "UTC" });
    expect(() => day.format(new Date("nonsense"))).toThrow(RangeError);
    expect(day.format(new Date("2026-12-23T00:00:00Z"))).toBe("23/12/2026");
  });

  it("is not changed by a caller that goes on changing its own options", () => {
    const options: Intl.DateTimeFormatOptions = { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
    const first = dateTimeFormat("en-GB", options);
    options.timeZone = "Asia/Kolkata";
    const at = new Date("2026-12-23T20:00:00Z");
    expect(first.format(at)).toBe("20:00");
    expect(dateTimeFormat("en-GB", options).format(at)).toBe("01:30");
    expect(dateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(at)).toBe("20:00");
  });

  it("keeps two households apart either side of midnight and of a clock change", () => {
    const day = (zone: string, at: string) => dateTimeFormat("en-CA", { timeZone: zone }).format(new Date(at));
    expect([day("Asia/Kolkata", "2026-12-23T18:29:59Z"), day("Asia/Kolkata", "2026-12-23T18:30:00Z"), day("America/New_York", "2026-12-23T18:30:00Z")]).toEqual(["2026-12-23", "2026-12-24", "2026-12-23"]);
    const clock = (at: string) => dateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at));
    expect([clock("2026-03-08T06:59:00Z"), clock("2026-03-08T07:00:00Z")]).toEqual(["01:59", "03:00"]);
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
