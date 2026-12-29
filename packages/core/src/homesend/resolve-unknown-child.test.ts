import { describe, expect, it } from "vitest";

import { applyFreshness } from "../context/freshness";
import { buildContextItems } from "../context/builders";
import type { HouseholdMember } from "../identity/households";
import { resolveIntakePeople } from "../homebrain/intake/resolve";

/** Story 08-009: a school notice for a child the household has not added yet. */

const NOW = new Date("2026-09-23T06:00:00Z");

function member(id: string, displayName: string, memberType: HouseholdMember["memberType"]): HouseholdMember {
  return {
    id, displayName, memberType, status: "active", roles: [], isOwner: false, dateOfBirth: null, nickname: null, relationship: null,
    occupation: null, schoolOrWorkLocation: null, specialOccasionLabel: null, specialOccasionDate: null, gender: null, notes: null, avatarUrl: null,
  };
}

function subjectFor(members: HouseholdMember[], names: string[]) {
  const items = applyFreshness(buildContextItems({ members }, { householdId: "h", householdName: "Home", timezone: "Asia/Kolkata", now: NOW, viewerMemberId: "rajat" }), NOW);
  return resolveIntakePeople({ kind: "school_item", entities: [], references: names.map((text) => ({ text, candidates: [], confidence: 0 })) }, items, { viewerMemberId: "rajat" }).subject;
}

const parent = member("rajat", "Rajat Mehta", "adult");

describe("a notice naming a child who is not on record", () => {
  it("with no children at all, says who it named, so the review can offer to add them", () => {
    expect(subjectFor([parent], ["Aarav"])).toMatchObject({ said: "Aarav", selected: null, candidates: [], unknown: true, question: null });
  });

  it("with one child on record, never assumes it is that child", () => {
    const subject = subjectFor([parent, member("avni", "Avni", "child")], ["Aarav"]);
    expect(subject.selected).toBeNull();
    expect(subject).toMatchObject({ said: "Aarav", unknown: true });
    expect(subject.candidates.map((kid) => kid.displayName)).toEqual(["Avni"]);
    expect(subject.question).toMatch(/Aarav isn't one of your children on record/);
  });

  it("a teacher's name is not taken for the child", () => {
    const subject = subjectFor([parent, member("avni", "Avni", "child")], ["Mr. Rao", "Dr Mehta", "Principal Singh"]);
    expect(subject.unknown).toBeUndefined();
    expect(subject.selected?.displayName).toBe("Avni");
  });

  it("a name that is on record still resolves as before", () => {
    const subject = subjectFor([parent, member("avni", "Avni", "child"), member("mihir", "Mihir", "child")], ["Mihir"]);
    expect(subject).toMatchObject({ said: "Mihir", selected: { displayName: "Mihir" } });
    expect(subject.unknown).toBeUndefined();
  });

  it("a named child who is on record wins over an unknown name beside them", () => {
    const subject = subjectFor([parent, member("avni", "Avni", "child")], ["Aarav", "Avni"]);
    expect(subject.selected?.displayName).toBe("Avni");
    expect(subject.unknown).toBeUndefined();
  });
});

/** I-26: a model's placeholder is never a child to add. */
describe("a reading that names a placeholder", () => {
  it("never offers to add 'Child B', and asks who it is for", () => {
    const subject = subjectFor([parent, member("avni", "Avni", "child"), member("mihir", "Mihir", "child")], ["Child B"]);
    expect(subject.unknown).toBeUndefined();
    expect(subject.said).toBeNull();
    expect(subject.selected).toBeNull();
    expect(subject.question).toBe("Who is this for — Avni or Mihir?");
  });

  it("with one child, asks rather than assuming the placeholder is them", () => {
    const subject = subjectFor([parent, member("avni", "Avni", "child")], ["Child B"]);
    expect(subject).toMatchObject({ said: null, selected: null, question: "Is this for Avni?" });
    expect(subject.unknown).toBeUndefined();
  });
});
