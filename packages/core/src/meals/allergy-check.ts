import type { SupabaseClient } from "@supabase/supabase-js";

import { allergyHits, allergyKey, type AllergyStop } from "./allergy";
import { listAllergyRules, recipeIngredientNames } from "./allergy-repository";
import { householdCopyOf } from "./catalog-copy";
import { getCatalogRecipe } from "./recipe-catalog";

/** The dish as it is about to be planned: its name, and wherever what it is made of is known from. */
export type DishToCheck = {
  householdId: string;
  name: string;
  recipeId?: string | null;
  catalogSlug?: string | null;
  /** Ingredients written by hand. */
  typed?: readonly string[];
  supabaseUrl: string;
};

/**
 * Who a dish is not safe for, or null. The one check behind every way a meal
 * is planned or changed (HOME-20): a screen, a recipe's own page, the API or
 * HomeTalk. `allergy-check.test.ts` holds every file that plans a meal to it.
 * It throws when a rule or a recipe cannot be read, so nothing is planned
 * that nobody checked.
 */
export async function mealAllergy(supabase: SupabaseClient, dish: DishToCheck): Promise<AllergyStop | null> {
  const [rules, own, catalog] = await Promise.all([
    listAllergyRules(supabase, dish.householdId),
    dish.recipeId ? recipeIngredientNames(supabase, dish.householdId, dish.recipeId) : [],
    dish.catalogSlug ? catalogIngredientNames(supabase, dish.householdId, dish.catalogSlug, dish.supabaseUrl) : [],
  ]);
  const hits = allergyHits({ name: dish.name, ingredients: [...own, ...catalog, ...(dish.typed ?? [])] }, rules);
  return hits.length === 0 ? null : { hits, key: allergyKey(hits) };
}

/** The same, unless the person already said yes to exactly these people and these ingredients. */
export async function allergyStop(supabase: SupabaseClient, dish: DishToCheck & { ok: unknown }): Promise<AllergyStop | null> {
  const found = await mealAllergy(supabase, dish);
  return found && found.key !== dish.ok ? found : null;
}

/** What planning a WonderHome dish would put on the plate: the household's own version where it has one, which it may have changed. */
async function catalogIngredientNames(supabase: SupabaseClient, householdId: string, slug: string, supabaseUrl: string): Promise<string[]> {
  const dish = await getCatalogRecipe(supabase, slug, supabaseUrl);
  if (!dish) return [];
  const copy = await householdCopyOf(supabase, householdId, dish);
  return copy ? recipeIngredientNames(supabase, householdId, copy.id) : dish.ingredients.map((line) => line.name);
}
