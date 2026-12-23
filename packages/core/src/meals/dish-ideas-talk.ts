import type { DishIdea } from "./dish-ideas";
import type { MealSlot } from "./meals";

/**
 * "What can we cook for dinner tomorrow?" in HomeTalk (2026-12-23): the same
 * ideas Meals offers (`dish-ideas.ts`: a model proposes, the rules check every
 * one against what is at home and what the family avoids), said in the
 * conversation, each one tap from the plan. Asked of the live model it had
 * answered "nothing on record about that", with the feature one screen away.
 *
 * Pure: what the words ask for, and how the answer is said.
 */

export type DishAsk = { slot: MealSlot; /** How the day goes back into "Plan … for dinner …": "today", "tomorrow", "Friday". */ day: string };

const SLOT = "breakfast|lunch|dinner|snacks?|supper";
const ASKS: readonly RegExp[] = [
  /\b(?:what|which\s+(?:dish(?:es)?|recipes?))\b[^.!]*\b(?:can|could|should|shall|to|do)\s+(?:(?:we|i)\s+)?(?:cook|bake)\b/i,
  new RegExp(`\\bwhat\\b[^.!]*\\b(?:can|could|should|shall)\\s+(?:we|i)\\s+(?:make|prepare|have|eat)\\b[^.!]*\\b(?:${SLOT}|tonight)\\b`, "i"),
  /\bwhat\b[^.!]*\b(?:can|could)\s+(?:we|i)\s+make\s+(?:with|from)\s+(?:what(?:'s| is| we have)|the (?:things|items|food))\b/i,
  /\b(?:suggest|recommend|give (?:me|us)|any|some)\b[^.!]*\b(?:dish(?:es)?|recipes?|(?:something|things?|what) to cook)\b/i,
  new RegExp(`\\b(?:${SLOT}|meal|dish|recipe)\\s+ideas?\\b|\\bideas?\\s+for\\s+(?:${SLOT}|a\\s+meal)\\b`, "i"),
  // "Aaj kya banaye?" in Hindi, in either script.
  /\bkya\s+(?:bana(?:ye|yen|yein|en|u|un|oon|na)|pakaye|pakayen)\b/i,
  /क्या\s+(?:बनाएं|बनाएँ|बनाऊं|बनाऊँ|बनाये|बनायें|पकाएं|पकाएँ)/u,
];
/** Eating out, ordering in, or somebody else's part of the kitchen: other answers' questions. */
const ELSEWHERE = /\b(?:restaurants?|caf[eé]s?|eat(?:ing)? out|go(?:ing)? out|near(?:by)?|order|swiggy|zomato|gift|who)\b/i;

export function asksForDishIdeas(utterance: string): DishAsk | null {
  if (ELSEWHERE.test(utterance) || !ASKS.some((asks) => asks.test(utterance))) return null;
  const said = new RegExp(`\\b(${SLOT})\\b`, "i").exec(utterance)?.[1]?.toLowerCase();
  const slot: MealSlot = said === "breakfast" || said === "lunch" ? said : said?.startsWith("snack") ? "snack" : "dinner";
  const day = /\b(?:kal)\b|कल/i.test(utterance) ? "tomorrow" : /\b(tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.exec(utterance)?.[1];
  return { slot, day: !day ? "today" : day.toLowerCase() === "tomorrow" ? "tomorrow" : day.charAt(0).toUpperCase() + day.slice(1).toLowerCase() };
}

const dayWords = (day: string) => (day === "today" || day === "tomorrow" ? day : `on ${day}`);

/** The sentence one tap sends: planned as if it had been typed, with Undo. */
export function planDishUtterance(name: string, ask: DishAsk): string {
  return `Plan ${name} for ${ask.slot} ${dayWords(ask.day)}.`;
}

/** What each dish uses and needs, from the checked ingredients and never from the model's own words about it. */
export function sayDishIdeas(ideas: readonly DishIdea[], ask: DishAsk): string {
  const lines = ideas.map((idea) => {
    const home = idea.ingredients.filter((ingredient) => ingredient.consumableId !== null).map((ingredient) => ingredient.name.toLowerCase());
    const buy = idea.ingredients.filter((ingredient) => ingredient.status === "to_buy").map((ingredient) => ingredient.name.toLowerCase());
    return `- **${idea.name}** — ${idea.totalMinutes} min, with your ${listed(home)}.${buy.length > 0 ? ` To buy: ${listed(buy)}.` : ""}`;
  });
  return `Here's what you could cook for ${ask.slot} ${dayWords(ask.day)}, mostly from what's at home → [Meals](/meals)\n\n${lines.join("\n")}`;
}

/** No idea to offer: why, in one line, and the household's own recipes where it has some. */
export function sayNoDishIdeas(reason: string, recipes: readonly string[]): string {
  const own = recipes.slice(0, 5);
  return own.length > 0 ? `${reason}\n\nFrom your own recipes → [Meals](/meals)\n${own.map((name) => `- **${name}**`).join("\n")}` : `${reason} There are recipes to pick from on [Meals](/meals).`;
}

function listed(names: readonly string[], most = 5): string {
  const shown = names.slice(0, most);
  if (shown.length < names.length) return `${shown.join(", ")} and ${names.length - shown.length} more`;
  return shown.length <= 1 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}
