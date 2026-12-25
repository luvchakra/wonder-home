"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { toErrorBody } from "@wonderhome/core/api/errors";
import { publicEnv } from "@wonderhome/core/config/env";
import { createClient } from "@wonderhome/core/db/server";
import { requireMembership } from "@wonderhome/core/identity/households";
import type { AllergyStop } from "@wonderhome/core/meals/allergy";
import { allergyStop } from "@wonderhome/core/meals/allergy-check";
import type { IngredientLine } from "@wonderhome/core/meals/ingredient-lines";
import { linkIngredients } from "@wonderhome/core/meals/ingredient-links";
import { nutritionPerServing } from "@wonderhome/core/meals/ingredient-nutrition";
import { MEAL_SLOTS } from "@wonderhome/core/meals/meals";
import { addMealIngredients, attachIngredients, createMeal, createRecipe } from "@wonderhome/core/meals/repository";
import { atLocal } from "@wonderhome/core/notifications/timing";

import { dishIdeasFor, type DishIdeasReply } from "@/app/_lib/dish-ideas";

import type { ActionState } from "./actions";

/**
 * Ideas for a meal from what is at home (story 25-018): the screen half of
 * `meals/dish-ideas.ts`. The model only proposes; the rules check every idea
 * against the record before anyone sees it.
 */
const ideasSchema = z.object({ householdId: z.uuid(), slot: z.enum(MEAL_SLOTS), serves: z.number().int().min(1).max(20) });

export async function suggestDishIdeasAction(input: { householdId: string; slot: string; serves: number }): Promise<DishIdeasReply> {
  const parsed = ideasSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "failed", message: "Please try again." };
  const { householdId, slot, serves } = parsed.data;
  try {
    const supabase = await createClient();
    await requireMembership(supabase, householdId);

    return await dishIdeasFor(supabase, { householdId, slot, serves });
  } catch (thrown) {
    return { ok: false, reason: "failed", message: toErrorBody(thrown, "meals").body.error.message };
  }
}

const ideaSchema = z.object({
  name: z.string().trim().min(1).max(80),
  cuisine: z.string().trim().max(40).nullable(),
  totalMinutes: z.number().int().min(5).max(600),
  serves: z.number().int().min(1).max(20),
  method: z.string().trim().max(600).nullable(),
  ingredients: z
    .array(z.object({ name: z.string().trim().min(1).max(60), quantity: z.number().positive().max(10_000).nullable(), unit: z.string().trim().min(1).max(20), consumableId: z.uuid().nullable() }))
    .min(1)
    .max(20),
});

const useSchema = z.object({
  householdId: z.uuid(),
  use: z.enum(["plan", "recipe", "both"]),
  onDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  slot: z.enum(MEAL_SLOTS).optional(),
  readyByTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
});

export type ApplyDishIdeaState = ActionState & { done?: "plan" | "recipe" | "both"; allergy?: AllergyStop };

/**
 * Plans an idea, saves it as a recipe, or both. The browser sends the idea as
 * the person saw it, the same as typing it into Plan a meal; every
 * ingredient's item is checked again here to be this household's
 * (`linkIngredients`), and a saved recipe's nutrients are worked out from
 * them, as Add a recipe does.
 */
export async function applyDishIdeaAction(_previous: ApplyDishIdeaState, formData: FormData): Promise<ApplyDishIdeaState> {
  const parsed = useSchema.safeParse({
    householdId: formData.get("householdId"),
    use: formData.get("use"),
    onDate: formData.get("onDate") || undefined,
    slot: formData.get("slot") || undefined,
    readyByTime: formData.get("readyByTime") || undefined,
  });
  let idea: z.infer<typeof ideaSchema> | null = null;
  try {
    const checked = ideaSchema.safeParse(JSON.parse(String(formData.get("idea") ?? "")));
    idea = checked.success ? checked.data : null;
  } catch {
    idea = null;
  }
  if (!parsed.success || !idea) return { error: "Something is missing. Please try again." };
  const { householdId, use } = parsed.data;
  const planning = use === "plan" || use === "both";
  if (planning && (!parsed.data.onDate || !parsed.data.slot || !parsed.data.readyByTime)) return { error: "Choose the day, the meal and when it should be ready." };

  try {
    const supabase = await createClient();
    const membership = await requireMembership(supabase, householdId);

    // Ideas leave out what the family avoids, but this one came back from the browser: checked again before it is planned.
    if (planning) {
      const allergy = await allergyStop(supabase, { householdId, name: idea.name, typed: idea.ingredients.map((ingredient) => ingredient.name), supabaseUrl: publicEnv().NEXT_PUBLIC_SUPABASE_URL, ok: formData.get("allergyOk") });
      if (allergy) return { allergy };
    }

    const typed: IngredientLine[] = idea.ingredients.map((ingredient) => ({
      name: ingredient.name,
      quantity: ingredient.quantity ?? 1,
      unit: ingredient.quantity === null ? "unit" : ingredient.unit,
      ref: ingredient.consumableId ? `item:${ingredient.consumableId}` : null,
    }));
    const { lines, entries } = await linkIngredients(supabase, { householdId, lines: typed, supabaseUrl: publicEnv().NEXT_PUBLIC_SUPABASE_URL });

    let recipeId: string | null = null;
    if (use === "recipe" || use === "both") {
      const worked = nutritionPerServing(lines, entries, idea.serves);
      const created = await createRecipe(supabase, {
        householdId,
        name: idea.name,
        cuisine: idea.cuisine,
        // Only the whole time is known; nobody has said how much of it is hands-on.
        activeMinutes: idea.totalMinutes,
        totalMinutes: idea.totalMinutes,
        serves: idea.serves,
        method: idea.method,
        source: "WonderHome idea",
        ...(worked ? { caloriesPerServing: worked.caloriesPerServing, proteinGrams: worked.proteinGrams, carbsGrams: worked.carbsGrams, fatGrams: worked.fatGrams } : {}),
        essentialIngredients: lines,
        optionalIngredients: [],
      });
      recipeId = created.id;
    }

    if (planning) {
      const [hours, minutes] = parsed.data.readyByTime!.split(":").map(Number);
      const meal = await createMeal(supabase, {
        householdId,
        name: idea.name,
        slot: parsed.data.slot!,
        onDate: parsed.data.onDate!,
        readyBy: atLocal(parsed.data.onDate!, (hours ?? 0) * 60 + (minutes ?? 0), membership.household.timezone).toISOString(),
        recipeId,
      });
      if (recipeId) await attachIngredients(supabase, householdId, meal.id, recipeId);
      else await addMealIngredients(supabase, { householdId, mealId: meal.id, lines });
    }

    revalidatePath("/meals");
    return {
      done: use,
      notice:
        use === "both"
          ? `Planned, and saved as the recipe "${idea.name}".`
          : use === "plan"
            ? "Added to the plan, with its ingredients."
            : `Saved as the recipe "${idea.name}". It'll be there to pick next time you plan a meal.`,
    };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "meals").body.error.message };
  }
}
