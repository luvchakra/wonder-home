import { describe, expect, it, vi } from "vitest";

describe("the household context's short memory", () => {
  it("is one memory per server, however many copies of the module Next bundles", async () => {
    // `instrumentation.ts` (which reads) and a route (which writes) each get their own copy.
    const reader = await import("./invalidation");
    vi.resetModules();
    const writer = await import("./invalidation");
    expect(writer.householdMemory).not.toBe(reader.householdMemory);

    let list = "nothing";
    const read = () => reader.householdMemory("h1", "store:kavya", async () => list);
    expect(await read()).toBe("nothing");
    list = "milk";
    expect(await read()).toBe("nothing");
    writer.invalidateHouseholdContext("h1");
    expect(await read()).toBe("milk");
  });

  it("says when this server last changed a household", async () => {
    const { householdChangedAt, invalidateHouseholdContext } = await import("./invalidation");
    expect(householdChangedAt("h2")).toBe(0);
    const before = Date.now();
    invalidateHouseholdContext("h2");
    expect(householdChangedAt("h2")).toBeGreaterThanOrEqual(before);
  });
});
