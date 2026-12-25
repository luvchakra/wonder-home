import { describe, expect, it, vi } from "vitest";

import type { GroceryItem } from "@wonderhome/core/commerce/inventory";
import { loadCatalog, translator } from "@wonderhome/core/i18n/translate";
import type { IngredientNeed, Meal } from "@wonderhome/core/meals/meals";

vi.mock("../_lib/session", () => ({ formatTime: (_timezone: string, at: Date) => at.toISOString().slice(11, 16) }));

const t = translator("en", await loadCatalog("en"));
const { kitchenFor, mealCardView } = await import("./meal-card-view");

const item = (id: string, name: string, over: Partial<GroceryItem> = {}): GroceryItem =>
  ({ id, name, category: "staples", unit: "kg", step: null, lowLevel: null, storage: null, note: "Private note", aliases: [], imageUrl: null, imagePath: null, catalog: null, lastPurchasedOn: null, updatedAt: "", stock: null, toBuy: null, ...over }) as GroceryItem;
const need = (name: string, consumableId: string | null = null, over: Partial<IngredientNeed> = {}): IngredientNeed => ({ name, consumableId, quantity: 200, unit: "g", essential: true, status: "needed", substituteName: null, ...over });
const meal = (id: string, ingredients: IngredientNeed[], over: Partial<Meal> = {}): Meal => ({ id, name: `Meal ${id}`, slot: "dinner", onDate: "2026-12-25", readyBy: new Date("2026-12-25T14:30:00Z"), cookMemberId: null, status: "planned", readyAt: null, recipe: null, ingredients, ...over });

const groceries = [item("rice", "Rice"), item("dal", "Dal"), item("curd", "Curd"), item("curd2", "Curd"), item("soap", "Soap")];
const card = (of: Meal, all: Meal[], over: Partial<Parameters<typeof mealCardView>[0]> = {}) =>
  mealCardView({ t, timezone: "Asia/Kolkata", meal: of, picture: null, cook: null, slotName: "Dinner", groceries, kitchen: kitchenFor(all, groceries), taste: { taste: null, likedBy: null }, chooseAgain: false, ...over });

describe("what a meal's card is sent with", () => {
  it("points each meal at its own items in the one shared kitchen list", () => {
    const meals = [meal("a", [need("Dal", "dal"), need("Rice")]), meal("b", [need("Rice", "rice"), need("Saffron")])];
    const kitchen = kitchenFor(meals, groceries);
    expect(kitchen.map((entry) => entry.id)).toEqual(["dal", "rice"]);
    expect(card(meals[0]!, meals).kitchen.map((place) => kitchen[place]!.id)).toEqual(["dal", "rice"]);
    expect(card(meals[1]!, meals).kitchen.map((place) => kitchen[place]!.id)).toEqual(["rice"]);
  });

  it("never picks between two items of one name, even when another meal uses one of them", () => {
    const meals = [meal("a", [need("Curd", "curd")]), meal("b", [need("Curd")])];
    expect(card(meals[1]!, meals).kitchen).toEqual([]);
  });

  it("sends of the kitchen only what the shortfall reads, and only what the meals use", () => {
    const sent = JSON.stringify(kitchenFor([meal("a", [need("Rice", "rice")])], groceries));
    expect(sent).not.toContain("Soap");
    expect(sent).not.toContain("Private note");
  });

  it("counts what to buy, and says whether the list has it", () => {
    const stocked = [item("rice", "Rice", { stock: { quantity: 5000, unit: "g" } as GroceryItem["stock"] }), item("dal", "Dal", { toBuy: { quantity: 1000, unit: "g" } as GroceryItem["toBuy"] }), item("curd", "Curd")];
    const of = meal("a", [need("Rice", "rice"), need("Dal", "dal"), need("Curd", "curd")]);
    const shown = card(of, [of], { groceries: stocked, kitchen: kitchenFor([of], stocked) });
    expect(shown.line).toContain(t("meals.card.toBuy", { count: 2 }));
    expect(shown.stock).toMatchObject({ kind: "to_buy", urgent: true, note: t("meals.card.notOnList", { items: "Curd" }) });
    const listed = meal("b", [need("Dal", "dal")]);
    expect(card(listed, [listed], { groceries: stocked, kitchen: kitchenFor([listed], stocked) }).stock).toMatchObject({ urgent: false, note: t("meals.card.allOnList") });
    const home = meal("c", [need("Rice", "rice")]);
    expect(card(home, [home], { groceries: stocked, kitchen: kitchenFor([home], stocked) }).stock).toMatchObject({ kind: "all_in" });
  });

  it("claims nothing for a meal with no ingredients, recipe or cook", () => {
    const of = meal("a", []);
    const shown = card(of, [of]);
    expect(shown).toMatchObject({ stock: null, nutrients: null, hasRecipe: false, recipeId: null, recipeServes: null, dish: "Meal a" });
    expect(shown.line).toHaveLength(2);
    expect(shown.detail).toEqual([t("meals.card.readyBy", { time: "14:30" }), t("meals.card.nobodyAssigned")]);
  });
});
