import type { GroceryItem } from "../commerce/inventory";
import { compatible, normalizeUnit, roundQuantity, stepInBase, subtractAmounts, toBase, type Amount } from "../commerce/units";
import type { IngredientNeed } from "./meals";

/**
 * What a planned meal is short of (HomeFood 25-003a, design
 * GROCERIES-PANTRY-HOMETALK-PHASE0.md §3.5).
 *
 * For each ingredient: what the meal needs, scaled to the servings planned,
 * minus what is at home, minus what is already on the list. Only the gap is
 * offered, so nothing is ever bought twice. All of it is arithmetic someone
 * can follow (rule 9), done in `units.ts`, and it never claims stock it does
 * not know:
 *
 * - **Measured** — the recipe gives an amount that converts to the item's
 *   unit ("200 g" of an item kept in kg). The gap is exact.
 * - **Estimate** — nobody has said how much is at home. Only the list is
 *   subtracted, and the line says it is an estimate.
 * - **Not measured** — the recipe names the ingredient but gives no amount
 *   it can be measured in ("1 unit" of rice). Some at home, or some already on
 *   the list, counts as covered; none (or none known) offers one usual step
 *   of the item ("1 packet"), never a made-up quantity.
 *
 * An ingredient the household said it has, or swapped for something else, is
 * not counted. Pure: the screen shows it as the person changes the servings,
 * and the server works it out again before anything is written.
 */

/** What working out a shortfall reads of a grocery item, and all a screen needs to send for it. */
export type ShortfallItem = Pick<GroceryItem, "id" | "name" | "aliases" | "unit" | "step"> & { stock: Amount | null; toBuy: Amount | null };

/** What working out a shortfall reads of an ingredient; whether it is essential, or what replaced it, is not part of it. */
export type ShortfallNeed = Pick<IngredientNeed, "name" | "consumableId" | "quantity" | "unit" | "status">;

export function shortfallItem(item: GroceryItem): ShortfallItem {
  const amount = (of: Amount | null): Amount | null => (of ? { quantity: of.quantity, unit: of.unit } : null);
  return { id: item.id, name: item.name, aliases: item.aliases, unit: item.unit, step: item.step, stock: amount(item.stock), toBuy: amount(item.toBuy) };
}

export type ShortfallBasis = "measured" | "estimate" | "unmeasured";

export type ShortfallLine = {
  /** The ingredient as the recipe names it. */
  name: string;
  /** The grocery item it is, when the household tracks one. */
  itemId: string | null;
  /** What the meal needs, scaled; null when the recipe gives no measurable amount. */
  need: Amount | null;
  /** What is at home; null when nobody has said. */
  have: Amount | null;
  /** What is already on the list. */
  onList: Amount | null;
  /** What to add to the list; null when nothing is needed. */
  short: Amount | null;
  basis: ShortfallBasis;
};

export type MealShortfalls = {
  /** Lines with something to add, in the recipe's order. */
  short: ShortfallLine[];
  /** Lines the home or the list already covers. */
  covered: ShortfallLine[];
  /** The factor the recipe's amounts were multiplied by. */
  scale: number;
};

/** How many servings the recipe's amounts are for, and how many are planned → the factor. */
export function servingScale(planned: number | null | undefined, recipeServes: number | null | undefined): number {
  if (!planned || !recipeServes || planned <= 0 || recipeServes <= 0) return 1;
  return planned / recipeServes;
}

/** The household's item for an ingredient: by its link, else by name or alias, exactly. */
export function itemFor<Item extends Pick<ShortfallItem, "id" | "name" | "aliases">>(need: Pick<IngredientNeed, "name" | "consumableId">, groceries: readonly Item[]): Item | null {
  if (need.consumableId) {
    const linked = groceries.find((item) => item.id === need.consumableId);
    if (linked) return linked;
  }
  const word = need.name.trim().toLocaleLowerCase();
  const named = groceries.filter((item) => item.name.toLocaleLowerCase() === word || item.aliases.some((alias) => alias.toLocaleLowerCase() === word));
  // Two items answering to one name is a question, not a pick.
  return named.length === 1 ? named[0]! : null;
}

/** A recipe amount someone can measure: a real unit, not the default "unit" placeholder. */
function measured(need: Pick<IngredientNeed, "quantity" | "unit">): Amount | null {
  // Checked before normalizing: `normalizeUnit` reads "unit" as pieces, which made every unmeasured line "1 pc".
  if (need.unit.trim().toLowerCase() === "unit") return null;
  const unit = normalizeUnit(need.unit);
  if (!unit || !(need.quantity > 0)) return null;
  return { quantity: need.quantity, unit };
}

export function mealShortfalls(input: { ingredients: readonly ShortfallNeed[]; scale: number; groceries: readonly ShortfallItem[] }): MealShortfalls {
  const short: ShortfallLine[] = [];
  const covered: ShortfallLine[] = [];
  for (const need of input.ingredients) {
    if (need.status === "have" || need.status === "substituted") continue;
    const line = lineFor(need, input.scale, input.groceries);
    (line.short ? short : covered).push(line);
  }
  return { short, covered, scale: input.scale };
}

function lineFor(need: ShortfallNeed, scale: number, groceries: readonly ShortfallItem[]): ShortfallLine {
  const item = itemFor(need, groceries);
  const amount = measured(need);
  const scaled = amount ? { quantity: roundQuantity(amount.quantity * scale), unit: amount.unit } : null;
  const have = item?.stock ? { quantity: item.stock.quantity, unit: item.stock.unit } : null;
  const onList = item?.toBuy ? { quantity: item.toBuy.quantity, unit: item.toBuy.unit } : null;
  const base = { name: need.name, itemId: item?.id ?? null, have, onList };

  // A measured amount that converts to the item (or any amount, when nothing is tracked yet).
  if (scaled && (!item || compatible(scaled.unit, item.unit))) {
    const needed = toBase(scaled.quantity, scaled.unit);
    let gap: Amount | null = needed;
    if (have) gap = subtractAmounts(gap, have);
    if (gap && onList) gap = subtractAmounts(gap, onList);
    const left = gap && gap.quantity > 0 ? { quantity: gap.quantity, unit: gap.unit } : null;
    return { ...base, need: needed, short: left, basis: have ? "measured" : "estimate" };
  }

  // No amount to measure: some at home or on the list covers it; none adds one usual step.
  const some = (have && have.quantity > 0) || (onList && onList.quantity > 0);
  const step = item ? stepInBase(item.unit, item.step) : { quantity: 1, unit: "pcs" };
  return { ...base, need: null, short: some ? null : step, basis: have ? "unmeasured" : "estimate" };
}

/**
 * Where each of a meal's ingredients stands — the one reading the meal card's
 * line, its strip and the Ingredients sheet all show (owner, 2026-11-20:
 * "contradicting messages"). Before this, the card read each ingredient's
 * stored status and the sheet read the household's stock and To Buy list, so
 * one meal could be "still to get" and "already covered" at once.
 *
 * - **in_kitchen** — the household said it has it (or swapped it), or what is
 *   in the kitchen covers the need on its own.
 * - **on_list** — still to buy, but the To Buy list already covers it:
 *   nothing to add.
 * - **to_add** — still to buy, and the list does not cover it yet.
 *
 * `toBuy` is on_list + to_add: the number the card says, and exactly the
 * names its strip lists (rule 9).
 */
export type IngredientState = "in_kitchen" | "on_list" | "to_add";

export type MealIngredientState = {
  lines: { name: string; state: IngredientState; line: ShortfallLine | null }[];
  inKitchen: string[];
  onList: string[];
  toAdd: string[];
  /** Everything still to buy (on_list and to_add), in the recipe's order. */
  toBuy: string[];
  plan: MealShortfalls;
};

export function mealIngredientState(input: { ingredients: readonly ShortfallNeed[]; scale: number; groceries: readonly ShortfallItem[] }): MealIngredientState {
  const plan = mealShortfalls(input);
  const byName = new Map<string, ShortfallLine>();
  for (const line of [...plan.short, ...plan.covered]) byName.set(line.name, line);
  const lines: MealIngredientState["lines"] = [];
  for (const need of input.ingredients) {
    if (need.status === "have" || need.status === "substituted") {
      lines.push({ name: need.name, state: "in_kitchen", line: null });
      continue;
    }
    const line = byName.get(need.name) ?? lineFor(need, input.scale, input.groceries);
    lines.push({ name: need.name, state: line.short ? "to_add" : kitchenCovers(line) ? "in_kitchen" : "on_list", line });
  }
  const named = (state: IngredientState) => lines.filter((entry) => entry.state === state).map((entry) => entry.name);
  return {
    lines,
    inKitchen: named("in_kitchen"),
    onList: named("on_list"),
    toAdd: named("to_add"),
    toBuy: lines.filter((entry) => entry.state !== "in_kitchen").map((entry) => entry.name),
    plan,
  };
}

/** A covered line the kitchen alone covers, without counting the list. */
function kitchenCovers(line: ShortfallLine): boolean {
  if (!line.have || !(line.have.quantity > 0)) return false;
  if (!line.need) return true;
  const gap = subtractAmounts(line.need, line.have);
  return gap !== null && !(gap.quantity > 0);
}

/**
 * Ingredient names joined for one line of text. Not with commas: catalog
 * names carry their own ("Batter, Idli"), so a comma list made two
 * ingredients read as three.
 */
export function ingredientNames(names: readonly string[]): string {
  return names.join(" · ");
}
