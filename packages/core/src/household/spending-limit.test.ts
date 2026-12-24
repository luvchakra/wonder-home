import { describe, expect, it } from "vitest";

import type { ConditionalPolicy } from "./configuration";
import { isOverLimit, spendingLimitIn } from "./spending-limit";

const policy = (name: string, rule: Record<string, unknown>, condition: ConditionalPolicy["condition"] = null) => ({ id: name, name, rule, condition }) as unknown as ConditionalPolicy;
const at = (hour: number, currency = "INR") => ({ hour, memberType: "adult" as const, currency });

describe("the household's own spending limit", () => {
  it("takes the lowest limit that applies", () => {
    expect(spendingLimitIn([policy("Big", { limitMinor: 500000 }), policy("Small", { limitMinor: 200000 })], at(12))).toEqual({ limitMinor: 200000, currency: "INR", name: "Small" });
  });

  it("lets a limit for certain hours win while it applies", () => {
    const policies = [policy("Everyday", { limitMinor: 100000 }), policy("Evenings", { limitMinor: 300000 }, { kind: "hour_range", startHour: 18, endHour: 22 })];
    expect(spendingLimitIn(policies, at(19))?.name).toBe("Evenings");
    expect(spendingLimitIn(policies, at(9))?.name).toBe("Everyday");
  });

  it("never compares one currency with another, and reads an old limit with none as rupees", () => {
    expect(spendingLimitIn([policy("Euro", { limitMinor: 100, currency: "EUR" })], at(12))).toBeNull();
    expect(spendingLimitIn([policy("Old", { limitMinor: 100 })], at(12, "EUR"))).toBeNull();
  });

  it("ignores a rule with no amount in it", () => {
    expect(spendingLimitIn([policy("Empty", {})], at(12))).toBeNull();
  });

  it("asks above the limit, not at it, and always when the total cannot be read", () => {
    const limit = { limitMinor: 200000, currency: "INR", name: "Groceries" };
    expect(isOverLimit(limit, 200000)).toBe(false);
    expect(isOverLimit(limit, 200001)).toBe(true);
    expect(isOverLimit(limit, null)).toBe(true);
    expect(isOverLimit(null, null)).toBe(false);
  });
});
