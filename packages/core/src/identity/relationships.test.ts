import { describe, expect, it } from "vitest";

import {
  checkRelationship,
  inverseOf,
  relationsOf,
  relationshipSentences,
  sexOf,
  suggestRelationships,
  type Relationship,
  type RelationshipPerson,
} from "./relationships";

const people: RelationshipPerson[] = [
  { id: "rajat", displayName: "Rajat", memberType: "adult", gender: "Male", dateOfBirth: "1985-02-11" },
  { id: "vandana", displayName: "Vandana", memberType: "adult", gender: "Female", dateOfBirth: "1987-06-03" },
  { id: "avni", displayName: "Avni", memberType: "child", gender: "Girl", dateOfBirth: "2016-10-05" },
  { id: "mihir", displayName: "Mihir", memberType: "child", gender: null, dateOfBirth: "2019-08-02" },
  { id: "lekha", displayName: "Lekha", memberType: "helper", gender: "Female", dateOfBirth: null },
];
const father: Relationship = { id: "r1", memberId: "rajat", relation: "father", relatedMemberId: "avni" };
const wife: Relationship = { id: "r2", memberId: "vandana", relation: "wife", relatedMemberId: "rajat" };

describe("the other way round", () => {
  it("is worded from the other person's gender, and neutral when it is not on record", () => {
    expect(inverseOf("father", { gender: "Girl" })).toBe("daughter");
    expect(inverseOf("father", { gender: null })).toBe("child");
    expect(inverseOf("wife", { gender: "Male" })).toBe("husband");
    expect(inverseOf("sister", { gender: "Prefer not to say" })).toBe("sibling");
    expect(inverseOf("grandmother", { gender: "boy" })).toBe("grandson");
    expect(inverseOf("guardian", { gender: null })).toBe("ward");
  });

  it("is not guessed where a language has no neutral word, nor for the household's own words", () => {
    expect(inverseOf("uncle", { gender: null })).toBeNull();
    expect(inverseOf("uncle", { gender: "Female" })).toBe("niece");
    expect(inverseOf("mother_in_law", { gender: "Male" })).toBe("son_in_law");
    expect(inverseOf("godmother", { gender: "Female" })).toBeNull();
  });

  it("reads only a plain female or male word as a sex", () => {
    expect(sexOf("Female")).toBe("female");
    expect(sexOf(" girl ")).toBe("female");
    expect(sexOf("Male")).toBe("male");
    expect(sexOf("Non-binary")).toBeNull();
    expect(sexOf(null)).toBeNull();
  });
});

describe("a row is checked before it is kept", () => {
  it("keeps a plain, new row", () => {
    expect(checkRelationship({ memberId: "vandana", relation: "mother", relatedMemberId: "mihir" }, people, [father, wife])).toBeNull();
  });

  it("refuses the same person twice, a helper, and a missing or overlong relation", () => {
    expect(checkRelationship({ memberId: "rajat", relation: "father", relatedMemberId: "rajat" }, people, [])).toEqual({ code: "same_person" });
    expect(checkRelationship({ memberId: "lekha", relation: "aunt", relatedMemberId: "avni" }, people, [])).toEqual({ code: "not_family", memberId: "lekha" });
    expect(checkRelationship({ memberId: "rajat", relation: "  ", relatedMemberId: "avni" }, people, [])).toEqual({ code: "relation_missing" });
    expect(checkRelationship({ memberId: "rajat", relation: "x".repeat(41), relatedMemberId: "avni" }, people, [])).toEqual({ code: "relation_too_long" });
  });

  it("relates a pair once, whichever way round, but a row may be changed in place", () => {
    expect(checkRelationship({ memberId: "avni", relation: "daughter", relatedMemberId: "rajat" }, people, [father])).toEqual({ code: "already_related", existing: father });
    expect(checkRelationship({ id: "r1", memberId: "rajat", relation: "parent", relatedMemberId: "avni" }, people, [father])).toBeNull();
  });

  it("never has a parent, grandparent or in-law parent younger than the person, or a child older", () => {
    // Each refusal names the real elder: Vandana is older than Avni; Rajat is older than Avni.
    expect(checkRelationship({ memberId: "avni", relation: "mother", relatedMemberId: "vandana" }, people, [])).toEqual({ code: "age", elder: "vandana", younger: "avni" });
    expect(checkRelationship({ memberId: "rajat", relation: "son", relatedMemberId: "avni" }, people, [])).toEqual({ code: "age", elder: "rajat", younger: "avni" });
    // A sibling, or the household's own word, has no age rule.
    expect(checkRelationship({ memberId: "mihir", relation: "brother", relatedMemberId: "avni" }, people, [])).toBeNull();
    expect(checkRelationship({ memberId: "mihir", relation: "godparent", relatedMemberId: "rajat" }, people, [])).toBeNull();
  });
});

describe("suggestions are offered, never assumed", () => {
  it("offers a child's guardians as parents and the children as siblings, elder first", () => {
    const suggested = suggestRelationships(people, [], [
      { guardianMemberId: "rajat", childMemberId: "avni" },
      { guardianMemberId: "vandana", childMemberId: "avni" },
    ]);
    expect(suggested).toEqual([
      { memberId: "rajat", relation: "father", relatedMemberId: "avni", because: "guardian" },
      { memberId: "vandana", relation: "mother", relatedMemberId: "avni", because: "guardian" },
      { memberId: "avni", relation: "sister", relatedMemberId: "mihir", because: "children" },
    ]);
  });

  it("never offers a pair already related, either way round, or a helper", () => {
    const suggested = suggestRelationships(people, [father, { id: "r3", memberId: "mihir", relation: "brother", relatedMemberId: "avni" }], [
      { guardianMemberId: "rajat", childMemberId: "avni" },
      { guardianMemberId: "lekha", childMemberId: "mihir" },
    ]);
    expect(suggested).toEqual([]);
  });
});

describe("what one person is to the family", () => {
  it("collects their rows both ways round", () => {
    expect(relationsOf("rajat", [father, wife], people)).toEqual([
      { relation: "father", otherId: "avni" },
      { relation: "husband", otherId: "vandana" },
    ]);
    expect(relationsOf("avni", [father], people)).toEqual([{ relation: "daughter", otherId: "rajat" }]);
  });

  it("says each row as plain English for HomeBrain's facts", () => {
    expect(relationshipSentences([father, wife, { id: "r4", memberId: "vandana", relation: "godmother", relatedMemberId: "mihir" }], people).map((entry) => entry.text)).toEqual([
      "Rajat is Avni's father, and Avni is Rajat's daughter.",
      "Vandana is Rajat's wife, and Rajat is Vandana's husband.",
      "Vandana is Mihir's godmother.",
    ]);
  });
});
