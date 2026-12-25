import type { GroceryItem } from "@wonderhome/core/commerce/inventory";
import type { Translate, TranslationKey } from "@wonderhome/core/i18n/translate";
import { dateTimeFormat, pluralRules } from "@wonderhome/core/lib/intl";
import { startBy, type Meal, type MealSlot } from "@wonderhome/core/meals/meals";
import { ingredientNames, itemFor, mealIngredientState, servingScale, shortfallItem, type ShortfallItem, type ShortfallNeed } from "@wonderhome/core/meals/shortfall";

import type { MealFormLabels } from "../_components/meal-forms";
import { formatTime } from "../_lib/session";
import type { MealIngredientsLabels } from "./meal-ingredients-sheet";

/**
 * What a planned meal's card shows, worked out on the server and sent as
 * plain words and values. The card is drawn in the browser (`meal-cards.tsx`),
 * its detail only once it is opened: sending every folded card's detail
 * already drawn, with the same words on each, was most of the page's weight
 * (docs/progress/2026-12-25-lighter-bills-and-meals.md).
 */
export type Taste = { taste: "like" | "dislike" | null; likedBy: string | null };

export type MealCardView = {
  id: string;
  name: string;
  /** The dish the thumbs are about: the recipe's name, else the meal's own. */
  dish: string;
  /** The dish's own picture, when there is one. */
  picture: string | null;
  slot: MealSlot;
  onDate: string;
  /** Meal, time and how many to buy: the folded card's one line. */
  line: string[];
  status: string;
  tone: "attention" | "handled" | "neutral";
  /** When it is ready, when to start and who cooks. */
  detail: string[];
  /** WonderHome picked it from the week template (the owner, 2026-10-20). */
  fromTemplate: boolean;
  /** … and the template lists another dish for it. */
  chooseAgain: boolean;
  /** What to buy and whether To Buy has it, or that everything is in; null with no ingredients. */
  stock: { kind: "to_buy"; items: string; note: string; urgent: boolean } | { kind: "all_in"; note: string } | null;
  nutrients: string | null;
  taste: Taste;
  hasRecipe: boolean;
  recipeServes: number | null;
  servings: number | null;
  ingredients: ShortfallNeed[];
  /** Its ingredients' grocery items, as places in the shared kitchen list. */
  kitchen: number[];
  /** For the Change form. */
  readyByTime: string;
  cookMemberId: string | null;
  recipeId: string | null;
};

/** "450 kcal · 18g protein · 55g carbs · 12g fat" in the reader's words; a nutrient not recorded is left out. */
export function nutrientLine(t: Translate, values: { kcal: number; protein: number | null; carbs: number | null; fat: number | null }): string {
  return [
    t("meals.nutrient.kcal", { kcal: values.kcal }),
    values.protein !== null ? t("meals.nutrient.protein", { grams: values.protein }) : null,
    values.carbs !== null ? t("meals.nutrient.carbs", { grams: values.carbs }) : null,
    values.fat !== null ? t("meals.nutrient.fat", { grams: values.fat }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const itemsOf = (meal: Meal, groceries: readonly GroceryItem[]) =>
  meal.ingredients.flatMap((need) => {
    const item = itemFor(need, groceries);
    return item ? [item] : [];
  });

/** The grocery items these meals use, each once: sent once however many meals use it. */
export function kitchenFor(meals: readonly Meal[], groceries: readonly GroceryItem[]): ShortfallItem[] {
  return [...new Set(meals.flatMap((meal) => itemsOf(meal, groceries)))].map(shortfallItem);
}

export function mealCardView(input: {
  t: Translate;
  timezone: string;
  meal: Meal;
  picture: string | null;
  cook: string | null;
  slotName: string;
  groceries: readonly GroceryItem[];
  /** From `kitchenFor`, over the same meals and groceries. */
  kitchen: readonly ShortfallItem[];
  taste: Taste;
  chooseAgain: boolean;
}): MealCardView {
  const { t, timezone, meal } = input;
  const groceries = itemsOf(meal, input.groceries);
  // One reading of the ingredients, the same the Ingredients sheet shows: In
  // Kitchen, already on To Buy, or still to add (owner, 2026-11-20).
  const stock = mealIngredientState({ ingredients: meal.ingredients, scale: servingScale(meal.servings, meal.recipe?.serves), groceries });
  const begin = startBy(meal);
  const toBuy = stock.toBuy.length;
  return {
    id: meal.id,
    name: meal.name,
    dish: meal.recipe?.name ?? meal.name,
    picture: input.picture,
    slot: meal.slot,
    onDate: meal.onDate,
    line: [input.slotName, formatTime(timezone, meal.readyBy), ...(toBuy > 0 ? [t("meals.card.toBuy", { count: toBuy })] : [])],
    status: t(`meals.status.${meal.status}`),
    tone: meal.status === "at_risk" ? "attention" : meal.status === "ready" || meal.status === "eaten" ? "handled" : "neutral",
    detail: [
      t("meals.card.readyBy", { time: formatTime(timezone, meal.readyBy) }),
      ...(begin ? [t("meals.card.start", { time: formatTime(timezone, begin) })] : []),
      input.cook ?? t("meals.card.nobodyAssigned"),
    ],
    fromTemplate: meal.origin === "week_template",
    chooseAgain: input.chooseAgain,
    // The strip names exactly what the line counts. Whether the To Buy list
    // already has them is said in words under it, never implied.
    stock:
      toBuy > 0
        ? {
            kind: "to_buy",
            items: t("meals.card.toBuyList", { items: ingredientNames(stock.toBuy) }),
            note: stock.toAdd.length === 0 ? t("meals.card.allOnList") : t("meals.card.notOnList", { items: ingredientNames(stock.toAdd) }),
            urgent: stock.toAdd.length > 0,
          }
        : meal.ingredients.length > 0
          ? { kind: "all_in", note: t("meals.card.allIn", { count: meal.ingredients.length }) }
          : null,
    nutrients:
      meal.recipe?.caloriesPerServing != null
        ? t("meals.nutrient.perServing", {
            nutrients: nutrientLine(t, {
              kcal: meal.recipe.caloriesPerServing,
              protein: meal.recipe.proteinGrams ?? null,
              carbs: meal.recipe.carbsGrams ?? null,
              fat: meal.recipe.fatGrams ?? null,
            }),
          })
        : null,
    taste: input.taste,
    hasRecipe: Boolean(meal.recipe),
    recipeServes: meal.recipe?.serves ?? null,
    servings: meal.servings ?? null,
    ingredients: meal.ingredients.map(({ name, consumableId, quantity, unit, status }) => ({ name, consumableId, quantity, unit, status })),
    kitchen: groceries.map((item) => input.kitchen.findIndex((known) => known.id === item.id)),
    readyByTime: dateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(meal.readyBy),
    cookMemberId: meal.cookMemberId,
    recipeId: meal.recipe?.id ?? null,
  };
}

/** The Ingredients sheet's words; `title` keeps `{name}` for the meal's own. */
export function mealIngredientsLabels(t: Translate, labels: MealFormLabels, language: string): MealIngredientsLabels {
  return {
    trigger: t("meals.card.ingredients"),
    title: t("grocery.meal.title", { name: "{name}" }),
    lede: t("grocery.meal.lede"),
    servings: t("grocery.meal.servings"),
    servingsHint: t("grocery.meal.servingsHint", { count: "{count}" }),
    needs: t("grocery.meal.needs", { amount: "{amount}" }),
    have: t("grocery.meal.have", { amount: "{amount}" }),
    haveUnknown: t("grocery.meal.haveUnknown"),
    onList: t("grocery.meal.onList", { amount: "{amount}" }),
    add: t("grocery.meal.add", { amount: "{amount}" }),
    estimate: t("grocery.meal.estimate"),
    unmeasured: t("grocery.meal.unmeasured"),
    onListNames: t("grocery.meal.onListNames", { names: "{names}" }),
    inKitchenNames: t("grocery.meal.inKitchenNames", { names: "{names}" }),
    noneOnList: t("grocery.meal.noneOnList"),
    noneInKitchen: t("grocery.meal.noneInKitchen"),
    noIngredients: t("grocery.meal.noIngredients"),
    open: t("grocery.meal.open"),
    failed: t("grocery.meal.failed"),
    addAll: pluralTemplates(t, "grocery.meal.addAll", language),
    added: pluralTemplates(t, "grocery.meal.added", language),
    empty: {
      lede: labels.noIngredientsYet,
      write: labels.writeIngredients,
      rows: labels.rows,
      unitNames: labels.unitNames,
      save: labels.saveIngredients,
      saving: labels.saving,
      orRecipe: labels.orRecipe,
      noRecipe: labels.noRecipe,
      allergy: labels.allergy,
      useRecipe: labels.useRecipe,
    },
  };
}

/** `{category: template}` for one plural key in this language, `{count}` kept for the browser to fill. */
function pluralTemplates(t: Translate, key: string, language: string): Record<string, string> {
  const plural = pluralRules(language);
  const table: Record<string, string> = {};
  for (const sample of [0, 1, 2, 3, 5, 11, 21, 100]) {
    const category = plural.select(sample);
    if (!table[category]) table[category] = t(key as TranslationKey, { count: sample }).replace(String(sample), "{count}");
  }
  return table;
}
