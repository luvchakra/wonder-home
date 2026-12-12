import { describe, expect, it } from "vitest";

import { personItems } from "../context/builders";
import { groundWithPicker, type ReferentPicker } from "./ground-judge";
import { confidenceLead, type GroundingEnv } from "./grounding";
import type { HouseholdIntent } from "./intent";
import { NO_REFERENCES, type ReferenceState } from "./references";

const NOW = new Date("2026-09-23T04:30:00Z");
const PEOPLE = personItems(
  [
    { id: "m-priya", displayName: "Priya", memberType: "adult", relationship: "mother" },
    { id: "m-asmi", displayName: "Asmi", memberType: "child", dateOfBirth: "2014-05-01", relationship: "daughter" },
    { id: "m-manan", displayName: "Manan", memberType: "child", dateOfBirth: "2017-02-11", relationship: "son" },
  ],
  { householdId: "hh-1", now: NOW },
);

const env = (references: Partial<ReferenceState> = {}): GroundingEnv => ({
  people: PEOPLE,
  viewerMemberId: "m-priya",
  timezone: "Asia/Kolkata",
  now: NOW,
  references: async () => ({ ...NO_REFERENCES, ...references }),
});

const absence: HouseholdIntent = {
  action: "record_absence",
  actorMemberId: "m-priya",
  target: { kind: "member", reference: "the kid" },
  parameters: { when: "tomorrow" },
  confidence: 0.92,
  channel: "text",
  utterance: "the kid is off school tomorrow",
};

const picking = (index: number | null, seen: Parameters<ReferentPicker>[0][] = []): ReferentPicker => async (input) => {
  seen.push(input);
  return index;
};

describe("HomeTalk grounding with the model choosing which one (plan \"AI for every decision\", T1)", () => {
  it("settles the person the rules would ask about, through the same path as a tap, and says what it took", async () => {
    const seen: Parameters<ReferentPicker>[0][] = [];
    const grounded = await groundWithPicker(absence, env(), picking(1, seen));
    expect(seen[0]?.candidates.length).toBe(2);
    const chosen = seen[0]!.candidates[1]!;
    expect(grounded.kind).toBe("grounded");
    expect(grounded.intent.parameters).toMatchObject({ memberName: chosen, judgedChoice: chosen });
    expect(grounded.intent.utterance).toBe(absence.utterance);
    expect(confidenceLead(grounded.intent)).toBe(`I took it as ${chosen} — if not, say which.`);
  });

  it("settles which thing \"that\" was among the ones in play", async () => {
    const at = new Date(NOW.getTime() - 120_000).toISOString();
    const grounded = await groundWithPicker(
      { ...absence, action: "add_to_list", target: { kind: "list", reference: "groceries" }, parameters: { item: "that" }, utterance: "add that" },
      env({
        conversation: [{ entityType: "thing", entityId: null, label: "printer paper", source: "mention", at }],
        homesend: [{ entityType: "thing", entityId: null, label: "white T-shirt", source: "homesend", at, origin: "the school notice" }],
      }),
      async ({ candidates }) => candidates.indexOf("printer paper"),
    );
    expect(grounded.kind).toBe("grounded");
    expect(grounded.intent.parameters).toMatchObject({ item: "printer paper", judgedChoice: "printer paper" });
  });

  it("asks as before with no model, on none, on a pick out of range, or a failure", async () => {
    for (const pick of [undefined, picking(null), picking(7), async () => Promise.reject(new Error("down"))] as (ReferentPicker | undefined)[]) {
      const grounded = await groundWithPicker(absence, env(), pick);
      expect(grounded.kind).toBe("clarify");
    }
  });

  it("never asks the model about a day: that question is still asked", async () => {
    const seen: Parameters<ReferentPicker>[0][] = [];
    const grounded = await groundWithPicker({ ...absence, target: { kind: "member", reference: "asmi" }, parameters: { when: "someday soon" } }, env(), picking(0, seen));
    expect(grounded.kind === "clarify" && grounded.awaiting).toBe("day");
    expect(seen).toEqual([]);
  });
});
