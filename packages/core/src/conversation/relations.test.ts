import { describe, expect, it } from "vitest";

import type { Relationship, RelationshipPerson } from "../identity/relationships";
import { composeRelations, readRelationQuestion } from "./relations";
import { resolveDeterministicIntent } from "./engine";

const people: (RelationshipPerson & { nickname?: string | null })[] = [
  { id: "rajat", displayName: "Rajat Sengupta", memberType: "adult", gender: "Male", dateOfBirth: "1985-02-11" },
  { id: "vandana", displayName: "Vandana Sengupta", memberType: "adult", gender: "Female", dateOfBirth: "1987-06-03" },
  { id: "avni", displayName: "Avni Sengupta", memberType: "child", gender: "Girl", dateOfBirth: "2016-10-05", nickname: "Avu" },
  { id: "mihir", displayName: "Mihir", memberType: "child", gender: null, dateOfBirth: "2019-08-02" },
];
const rows: Relationship[] = [
  { id: "r1", memberId: "rajat", relation: "father", relatedMemberId: "avni" },
  { id: "r2", memberId: "vandana", relation: "wife", relatedMemberId: "rajat" },
  { id: "r3", memberId: "vandana", relation: "mother", relatedMemberId: "avni" },
];

describe("reading a question about how people are related", () => {
  it.each([
    ["Who is Avni's father?", { kind: "of", name: "Avni", word: "father" }],
    ["who are Mihir's grandparents", { kind: "of", name: "Mihir", word: "grandparents" }],
    ["Who is the mother of Avni?", { kind: "of", name: "Avni", word: "mother" }],
    ["Does Avni have a brother?", { kind: "of", name: "Avni", word: "brother" }],
    ["How is Vandana related to Mihir?", { kind: "between", first: "Vandana", second: "Mihir" }],
    ["What is Rajat to Avni?", { kind: "between", first: "Rajat", second: "Avni" }],
    ["How are Rajat and Vandana related?", { kind: "between", first: "Rajat", second: "Vandana" }],
    ["Okay, how is the family related?", { kind: "all" }],
    ["Show me the family tree", { kind: "all" }],
  ] as const)("%s", (question, reading) => {
    expect(readRelationQuestion(question)).toEqual(reading);
  });

  it("leaves other questions alone", () => {
    expect(readRelationQuestion("Who is in the family?")).toBeNull();
    expect(readRelationQuestion("What does Avni like?")).toBeNull();
    expect(readRelationQuestion("Who is your father?")).toBeNull();
  });

  it("is a question to the rules, never a fact to remember", () => {
    for (const question of ["Who is Avni's father?", "How is Vandana related to Mihir?", "How is the family related?"]) {
      const intent = resolveDeterministicIntent(question, { actorMemberId: "rajat", channel: "text" });
      expect(intent.action, question).toBe("ask_status");
      expect(intent.parameters.scope, question).toBe("relations");
    }
  });
});

describe("the answer comes from every row, both ways round", () => {
  it("names who someone's relation is, from rows written either way", () => {
    expect(composeRelations({ kind: "of", name: "Avni", word: "father" }, people, rows).text).toBe("Rajat Sengupta is Avni's father.");
    expect(composeRelations({ kind: "of", name: "Avu", word: "parents" }, people, rows).text).toBe("- Rajat Sengupta is Avni's father\n- Vandana Sengupta is Avni's mother");
    // "Vandana is wife of Rajat" answers who Vandana's husband is too.
    expect(composeRelations({ kind: "of", name: "Vandana", word: "husband" }, people, rows).text).toBe("Rajat Sengupta is Vandana's husband.");
  });

  it("says plainly what is missing, and where to add it", () => {
    expect(composeRelations({ kind: "of", name: "Mihir", word: "father" }, people, rows).text).toMatch(/^No one is recorded as Mihir's father yet\. An Admin can add it under Manage Household → Members & roles → Relationships\.$/);
    expect(composeRelations({ kind: "between", first: "Rajat", second: "Mihir" }, people, rows).text).toMatch(/^How Rajat and Mihir are related isn't on record yet\./);
    expect(composeRelations({ kind: "of", name: "Priya", word: "father" }, people, rows).text).toMatch(/I don't know who Priya is/);
  });

  it("says how two people are related, each way round", () => {
    expect(composeRelations({ kind: "between", first: "Avni", second: "Rajat" }, people, rows).text).toBe("Avni Sengupta is Rajat's daughter, and Rajat Sengupta is Avni's father.");
  });

  it("lists the whole family's rows", () => {
    const told = composeRelations({ kind: "all" }, people, rows);
    expect(told.text).toBe(
      "Here's how the family is related:\n\n- Rajat Sengupta is Avni Sengupta's father, and Avni Sengupta is Rajat Sengupta's daughter\n- Vandana Sengupta is Rajat Sengupta's wife, and Rajat Sengupta is Vandana Sengupta's husband\n- Vandana Sengupta is Avni Sengupta's mother, and Avni Sengupta is Vandana Sengupta's daughter",
    );
    expect(told.memberIds.sort()).toEqual(["avni", "rajat", "vandana"]);
    expect(composeRelations({ kind: "all" }, people, []).text).toMatch(/isn't on record yet/);
  });
});
