import { describe, expect, it } from "vitest";

import {
  answerClarification,
  clarificationFrom,
  escalatedQuestion,
  extractItems,
  stripFiller,
  type PendingClarification,
} from "./clarify";
import { converse } from "./engine";
import type { HouseholdIntent } from "./intent";

const context = { actorMemberId: "member-1", channel: "voice" as const };

const pending = (overrides: Partial<PendingClarification> = {}): PendingClarification => ({
  action: "order_items",
  target: { kind: "unspecified" },
  parameters: {},
  question: "What would you like me to order?",
  utterance: "I want you to add 3 eggs for order and packet of milk for order",
  asked: 1,
  ...overrides,
});

describe("hearing past the words people use when they are frustrated", () => {
  it("drops the phrase somebody only says because we failed them", () => {
    expect(stripFiller("I just said 3 eggs and packet of milk")).toBe("3 eggs and packet of milk");
    expect(stripFiller("I already told you order 3 eggs")).toBe("order 3 eggs");
    expect(stripFiller("no, I just said milk")).toBe("milk");
  });

  it("leaves an ordinary request alone", () => {
    expect(stripFiller("order 3 eggs")).toBe("order 3 eggs");
  });
});

describe("a question is never an item for the list", () => {
  it.each(["And what else is on Monday?", "what's for dinner", "Which bills are left?", "ok, when is the meeting?"])("leaves %s to be read as itself", (said) => {
    expect(answerClarification(pending({ action: "add_to_list" }), said, context)).toBeNull();
  });

  it.each(["what about milk", "milk and eggs", "whole wheat bread"])("still takes %s as the answer", (said) => {
    expect(answerClarification(pending({ action: "add_to_list" }), said, context)?.action).toBe("add_to_list");
  });
});

describe("pulling the items out of however somebody said it", () => {
  it("reads the sentence from the screenshot that started this", () => {
    expect(extractItems("I want you to add 3 egg for order and packet of milk for order")).toEqual([
      "3 egg",
      "packet of milk",
    ]);
  });

  it("reads the frustrated repeat of it too", () => {
    expect(extractItems("I just said 3 eggs and packet of milk for order")).toEqual(["3 eggs", "packet of milk"]);
  });

  it("does not turn where it goes into what it is", () => {
    // "milk for order" must never become an item called "milk for order".
    expect(extractItems("add milk to the shopping list")).toEqual(["milk"]);
    expect(extractItems("put bread and jam on the grocery list")).toEqual(["bread", "jam"]);
  });

  it("handles a plain comma-separated list with no verb at all", () => {
    expect(extractItems("3 eggs, 1 packet of milk, bread")).toEqual(["3 eggs", "1 packet of milk", "bread"]);
  });

  it("strips the article a person naturally puts in front", () => {
    expect(extractItems("order a packet of milk and some bread")).toEqual(["packet of milk", "bread"]);
  });

  it("refuses a bare number, which is a quantity that lost its noun", () => {
    expect(extractItems("3")).toEqual([]);
  });

  it("refuses an answer that names nothing new", () => {
    expect(extractItems("the usual")).toEqual([]);
    expect(extractItems("that")).toEqual([]);
  });
});

describe("answering the question that was asked", () => {
  it("completes the order from the answer, and is confident about it", () => {
    const intent = answerClarification(pending(), "I just said 3 eggs and packet of milk", context);

    expect(intent).not.toBeNull();
    expect(intent!.action).toBe("order_items");
    expect(intent!.parameters.items).toEqual(["3 eggs", "packet of milk"]);
    // Low confidence here is what made it ask again. Somebody who has now
    // said the same thing twice has been clear.
    expect(intent!.confidence).toBeGreaterThanOrEqual(0.75);
  });

  it("inherits the list the question was about", () => {
    const intent = answerClarification(pending(), "eggs", context);
    expect(intent!.target).toEqual({ kind: "list", reference: "groceries" });
  });

  it("keeps a list the question had already settled on", () => {
    const intent = answerClarification(
      pending({ target: { kind: "list", reference: "pet-supplies" } }),
      "dog food",
      context,
    );
    expect(intent!.target).toEqual({ kind: "list", reference: "pet-supplies" });
  });

  it("lets somebody change the subject instead of answering", () => {
    // Swallowing this as an answer would add "what needs attention" to the
    // groceries, which is worse than asking again.
    expect(answerClarification(pending(), "the usual", context)).toBeNull();
  });

  it("does not try to answer a question it has no way to answer", () => {
    expect(answerClarification(pending({ action: "make_payment" }), "the electricity one", context)).toBeNull();
  });
});

describe("never asking the same thing twice", () => {
  it("says what is missing and shows an answer that would work", () => {
    const second = escalatedQuestion(pending());

    expect(second).not.toBe(pending().question);
    expect(second).toContain("3 eggs");
    // A way out that does not involve talking to it again.
    expect(second).toContain("Groceries");
  });

  it("has a different second question for every consequential thing it asks about", () => {
    const actions = ["order_items", "make_payment", "assign_responsibility", "adjust_schedule"] as const;
    const questions = actions.map((action) => escalatedQuestion(pending({ action })));
    expect(new Set(questions).size).toBe(actions.length);
  });

  it("stops short of promising anything was paid", () => {
    expect(escalatedQuestion(pending({ action: "make_payment" }))).toContain("until you confirm");
  });
});

describe("counting how many times we have asked", () => {
  const intent = (action: HouseholdIntent["action"]): HouseholdIntent => ({
    actorMemberId: "member-1",
    channel: "voice",
    utterance: "...",
    action,
    target: { kind: "unspecified" },
    parameters: {},
    confidence: 0.4,
  });

  it("counts up while the subject stays the same", () => {
    const first = clarificationFrom({
      intent: intent("order_items"),
      question: "What would you like me to order?",
      utterance: "order something",
      previous: null,
    });
    expect(first.asked).toBe(1);

    const second = clarificationFrom({
      intent: intent("order_items"),
      question: "What would you like me to order?",
      utterance: "I just said",
      previous: first,
    });
    expect(second.asked).toBe(2);
  });

  it("starts again when the subject changes", () => {
    const first = clarificationFrom({
      intent: intent("order_items"),
      question: "What would you like me to order?",
      utterance: "order something",
      previous: null,
    });
    const other = clarificationFrom({
      intent: intent("make_payment"),
      question: "Which bill?",
      utterance: "pay it",
      previous: first,
    });
    expect(other.asked).toBe(1);
  });
});

describe("the conversation from the screenshot, end to end", () => {
  const turn = async (utterance: string, clarifying: PendingClarification | null) =>
    converse({
      utterance,
      channel: "voice",
      actor: { memberId: "member-1", roles: ["head"], memberType: "adult" },
      pending: null,
      autonomyFor: () => "prepare",
      entitledFor: () => true,
      executable: () => false,
      sessionId: "session-1",
      clarifying,
    });

  it("understands the first ask, instead of asking what to order", async () => {
    const first = await turn("I want you to add 3 egg for order and packet of milk for order", null);

    expect(first.kind).toBe("reply");
    if (first.kind !== "reply") return;
    expect(first.intent.action).toBe("order_items");
    expect(first.intent.parameters.items).toEqual(["3 egg", "packet of milk"]);
    expect(first.text).not.toContain("What would you like me to order?");
  });

  it("uses the answer when it did have to ask", async () => {
    const asked = await turn("order the usual", null);
    expect(asked.kind).toBe("reply");
    if (asked.kind !== "reply") return;
    expect(asked.proposal.kind).toBe("clarify");
    expect(asked.clarification).not.toBeNull();

    const answered = await turn("I just said 3 eggs and packet of milk", asked.clarification!);
    expect(answered.kind).toBe("reply");
    if (answered.kind !== "reply") return;

    // The whole point: the answer is used, not re-asked.
    expect(answered.proposal.kind).not.toBe("clarify");
    expect(answered.intent.parameters.items).toEqual(["3 eggs", "packet of milk"]);
  });

  it("never repeats itself when the answer still does not resolve it", async () => {
    const asked = await turn("order the usual", null);
    if (asked.kind !== "reply") return;
    const question = asked.text;

    const again = await turn("the usual", asked.clarification!);
    if (again.kind !== "reply") return;

    expect(again.text).not.toBe(question);
    expect(again.text).toContain("Groceries");
  });

  it("closes the question once it has been answered", async () => {
    const asked = await turn("order the usual", null);
    if (asked.kind !== "reply") return;

    const answered = await turn("3 eggs", asked.clarification!);
    if (answered.kind !== "reply") return;

    // Nothing is left open, so a later unrelated turn is not read as an
    // answer to a question nobody is asking any more.
    expect(answered.clarification).toBeNull();
  });
});

describe("answering a place question HomeTalk left open (the owner's report, 2026-10-21)", () => {
  const narrowing = pending({ action: "find_places", question: "You didn't say what kind of place, so I looked for places to go out. Say dinner, a park or a mall to narrow it.", utterance: "can we go somewhere out tomorrow" });

  it("reads a short reply that carries a kind, a day or where as narrowing the same request", () => {
    expect(answerClarification(narrowing, "dinner nearby home", context)).toMatchObject({ action: "find_places", parameters: { request: "dinner nearby home", followUp: true } });
    expect(answerClarification(narrowing, "what about a park?", context)).toMatchObject({ action: "find_places", parameters: { request: "a park" } });
    expect(answerClarification(narrowing, "tomorrow evening", context)?.action).toBe("find_places");
  });

  it("reads \"whose school?\" answered with a child's name", () => {
    const whose = pending({ action: "find_places", question: "Near whose school: Anya Sharma or Kabir Sharma?", parameters: { children: ["Anya Sharma", "Kabir Sharma"] } });
    expect(answerClarification(whose, "Anya", context)).toMatchObject({ action: "find_places", parameters: { request: "Anya" } });
  });

  it("lets anything else be what it is: thanks is not a search, a new request is read as one", () => {
    expect(answerClarification(narrowing, "thanks", context)).toBeNull();
    expect(answerClarification(narrowing, "add milk to the list", context)).toBeNull();
    expect(answerClarification(narrowing, "what is due this week?", context)).toBeNull();
  });

  it("goes through the engine as the answer, not as a fresh sentence the rules cannot read", async () => {
    const turn = await converse({
      utterance: "a park",
      channel: "text",
      actor: { memberId: "member-1", roles: ["adult"], memberType: "adult" },
      pending: null,
      clarifying: narrowing,
      autonomyFor: () => "prepare",
      entitledFor: () => true,
      sessionId: "s",
    });
    expect(turn.kind === "reply" && turn.intent.action).toBe("find_places");
    expect(turn.kind === "reply" && turn.proposal.kind).toBe("answer");
  });
});

// The owner, 2026-10-26: "Add oil" → "coconut oil" met "already on the
// shopping list, so there was nothing to add" — "it should ask for quantity".
describe("answering \"how much should I add?\"", () => {
  const asking = (items: string[]): PendingClarification => ({
    action: "add_to_list",
    target: { kind: "list", reference: "groceries" },
    parameters: { ...(items.length === 1 ? { item: items[0] } : { items }), awaiting: "quantity", quantityFor: items },
    question: "How much coconut oil should I add?",
    utterance: "add coconut oil",
    asked: 1,
  });
  const read = (pending: PendingClarification, said: string) => answerClarification(pending, said, { actorMemberId: "m-1", channel: "text" });

  it.each([
    ["2 litres", "2 litres coconut oil"],
    ["1 bottle", "1 bottle coconut oil"],
    ["3", "3 coconut oil"],
    ["a dozen", "a dozen coconut oil"],
    ["add 2 litres", "2 litres coconut oil"],
    ["2 litres of coconut oil", "2 litres of coconut oil"],
  ])("%s is the amount, in front of the item", (said, item) => {
    const answered = read(asking(["coconut oil"]), said);
    expect(answered).toMatchObject({ action: "add_to_list", parameters: { item, items: [item] } });
    expect(answered?.parameters.awaiting).toBeUndefined();
    expect(answered?.parameters.quantityFor).toBeUndefined();
  });

  it("several items: each named amount goes to its own item, and \"2 of each\" to all", () => {
    expect(read(asking(["coconut oil", "eggs"]), "1 litre coconut oil and 6 eggs")?.parameters.items).toEqual(["1 litre coconut oil", "6 eggs"]);
    expect(read(asking(["coconut oil", "eggs"]), "2 of each")?.parameters.items).toEqual(["2 coconut oil", "2 eggs"]);
  });

  it.each(["that's enough", "none", "no", "No thanks", "leave it"])("%s leaves the list as it is", (said) => {
    expect(read(asking(["coconut oil"]), said)?.parameters).toMatchObject({ keepAsIs: true, item: "coconut oil" });
  });

  it("a short answer with no amount comes back unchanged, so grounding asks again — differently", () => {
    const answered = read(asking(["coconut oil"]), "lots");
    expect(answered?.parameters).toMatchObject({ item: "coconut oil" });
    expect(answered?.parameters.awaiting).toBeUndefined();
    expect(escalatedQuestion(asking(["coconut oil"]))).toMatch(/^Sorry, I didn't catch how much of coconut oil\. .*\n- "2 litres" or "500 g"/s);
  });

  it("a new request is somebody moving on, never an answer", () => {
    expect(read(asking(["coconut oil"]), "add eggs to the list")).toBeNull();
    expect(read(asking(["coconut oil"]), "what's for dinner tomorrow?")).toBeNull();
  });
});
