import { describe, expect, it } from "vitest";

import { resolveDeterministicIntent } from "./engine";
import type { HouseholdIntent, UnderstandingTrace } from "./intent";
import { asksAgenda, asksCalendar, checkedParts, documentQuestionOf, lookAheadOf, mayBeForHomeBrain, readByModel, shapeByRules, turnShape } from "./turn-lead";

// AI first in HomeTalk (owner, 2026-12-09: "i want the hometalk to use AI primarily").

const read = (over: Partial<HouseholdIntent> = {}, understanding: UnderstandingTrace = { source: "model", provider: "anthropic" }): HouseholdIntent => ({
  action: "ask_status",
  actorMemberId: "priya",
  target: { kind: "unspecified" },
  parameters: {},
  confidence: 0.9,
  channel: "text",
  utterance: "",
  understanding,
  ...over,
});

describe("what kind of turn this is", () => {
  it("is the model's reading when a model read it", () => {
    // The rules would read "actually make that Friday" as a correction; the model said it is a request, and leads.
    expect(turnShape(read({}, { source: "model", shape: "request" }), "actually make that Friday")).toEqual({ kind: "request", by: "model" });
    expect(turnShape(read({}, { source: "model", shape: "undo" }), "forget the last thing you did")).toEqual({ kind: "undo", by: "model" });
    expect(turnShape(read({}, { source: "model", shape: "correction" }), "hmm, Manan rather")).toEqual({ kind: "correction", by: "model" });
  });

  it("never lets a correction carry a payment: the parts are each carried out (live run, 2026-12-12, HT-194)", () => {
    expect(turnShape(read({}, { source: "model", shape: "correction" }), "No, it's on Sunday and pay the electricity bill")).toEqual({
      kind: "several",
      parts: ["No, it's on Sunday", "pay the electricity bill"],
      by: "rules",
    });
    expect(turnShape(read({}, { source: "model", shape: "correction" }), "No, it's on Sunday and add milk")).toEqual({ kind: "correction", by: "model" });
  });

  it("is the rules' reading when no model read it, it failed, or it gave no shape", () => {
    expect(turnShape(null, "undo")).toEqual({ kind: "undo", by: "rules" });
    expect(turnShape(read({}, { source: "model", failure: "provider_error", shape: "request" }), "No, I meant Manan")).toEqual({ kind: "correction", by: "rules" });
    expect(turnShape(read({}, { source: "model" }), "Add milk and bananas, and remind me to buy them tomorrow")).toMatchObject({ kind: "several", by: "rules" });
    expect(turnShape(read({}, { source: "rules", shape: "undo" }), "add milk")).toEqual({ kind: "request", by: "rules" });
  });

  it("keeps the model's parts only when every word was said, a household name excepted", () => {
    const said = "Add milk and bananas, and remind Asmi to buy them tomorrow";
    const parts = ["Add milk and bananas", "remind Asmi to buy them tomorrow"];
    expect(turnShape(read({}, { source: "model", shape: "several", parts }), said)).toEqual({ kind: "several", parts, by: "model" });
    // The model saw "Child A" and the name came back as the first name: a name is not a word nobody said.
    expect(checkedParts(["add milk", "remind Asmi to call"], "add milk and remind her to call", ["Asmi Sharma"])).toEqual(["add milk", "remind Asmi to call"]);
    // "eggs" was never said: the rules split instead.
    expect(turnShape(read({}, { source: "model", shape: "several", parts: ["Add milk and eggs", "remind me tomorrow"] }), "Add milk and bananas, and remind me to buy them tomorrow")).toMatchObject({ kind: "several", by: "rules" });
    // Nothing the rules can split either: one request.
    expect(turnShape(read({}, { source: "model", shape: "several", parts: ["add milk"] }), "add milk")).toEqual({ kind: "request", by: "model" });
    expect(checkedParts(["a", "b", "c", "d", "e", "f"], "a b c d e f")).toBeNull();
  });

  it("reads by rules as before with no model", () => {
    expect(shapeByRules("Plan pasta for tonight and make sure we have everything")).toMatchObject({ kind: "several" });
    expect(shapeByRules("milk and bananas")).toEqual({ kind: "request", by: "rules" });
    expect(readByModel(null)).toBe(false);
  });
});

describe("questions the records answer, picked out by the model", () => {
  it("follows the model's scope, not the words", () => {
    // Words the rules would not take as "what's on": the model's "agenda" leads.
    expect(asksAgenda(read({ parameters: { scope: "agenda", when: "tomorrow" } }), "Tomorrow — what do we have going?")).toBe(true);
    expect(asksAgenda(read({ parameters: { scope: "schedule", when: "tomorrow" } }), "what's on tomorrow?")).toBe(false);
    expect(asksCalendar(read({ parameters: { scope: "schedule" } }), "any bills in December?")).toBe(true);
    expect(asksCalendar(read({ parameters: { scope: "schedule" } }), "Which bills are due this month?")).toBe(false);
    // "And Tara?" is her homework too; "and Saturday?" is still the day's list.
    expect(asksAgenda(read({ target: { kind: "member", reference: "Tara" }, parameters: { scope: "agenda" } }), "And Tara?")).toBe(false);
    expect(asksAgenda(read({ parameters: { scope: "agenda" } }), "And Saturday?")).toBe(true);
    expect(asksCalendar(read({ parameters: { scope: "home" } }), "any events in December?")).toBe(false);
    expect(lookAheadOf(read({ parameters: { scope: "agenda" } }), "birthdays soon?")).toEqual({ only: "birthday" });
    expect(lookAheadOf(read({ parameters: { scope: "home" } }), "what's the next upcoming event?")).toBeNull();
    expect(documentQuestionOf(read({ parameters: { scope: "documents", what: "the school notice" } }), "the school notice — what did it do?")).toEqual({ about: "the school notice" });
  });

  it("leaves long weekends and one child not named to HomeBrain, and reads a bare \"whats the plan\" as what is on (live run, 2026-12-24)", () => {
    const agenda = read({ parameters: { scope: "agenda", when: "next few months" } });
    for (const said of ["which are the next long weekends coming up", "What does the kid have tomorrow?", "What does Asmi have tomorrow?"]) {
      expect(asksAgenda(agenda, said), said).toBe(false);
      expect(asksCalendar(agenda, said), said).toBe(false);
      expect(lookAheadOf(agenda, said), said).toBeNull();
    }
    expect(asksAgenda(agenda, "What do the kids have tomorrow?")).toBe(true);
    expect(asksAgenda(read({ parameters: { scope: "home" } }), "whats the plan")).toBe(true);
    expect(asksAgenda(read({ parameters: { scope: "home" } }), "whats the plan for the electricity bill")).toBe(false);
  });

  it("falls back to the rules with no model reading", () => {
    expect(asksAgenda(null, "what's on tomorrow?")).toBe(true);
    expect(lookAheadOf(null, "what's the next upcoming event?")).not.toBeNull();
    expect(documentQuestionOf(null, "what did the school notice change?")).toEqual({ about: "school notice" });
    expect(documentQuestionOf(read({ action: "unknown" }, { source: "model", failure: "unparseable" }), "what did the school notice change?")).toEqual({ about: "school notice" });
  });
});

describe("what there is to eat (2026-12-23)", () => {
  it("is the meal plan's to answer, not the calendar's", () => {
    expect(asksAgenda(read(), "What's for dinner tonight?")).toBe(false);
    expect(lookAheadOf(read(), "What's for dinner tonight?")).toBeNull();
  });
});

describe("a head start for HomeBrain (14-056)", () => {
  const starts = (said: string) => mayBeForHomeBrain(said, resolveDeterministicIntent(said, { actorMemberId: "priya", channel: "text" }));

  it.each(["What do the children need to bring on Saturday?", "Which bills are due this month?", "What does Asmi have tomorrow?", "When is Paati's birthday?", "Who is Asmi's class teacher?"])("%s starts it", (said) => {
    expect(starts(said)).toBe(true);
  });

  it.each([
    "Add milk to the list",
    "Can you add milk to the list?",
    "Pay the electricity bill",
    "Could you remind me to call the plumber tomorrow at 5?",
    "What's happening tomorrow?",
    "Who is in the family?",
    "Why are you asking me this?",
    "undo",
    "No, it's on the 12th",
    "yes",
  ])("%s does not", (said) => {
    expect(starts(said)).toBe(false);
  });
});
