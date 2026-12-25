import { describe, expect, it } from "vitest";

import { DEFAULT_DATA_USE } from "../ai/privacy";
import { contextItemsFor, GOLDEN_HOUSEHOLDS, viewerFor } from "../evaluation/households";
import { answerWithHomeBrain, type HomeBrainTurn } from "./turn";

/** The model found nothing and the question names nothing on record: said so, never a list of the week's bills (paid run, 2026-12-25). */
const household = GOLDEN_HOUSEHOLDS.A;
const unknown = async () => ({ text: "I can't see that.", mode: "unknown" as const, grounded: false, usedFacts: [] });
const ask = (memberId: string, question: string, over: Partial<HomeBrainTurn> = {}) =>
  answerWithHomeBrain({
    question, sentQuestion: question, previousQuestion: null, sentHistory: [], items: contextItemsFor(household, memberId),
    viewer: { memberId, roleLabel: "Adult", guardianOf: viewerFor(household, memberId).guardianOf },
    timezone: household.timezone, now: household.now, policy: DEFAULT_DATA_USE, people: [], compose: unknown, factBudget: 12, ...over,
  });

describe("nothing on record is said, not covered up", () => {
  it("a question about something nobody told WonderHome gets one honest line", async () => {
    const answer = await ask("a-kunal", "By when do I have to send the consent form?");
    expect(answer.mode).toBe("unknown");
    expect(answer.text).toMatch(/does not have anything on record/);
  });

  it("\"anything I should know?\" keeps its list", async () => {
    const answer = await ask("a-kunal", "Anything I should know?");
    expect(answer.text ?? "").not.toMatch(/does not have anything on record/);
  });

  it("a helper asking about bills is told she can't see them, not that there are none", async () => {
    const answer = await ask("a-sunita", "Which bills are due and how much?", { compose: null, people: [{ id: "a-sunita", displayName: "Sunita", memberType: "helper" }] });
    expect(answer.text).toBe("I can't show you anything about bills or money here. Please ask one of the adults at home.");
  });

  it("a model that gives nothing back is asked again, never replaced by an unrelated list", async () => {
    const answer = await ask("a-kunal", "By when do I have to send the consent form?", { compose: async () => null });
    expect(answer.text).toBe("I couldn't work that out just now. Please ask me again in a moment.");
  });

  it("one bill's amount is never answered with the sum of the others", async () => {
    let asked = 0;
    const answer = await ask("a-kunal", "How much is the gas bill and when is it due?", { compose: async () => ((asked += 1), unknown()) });
    expect(asked).toBeGreaterThan(0);
    expect(answer.text).not.toMatch(/due this month, across/);
  });

  it("a thing called by part of its title is the answer, not the week's other things", async () => {
    const items = contextItemsFor(household, "a-kunal").filter((item) => !/sports/i.test(item.summary));
    const homework = items.find((item) => item.entityType === "school_item")!;
    const sportsDay = { ...homework, id: "sports-day", entityId: "sports-day", summary: "Asmi has event: Annual Sports Day, due Tue 5 Jan 2027, pending.", aliases: ["Annual Sports Day", "event"], identityKey: undefined, attributes: { ...homework.attributes, title: "Annual Sports Day" } };
    const answer = await ask("a-kunal", "What does Asmi need for sports day?", { items: [...items, sportsDay] });
    expect(answer.text).toContain("Annual Sports Day");
    expect(answer.text).not.toMatch(/Maths|Bharatanatyam/);
  });

  it("the circular a school event was read from is offered with it, so what to bring is known", async () => {
    const all = contextItemsFor(household, "a-kunal").filter((item) => !/sports/i.test(item.summary));
    const homework = all.find((item) => item.entityType === "school_item")!;
    const sportsDay = { ...homework, id: "sports-day", entityId: "sports-day", summary: "Asmi has event: Annual Sports Day, due Tue 5 Jan 2027, pending.", aliases: ["Annual Sports Day"], identityKey: undefined, attributes: { ...homework.attributes, title: "Annual Sports Day" } };
    const circular = { ...homework, id: "circular", entityId: "circular", domain: "homesend" as const, entityType: "homesend_item", summary: "Something sent to HomeSend was read as school item: Annual Sports Day, and added. It said: Wear white shoes, be seated by 8:15 am.", aliases: ["Annual Sports Day"], identityKey: undefined, subjectMemberIds: ["a-kunal"], relatedEntityIds: ["sports-day"], freshness: "historical" as const, tier: 3 as const, attributes: { title: "Annual Sports Day", kind: "school_item", status: "routed", routedTable: "school_items", routedId: "sports-day", date: null } };
    let sent: string[] = [];
    await ask("a-kunal", "What does Asmi need for sports day?", {
      items: [...all, sportsDay, circular],
      compose: async (request) => ((sent = request.facts.map((fact) => fact.text)), unknown()),
    });
    expect(sent.join("\n")).toContain("be seated by 8:15 am");
  });

  it("\"what did the teacher's message say?\" is answered from the message that was sent, already filed or not", async () => {
    const all = contextItemsFor(household, "a-kunal");
    const homework = all.find((item) => item.entityType === "school_item")!;
    const sentItem = (id: string, summary: string, at: string) => ({ ...homework, id, entityId: id, domain: "homesend" as const, entityType: "homesend_item", summary, aliases: [], identityKey: undefined, subjectMemberIds: ["a-kunal"], freshness: "historical" as const, tier: 3 as const, attributes: { title: null, kind: "school_item", status: "routed", routedId: null }, source: { type: "homesend (text)", sourceId: id, capturedAt: at } });
    const items = [...all, sentItem("m1", "Something sent to HomeSend was read as school item, and added. It said: PTM on 2 Jan; Term fee INR 18500; Library books.", "2026-09-22T10:00:00Z"), sentItem("m0", "Something sent to HomeSend was read as bill, and added. It said: Water bill.", "2026-09-20T10:00:00Z")];
    const answer = await ask("a-kunal", "What did Ms Fernandes' message say I have to do?", { items });
    expect(answer.text).toContain("Library books");
    expect(answer.text).not.toMatch(/Water bill|Maths/);
  });
});
