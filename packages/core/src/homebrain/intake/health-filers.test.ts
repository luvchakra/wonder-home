import { describe, expect, it } from "vitest";

import { resolveGaps } from "../memory-resolve";
import type { HouseholdContextItem } from "../../context/types";
import { endingFor } from "../../homesend/deadlines";
import { asHealthFilers, gateHealthSubject, healthFiledFor, healthSubjectFor, mayFileForOthers, namedHealthSubject, type HealthMember } from "./health-filers";
import type { SubjectResolution } from "./resolve";

const RAJAT = "00000000-0000-4000-8000-000000000001";
const VANDANA = "00000000-0000-4000-8000-000000000002";
const AVNI = "00000000-0000-4000-8000-000000000003";
const SUNITA = "00000000-0000-4000-8000-000000000004";

const MEMBERS: HealthMember[] = [
  { id: RAJAT, displayName: "Rajat Mehta", memberType: "adult" },
  { id: VANDANA, displayName: "Vandana Mehta", memberType: "adult" },
  { id: AVNI, displayName: "Avni", memberType: "child" },
  { id: SUNITA, displayName: "Sunita", memberType: "helper" },
];

const adult = (memberId: string) => ({ memberId, memberType: "adult" });
const forVandana: SubjectResolution = { said: "Vandana", selected: { memberId: VANDANA, displayName: "Vandana Mehta", memberType: "adult" }, candidates: [], question: null };

describe("Who may file health records for others (owner, 2026-11-20)", () => {
  it("reads only member ids from the stored rule, nobody by default", () => {
    expect(asHealthFilers(null)).toEqual([]);
    expect(asHealthFilers({ members: "everyone" })).toEqual([]);
    expect(asHealthFilers({ members: [RAJAT, RAJAT, "not-an-id", 7] })).toEqual([RAJAT]);
  });

  it("never lets a child file for others, even when stored on the list", () => {
    expect(mayFileForOthers([RAJAT, AVNI], adult(RAJAT))).toBe(true);
    expect(mayFileForOthers([RAJAT, AVNI], { memberId: AVNI, memberType: "child" })).toBe(false);
    expect(mayFileForOthers([], adult(RAJAT))).toBe(false);
    expect(mayFileForOthers([SUNITA], { memberId: SUNITA, memberType: "helper" })).toBe(true);
  });

  it("keeps the person a health document names for an allowed sender; asks for anyone else", () => {
    expect(gateHealthSubject("health_document", forVandana, adult(RAJAT), true).selected?.memberId).toBe(VANDANA);
    const asked = gateHealthSubject("health_document", forVandana, adult(RAJAT), false);
    expect(asked.selected).toBeNull();
    expect(asked.question).toBe("Who is this for?");
    // Today's rule stays: the sender's own, or an adult's child.
    expect(gateHealthSubject("health_document", { ...forVandana, selected: { memberId: RAJAT, displayName: "Rajat Mehta", memberType: "adult" } }, adult(RAJAT), false).selected?.memberId).toBe(RAJAT);
    expect(gateHealthSubject("health_document", { ...forVandana, selected: { memberId: AVNI, displayName: "Avni", memberType: "child" } }, adult(RAJAT), false).selected?.memberId).toBe(AVNI);
    expect(gateHealthSubject("health_document", forVandana, { memberId: AVNI, memberType: "child" }, false).selected).toBeNull();
    // Other kinds are untouched.
    expect(gateHealthSubject("bill", forVandana, adult(RAJAT), false)).toBe(forVandana);
  });

  it("finds the one member a document names; never a helper, an outsider or two people", () => {
    expect(namedHealthSubject(["Vandana"], MEMBERS)?.id).toBe(VANDANA);
    expect(namedHealthSubject(["vandana mehta"], MEMBERS)?.id).toBe(VANDANA);
    expect(namedHealthSubject(["Sunita"], MEMBERS)).toBeNull();
    expect(namedHealthSubject(["Ramesh Gupta"], MEMBERS)).toBeNull();
    expect(namedHealthSubject(["Vandana", "Avni"], MEMBERS)).toBeNull();
    expect(namedHealthSubject(["Mehta"], MEMBERS)).toBeNull();
  });

  it("files a waiting document for the person it names only for an allowed sender, and the deadlines step never asks", () => {
    const base = { kind: "health_document" as const, filers: [RAJAT], members: MEMBERS };
    expect(healthFiledFor({ ...base, sender: adult(RAJAT), names: ["Vandana"] })).toBe(VANDANA);
    expect(healthFiledFor({ ...base, sender: adult(RAJAT), names: ["Rajat"] })).toBeNull();
    expect(healthFiledFor({ ...base, sender: adult(VANDANA), names: ["Rajat"] })).toBeNull();
    expect(healthFiledFor({ ...base, sender: adult(RAJAT), names: ["Ramesh Gupta"] })).toBeNull();

    const waiting = { status: "classified" as const, kind: "health_document" as const, readable: true, failureReason: null, rawText: "Blood test", retryCount: 0, retryRequestedAt: null, canReadAgain: true, senderMemberId: RAJAT, asked: new Set<string>(), minutesSinceTouched: 60, match: null, addable: true };
    expect(endingFor({ ...waiting, filedFor: VANDANA })).toEqual({ action: "file_for", memberId: VANDANA });
    expect(endingFor({ ...waiting, filedFor: null, healthSubject: "sender" })).toEqual({ action: "ask_add" });
    // Not clearly the sender's (2026-11-20): "Who is this for?", never filed under the sender by default.
    expect(endingFor({ ...waiting, filedFor: null })).toEqual({ action: "ask_health_for" });
    // Matched on record: never filed for anyone; the same one again is set aside as already on record (2026-11-20: no question).
    expect(endingFor({ ...waiting, match: "duplicate", filedFor: VANDANA }).action).toBe("already_recorded");
  });

  it("lets HomeBrain fill a health document's person from its own words only for an allowed sender", () => {
    const items = MEMBERS.map((member) => ({ id: `ctx-${member.id}`, entityType: "member", entityId: member.id, aliases: [], subjectMemberIds: [], attributes: { displayName: member.displayName, memberType: member.memberType } })) as unknown as HouseholdContextItem[];
    const memory = { items, rules: [] };
    const input = { kind: "health_document" as const, fields: ["person"] as const, text: "Thyroid test results for Vandana" };
    expect(resolveGaps(input, memory).filled).toEqual([]);
    const filled = resolveGaps({ ...input, healthFiler: true }, memory).filled[0];
    expect(filled?.value.memberId).toBe(VANDANA);
    expect(filled?.basis).toBe("named_in_document");
    expect(resolveGaps({ ...input, text: "Report for Sunita", healthFiler: true }, memory).filled).toEqual([]);
    expect(resolveGaps({ ...input, text: "Reports for Vandana and Avni", healthFiler: true }, memory).filled).toEqual([]);
  });
});

describe("whose a health document is, for a sender not on the list (2026-11-20)", () => {
  const of = (names: (string | null)[]) => healthSubjectFor({ senderMemberId: RAJAT, names, members: MEMBERS });
  it("is the sender's only when the one household member it names is the sender", () => {
    expect(of(["Rajat Mehta"])).toBe("sender");
    expect(of(["Rajat", "Dr. Rao"])).toBe("sender");
    expect(of(["Vandana"])).toBe("other");
    expect(of(["Avni"])).toBe("other");
    expect(of(["Ramesh Gupta"])).toBe("other");
    expect(of(["Rajat", "Vandana"])).toBe("other");
    expect(of([])).toBe("unclear");
    expect(of([null, " "])).toBe("unclear");
    expect(healthSubjectFor({ senderMemberId: null, names: ["Rajat"], members: MEMBERS })).toBe("other");
  });
});
