import { describe, expect, it } from "vitest";

import type { HouseholdContextItem } from "../context/types";
import type { HomeSendExtraction } from "../homesend/items";
import { fillWithJudge, hasJudgedGap } from "./gap-judge";
import type { FillInput } from "./history-fill";
import { judgeHouseholdInformation } from "./intake/household-information";
import { judgeFrom } from "./judge";

function item(entityType: string, entityId: string, attributes: Record<string, unknown>): HouseholdContextItem {
  return {
    id: `${entityType}:${entityId}`,
    householdId: "h1",
    domain: "bills",
    entityType,
    entityId,
    subjectMemberIds: [],
    summary: "",
    need: "",
    attributes,
    source: { type: "t", sourceId: entityId, capturedAt: null },
    evidence: [],
    confidence: 1,
    confirmed: true,
    privacyClass: "general",
    validFrom: null,
    validUntil: null,
    freshnessAt: "2026-11-01T00:00:00Z",
    freshness: "current",
    tier: 1,
    aliases: [],
    relatedEntityIds: [],
    authority: 3,
  };
}

const read = (fields: Partial<HomeSendExtraction>) => fields as HomeSendExtraction;

const items = [
  item("bill", "b1", { title: "Electricity", payee: "BESCOM", amountMinor: 120000, currency: "INR", dueOn: "2026-10-05" }),
  item("bill", "b2", { title: "Internet", payee: "Airtel", amountMinor: 99900, currency: "INR", dueOn: "2026-10-10" }),
  item("place", "p1", { title: "Nani's house", status: "saved", address: "12 MG Road" }),
];

const bill: FillInput = { kind: "bill", extracted: read({ title: "Power bill for October", amount: 1250, currency: "INR" }), items, rules: [], sender: "alerts@power.example", text: "Your power bill for October", receivedAt: "2026-11-01T00:00:00Z" };

const asking = (answer: () => string) => judgeFrom("anthropic", async () => ({ pick: answer(), confidence: 0.95, reason: "" }));

describe("filling a blank with the household's model first (plan \"AI for every decision\", S6)", () => {
  it("fills a bill's missing payee with a payee on record the model picked, marked Checking, saying AI matched it", async () => {
    const filled = await fillWithJudge(bill, async () => asking(() => "C1"));
    expect(filled.extracted?.payee).toBe("BESCOM");
    expect(filled.checking).toBe(true);
    expect(filled.fields).toContain("payee");
    expect(filled.why.join(" ")).toContain("Matched by AI to BESCOM");
  });

  it("leaves the payee blank on the model's none, and to the rules when there is no model or an unchecked pick", async () => {
    expect((await fillWithJudge(bill, async () => asking(() => "none"))).extracted?.payee).toBeUndefined();
    expect((await fillWithJudge(bill, async () => asking(() => "C7"))).fields).not.toContain("payee");
    const named = { ...bill, text: "Your BESCOM bill for October" };
    expect((await fillWithJudge(named, async () => null)).extracted?.payee).toBe("BESCOM");
  });

  it("never asks when the reading already named the payee, or nothing is on record", async () => {
    const never = async () =>
      judgeFrom("anthropic", async () => {
        throw new Error("must not be asked");
      });
    expect(hasJudgedGap({ ...bill, extracted: read({ ...bill.extracted, payee: "BESCOM" }) })).toBe(false);
    expect(hasJudgedGap({ ...bill, items: [] })).toBe(false);
    expect((await fillWithJudge({ ...bill, extracted: read({ ...bill.extracted, payee: "Tata Power" }) }, never)).extracted?.payee).toBe("Tata Power");
  });

  it("matches a place written in the family's words to a saved place, or keeps the words on none", async () => {
    const event: FillInput = { kind: "event", extracted: read({ title: "Diwali lunch", location: "nani's" }), items, rules: [], text: "Diwali lunch at nani's", receivedAt: "2026-11-01T00:00:00Z" };
    expect((await fillWithJudge(event, async () => asking(() => "C1"))).extracted?.location).toBe("Nani's house");
    expect((await fillWithJudge(event, async () => asking(() => "none"))).extracted?.location).toBe("nani's");
    expect(hasJudgedGap({ ...event, extracted: read({ title: "Lunch", location: "Nani's house" }) })).toBe(false);
  });
});

describe("household information or not, with the model first (S14)", () => {
  it("reads C2 as not the family's own, C1 as theirs, and anything else as no verdict", async () => {
    expect(await judgeHouseholdInformation("Big sale!", asking(() => "C2"))).toBe(true);
    expect(await judgeHouseholdInformation("PTM on Friday", asking(() => "C1"))).toBe(false);
    expect(await judgeHouseholdInformation("PTM on Friday", asking(() => "none"))).toBeNull();
    expect(await judgeHouseholdInformation("PTM on Friday", null)).toBeNull();
    expect(await judgeHouseholdInformation("  ", asking(() => "C2"))).toBeNull();
  });
});
