import { describe, expect, it } from "vitest";

import type { HouseholdContextItem } from "../../context/types";
import { speechFrom } from "../../hometalk/contract";
import { buildHouseholdGraph } from "../graph";
import { attachLinks, ruleLinks, validModelLinks } from "./links";
import { profileFacts } from "./profiles";
import { namesIn, withoutNames } from "./embeddings";

function item(id: string, overrides: Partial<HouseholdContextItem>): HouseholdContextItem {
  const [entityType, entityId] = id.split(":") as [string, string];
  return {
    id,
    householdId: "h",
    domain: "preferences",
    entityType,
    entityId,
    subjectMemberIds: [],
    summary: "",
    need: "",
    attributes: {},
    source: { type: "test", sourceId: entityId, capturedAt: null },
    evidence: [],
    confidence: 1,
    confirmed: true,
    privacyClass: "general",
    validFrom: null,
    validUntil: null,
    freshnessAt: "2026-10-19T00:00:00Z",
    freshness: "current",
    tier: 2,
    aliases: [],
    relatedEntityIds: [],
    ...overrides,
  } as HouseholdContextItem;
}

const avni = item("member:avni", { domain: "people", subjectMemberIds: ["avni"], attributes: { displayName: "Avni Mehta", memberType: "child" }, privacyClass: "child" });
const rajat = item("member:rajat", { domain: "people", subjectMemberIds: ["rajat"], attributes: { displayName: "Rajat Mehta", memberType: "adult" } });
const likesPasta = item("memory:m1", { summary: "Avni likes pasta (registered).", subjectMemberIds: ["avni"], privacyClass: "child", attributes: { value: { statement: "Avni likes pasta", object: "pasta", stance: "likes" } } });
const dislikesOkra = item("memory:m2", { summary: "Avni doesn't like okra (registered).", subjectMemberIds: ["avni"], privacyClass: "child", attributes: { value: { statement: "Avni doesn't like okra", object: "okra", stance: "dislikes" } } });
const pastaDinner = item("meal:d1", { domain: "meals", summary: "Dinner on 2026-10-23 is Pink sauce pasta.", attributes: { title: "Pink sauce pasta", date: "2026-10-23" } });
const okraLunch = item("meal:d2", { domain: "meals", summary: "Lunch on 2026-10-24 is Okra fry.", attributes: { title: "Okra fry", date: "2026-10-24" } });
const pizzaNight = item("event:e1", { domain: "calendar", summary: "Pizza night", subjectMemberIds: ["avni"], attributes: { title: "Pizza night", date: "2026-10-25" } });
const father = item("relationship:r1", { domain: "people", subjectMemberIds: ["rajat", "avni"], attributes: { relation: "father", memberId: "rajat", relatedMemberId: "avni" } });

describe("associations (REM)", () => {
  it("links a liking to the meal that plans it, and a dislike to the meal that would upset it", () => {
    const links = ruleLinks([avni, likesPasta, dislikesOkra, pastaDinner, okraLunch]);
    expect(links).toContainEqual(expect.objectContaining({ from: "memory:m1", to: "meal:d1", kind: "likes_what_is_planned" }));
    expect(links).toContainEqual(expect.objectContaining({ from: "memory:m2", to: "meal:d2", kind: "related", reason: expect.stringContaining("doesn't like okra") }));
    expect(links.some((link) => link.from === "memory:m1" && link.to === "meal:d2")).toBe(false);
  });

  it("reads a note kept only as a sentence, so an older note still links", () => {
    const old = item("memory:m9", { summary: "Rajat likes dal makhani (registered).", subjectMemberIds: ["rajat"], attributes: { value: { statement: "Rajat likes dal makhani" } } });
    const dal = item("meal:d9", { domain: "meals", attributes: { title: "Dal makhani", date: "2026-10-21" } });
    expect(ruleLinks([old, dal])).toContainEqual(expect.objectContaining({ from: "memory:m9", to: "meal:d9", kind: "likes_what_is_planned" }));
  });

  it("keeps a model's link only between records it was shown, of a known kind, across parts of the home", () => {
    const shown = new Map([["I1", likesPasta], ["I2", pizzaNight], ["I3", dislikesOkra]]);
    const valid = validModelLinks(
      [
        { from: "I1", to: "I2", kind: "related", reason: "Pasta and pizza night both suit Avni" },
        { from: "I1", to: "I9", kind: "related", reason: "made up" },
        { from: "I1", to: "I3", kind: "related", reason: "same part of the home" },
        { from: "I2", to: "I1", kind: "friends_with", reason: "unknown kind" },
      ],
      shown,
    );
    expect(valid).toEqual([expect.objectContaining({ from: "memory:m1", to: "event:e1", byModel: true })]);
  });

  it("puts links on the items, and the graph follows one only when both ends are in the viewer's list", () => {
    const linked = attachLinks([likesPasta, pastaDinner], [{ from: "memory:m1", to: "meal:d1", kind: "likes_what_is_planned", reason: "r" }, { from: "memory:m1", to: "meal:hidden", kind: "related", reason: "r" }]);
    const graph = buildHouseholdGraph(linked);
    expect(graph.edges.filter((edge) => edge.kind === "associated")).toEqual([{ from: "memory:m1", to: "meal:d1", kind: "associated" }]);
  });
});

describe("a person at a glance", () => {
  it("brings what someone likes, who they are to the family and what is next into one fact", () => {
    const [profile] = profileFacts([avni, rajat, likesPasta, dislikesOkra, pizzaNight, father], { memberIds: ["avni"], today: "2026-10-20" });
    expect(profile).toMatchObject({ memberId: "avni", privacyClass: "child" });
    expect(profile!.statement).toBe("Avni at a glance: likes pasta; doesn't like okra; family: Rajat is their father; next: Pizza night on 2026-10-25");
  });

  it("reads a note kept only as a sentence, and leaves a resting one out", () => {
    const said = item("memory:m7", { subjectMemberIds: ["rajat"], attributes: { value: { statement: "Rajat likes dal makhani" } } });
    const resting = item("memory:m8", { subjectMemberIds: ["rajat"], attributes: { value: { statement: "Rajat likes jazz" }, resting: true } });
    expect(profileFacts([rajat, said, resting], { memberIds: ["rajat"], today: "2026-10-20" })[0]!.statement).toBe("Rajat at a glance: likes dal makhani");
  });

  it("leaves out health and money, and says nothing about someone with nothing on record", () => {
    const vital = item("health_issue:h1", { domain: "health", subjectMemberIds: ["rajat"], privacyClass: "health", summary: "Rajat has asthma." });
    expect(profileFacts([rajat, vital], { memberIds: ["rajat"], today: "2026-10-20" })).toEqual([]);
  });
});

describe("names never leave for meaning", () => {
  it("replaces every name a member goes by", () => {
    const names = namesIn([avni, rajat]);
    expect(withoutNames("What does Avni like? Rajat's dinner and Avni Mehta's lunch", names)).toBe("What does someone like? someone dinner and someone lunch");
  });
});

describe("a spoken list fits the whole family", () => {
  it("reads each person's lines as one sentence, so nobody is cut off for 'and 10 more'", () => {
    const text = [
      "Here's what's on record about what the family likes:",
      "**Avni**\n- Avni likes Indian food\n- Avni likes pasta\n- Avni likes pink pasta\n- Avni likes pizza\n- Avni likes garlic bread\n- Avni doesn't like Assamese food",
      "**Rajat**\n- Rajat likes North Indian food",
      "**Vandana**\n- Vandana likes Italian food\n- Vandana likes French food\n- Vandana likes Chinese food",
      "**Mihir**\n- Mihir likes home-cooked food",
    ].join("\n\n");
    const spoken = speechFrom(text);
    expect(spoken).toContain("Avni likes Indian food, pasta, pink pasta, pizza and garlic bread; doesn't like Assamese food.");
    expect(spoken).toContain("Vandana likes Italian food, French food and Chinese food.");
    expect(spoken).toContain("Mihir likes home-cooked food.");
    expect(spoken).not.toContain("more —");
  });
});
