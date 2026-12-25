import { describe, expect, it } from "vitest";

import { assessObligation, type Obligation } from "../finance/payments";
import { assessAsset, type HomeAsset } from "./assets";
import { daysBetween } from "./assessment";
import { householdDay } from "./household-day";
import { assessPetCare, type PetCareNeed } from "./pets";

/** 2026-12-25: a bill due today read "was due 1 days ago" all day, and tomorrow's service "in 0 days". */
const ist = (local: string) => householdDay(new Date(`${local}:00+05:30`), "Asia/Kolkata");
const bill = (dueOn: string) => ({ id: "b1", name: "Electricity", kind: "utility", status: "pending", dueOn, amountMinor: null, currency: null }) as unknown as Obligation;
const purifier = (lastServicedOn: string) => ({ id: "a1", name: "Water purifier", category: "appliance", location: null, serviceIntervalDays: 90, lastServicedOn, warrantyExpiresOn: null, amcExpiresOn: null, responsibleMemberId: null, status: "active" }) as HomeAsset;
const care = (dueOn: string) => ({ id: "n1", pet: { id: "p1", name: "Bruno" }, kind: "medication", dueOn, lastDoneOn: null, intervalDays: null, supplyDaysRemaining: null }) as unknown as PetCareNeed;

describe("counting days", () => {
  it("counts calendar days whatever the hour", () => {
    expect(daysBetween(new Date("2026-12-25T18:00:00Z"), new Date("2026-12-25T00:00:00Z"))).toBe(0);
    expect(daysBetween(new Date("2026-12-25T18:00:00Z"), new Date("2026-12-26T00:00:00Z"))).toBe(1);
  });

  it("is due today until the household's day ends, from just after its midnight", () => {
    for (const hour of ["00:30", "09:00", "23:45"]) {
      const now = ist(`2026-12-25T${hour}`);
      expect(assessObligation(bill("2026-12-25"), { now })).toMatchObject({ status: "at_risk", reason: expect.stringContaining("due today") });
      expect(assessPetCare(care("2026-12-25"), now)).toMatchObject({ status: "at_risk", reason: "Bruno's medication is due today." });
    }
    expect(assessObligation(bill("2026-12-25"), { now: ist("2026-12-26T00:30") })).toMatchObject({ status: "missed", reason: "Electricity was due yesterday." });
  });

  it("says tomorrow for a service due tomorrow", () => {
    expect(assessAsset(purifier("2026-09-27"), { today: ist("2026-12-25T18:00") }).reason).toBe("Water purifier is due for service tomorrow.");
  });
});
