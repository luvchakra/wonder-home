import { describe, expect, it } from "vitest";

import type { AnswerComposer, AnswerInput } from "../ai/model-client";
import { keptDetails, rewordWithModel } from "./reword";

const PEOPLE = [
  { id: "a1", displayName: "Kunal Mehta", memberType: "adult" as const },
  { id: "c1", displayName: "Asmi Mehta", memberType: "child" as const },
];
const NOW = new Date("2026-09-23T06:00:00Z");
const RULES = "Tomorrow, Thu 24 Sep:\n- Asmi: Karate at 5:00pm → [Calendar](/calendar)";

function reword(compose: AnswerComposer, text = RULES, purpose: "reword" | "confirm" = "reword") {
  return rewordWithModel({ text, purpose, question: "What does Asmi have tomorrow?", history: [], people: PEOPLE, compose, viewer: "Adult", now: NOW, timezone: "Asia/Kolkata" });
}

describe("HomeTalk's answers in the model's words", () => {
  it("sends each line as a fact, names as placeholders, and says the reply with names back", async () => {
    let sent: AnswerInput | null = null;
    const outcome = await reword(async (input) => {
      sent = input;
      return { text: "Child A has karate tomorrow (Thu 24 Sep) at 5:00pm 🥋 → [Calendar](/calendar)", mode: "answer", grounded: true, usedFacts: ["F1", "F2"] };
    });
    expect(sent!.purpose).toBe("reword");
    expect(sent!.facts.map((fact) => fact.id)).toEqual(["F1", "F2"]);
    expect(JSON.stringify(sent)).not.toContain("Asmi");
    expect(outcome.by).toBe("model");
    expect(outcome.text).toContain("Asmi has karate tomorrow");
  });

  it("keeps the rules' answer when the model drops a time or a link", async () => {
    const outcome = await reword(async () => ({ text: "Child A has karate tomorrow, Thu 24 Sep.", mode: "answer", grounded: true, usedFacts: ["F1", "F2"] }));
    expect(outcome).toMatchObject({ by: "rules", kept: "dropped_detail", text: RULES });
  });

  it("keeps the rules' answer when the model invents, after one try again", async () => {
    let calls = 0;
    const outcome = await reword(async () => {
      calls += 1;
      return { text: "Child A has karate tomorrow at 5:00pm and a birthday party on Sat 26 Sep → [Calendar](/calendar)", mode: "answer", grounded: true, usedFacts: ["F1", "F2"] };
    });
    expect(calls).toBe(2);
    expect(outcome.by).toBe("rules");
    expect(outcome.text).toBe(RULES);
  });

  it("keeps the rules' answer when the model has none, fails, or is too slow", async () => {
    expect((await reword(async () => null)).kept).toBe("no_answer");
    expect((await reword(async () => { throw new Error("down"); })).kept).toBe("no_answer");
    const slow = await rewordWithModel({
      text: RULES, purpose: "reword", question: "What does Asmi have tomorrow?", history: [], people: PEOPLE, viewer: "Adult", now: NOW, timezone: "Asia/Kolkata", budgetMs: 10,
      compose: () => new Promise((resolve) => setTimeout(() => resolve(null), 200)),
    });
    expect(slow.kept).toBe("too_slow");
  });

  it("tells back what was done without claiming to have done it", async () => {
    let purpose: AnswerInput["purpose"];
    const done = "Added milk to the shopping list.";
    const ok = await reword(async (input) => {
      purpose = input.purpose;
      return { text: "Milk is on your shopping list now 🥛", mode: "answer", grounded: true, usedFacts: ["F1"] };
    }, done, "confirm");
    expect(purpose).toBe("confirm");
    expect(ok).toMatchObject({ by: "model", text: "Milk is on your shopping list now 🥛" });
    const claimed = await reword(async () => ({ text: "I've added milk to the shopping list.", mode: "answer", grounded: true, usedFacts: ["F1"] }), done, "confirm");
    expect(claimed.text).toBe(done);
  });

  it("lists an amount, a time or a link the reworded text left out", () => {
    expect(keptDetails("Electricity ₹2,840 due Fri at 5pm → [Bills](/bills)", "Electricity is ₹2840, due Friday at 5 pm → [Bills](/bills)")).toEqual([]);
    expect(keptDetails("Electricity ₹2,840 → [Bills](/bills)", "Electricity is due soon")).toEqual(["₹2,840", "](/bills)"]);
  });
});

describe("the balance between the model's words and the rules'", () => {
  it("says a short reply as the rules found it, and a longer one in the model's words", async () => {
    const { worthRewording } = await import("./reword");
    expect(worthRewording("Kunal is Asmi's father. → [People](/family)")).toBe(false);
    expect(worthRewording(RULES)).toBe(false);
    expect(worthRewording(`${RULES}\n- Manan: Swimming at 6:30pm\n- Kunal: Dentist at 11:00am`)).toBe(true);
  });
});
