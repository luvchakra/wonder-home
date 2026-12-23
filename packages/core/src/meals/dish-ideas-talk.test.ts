import { describe, expect, it } from "vitest";

import { converse } from "../conversation/engine";
import { groundIntent } from "../conversation/grounding";
import { NO_REFERENCES } from "../conversation/references";
import type { DishIdea, DishIngredient } from "./dish-ideas";
import { asksForDishIdeas, planDishUtterance, sayDishIdeas, sayNoDishIdeas } from "./dish-ideas-talk";

const NOW = new Date("2026-12-23T06:00:00Z");

describe("asking HomeTalk what to cook (2026-12-23)", () => {
  it.each([
    ["What can we cook for dinner tomorrow?", "dinner", "tomorrow"],
    ["what should I make for lunch today", "lunch", "today"],
    ["What can I make with what we have?", "dinner", "today"],
    ["Suggest a recipe for Friday breakfast", "breakfast", "Friday"],
    ["any dinner ideas?", "dinner", "today"],
    ["what to cook tonight", "dinner", "today"],
    ["aaj dinner mein kya banaye?", "dinner", "today"],
    ["kal lunch ke liye kya banau", "lunch", "tomorrow"],
    ["आज क्या बनाएं?", "dinner", "today"],
  ])("%s", (said, slot, day) => {
    expect(asksForDishIdeas(said)).toEqual({ slot, day });
  });

  it.each([
    "What's for dinner tonight?",
    "Who can cook tomorrow?",
    "Plan pasta for dinner tomorrow.",
    "Suggest places for dinner tonight",
    "Where can we go out for dinner?",
    "What can we order for dinner tonight?",
    "Did the cook come today?",
    "What can we do this weekend?",
    "Add milk to the shopping list.",
  ])("leaves “%s” to the answers it belongs to", (said) => {
    expect(asksForDishIdeas(said)).toBeNull();
  });

  const ingredient = (name: string, over: Partial<DishIngredient>): DishIngredient => ({ name, consumableId: null, status: "to_buy", quantity: null, unit: "", ...over });
  const idea: DishIdea = {
    name: "Paneer bhurji",
    cuisine: null,
    totalMinutes: 25,
    serves: 4,
    method: null,
    why: "",
    ingredients: [ingredient("Paneer", { consumableId: "p", status: "at_home" }), ingredient("Onion", { consumableId: "o", status: "at_home" }), ingredient("Capsicum", {})],
  };

  it("says each dish with what it uses from home and what is to buy", () => {
    const said = sayDishIdeas([idea], { slot: "dinner", day: "tomorrow" });
    expect(said).toContain("dinner tomorrow");
    expect(said).toContain("- **Paneer bhurji** — 25 min, with your paneer and onion. To buy: capsicum.");
    expect(said).toContain("](/meals)");
  });

  it("sends a sentence that plans the meal", async () => {
    const utterance = planDishUtterance("Paneer bhurji", { slot: "dinner", day: "tomorrow" });
    expect(utterance).toBe("Plan Paneer bhurji for dinner tomorrow.");
    expect(asksForDishIdeas(utterance)).toBeNull();
    const turn = await converse({ utterance, channel: "text", actor: { memberId: "a", roles: ["adult"], memberType: "adult" }, pending: null, autonomyFor: () => "prepare", entitledFor: () => true, sessionId: "s", now: NOW, ground: (intent) => groundIntent(intent, { people: [], viewerMemberId: "a", timezone: "Asia/Kolkata", now: NOW, references: async () => NO_REFERENCES }) });
    expect(turn).toMatchObject({ kind: "reply", intent: { action: "plan_meal" } });
  });

  it("gives the reason and the household's own recipes when there is no idea", () => {
    expect(sayNoDishIdeas("Nothing at home.", ["Rajma"])).toContain("- **Rajma**");
    expect(sayNoDishIdeas("Nothing at home.", [])).toContain("[Meals](/meals)");
  });
});
