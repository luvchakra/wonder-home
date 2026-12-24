import { describe, expect, it } from "vitest";

import type { BillingTerms } from "../billing/account";
import { deletionStanding, requestDeletion } from "./repository";

const paid: BillingTerms = {
  planKey: "pro",
  status: "active",
  provider: "razorpay",
  interval: "month",
  currency: "INR",
  amount: 199,
  periodEnd: null,
  cancelAtPeriodEnd: false,
  scheduledPlanKey: null,
};

describe("deletionStanding", () => {
  it("lets anyone but the owner ask, whatever the plan", () => {
    expect(deletionStanding({ isOwner: false, candidates: 0, terms: paid })).toBe("member");
  });

  it("sends an owner to hand over while somebody can take over", () => {
    expect(deletionStanding({ isOwner: true, candidates: 1, terms: null })).toBe("hand_over_first");
  });

  it("closes the home when nobody can, once no provider is charging for it", () => {
    const alone = (terms: BillingTerms | null) => deletionStanding({ isOwner: true, candidates: 0, terms });
    expect(alone(paid)).toBe("paid_plan");
    expect(alone({ ...paid, status: "past_due" })).toBe("paid_plan");
    expect(alone({ ...paid, cancelAtPeriodEnd: true })).toBe("closes_home");
    expect(alone({ ...paid, status: "cancelled" })).toBe("closes_home");
    // Early access: the plan is on, and nobody is charged.
    expect(alone({ ...paid, provider: null })).toBe("closes_home");
    expect(alone(null)).toBe("closes_home");
  });
});

describe("requestDeletion", () => {
  it.each(["hand_over_first", "paid_plan"] as const)("refuses before anything is read or written: %s", async (standing) => {
    await expect(requestDeletion({} as never, { householdId: "h-1", memberId: "m-1", standing })).rejects.toMatchObject({ code: "unprocessable" });
  });
});
