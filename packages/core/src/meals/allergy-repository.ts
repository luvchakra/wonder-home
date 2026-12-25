import type { SupabaseClient } from "@supabase/supabase-js";

import type { AllergyRule } from "./allergy";

/** Every allergy and medical food rule on record, with whose it is; a person no longer in the household has none here. */
export async function listAllergyRules(supabase: SupabaseClient, householdId: string): Promise<AllergyRule[]> {
  const [rules, members] = await Promise.all([
    supabase.from("food_preferences").select("member_id, subject").eq("household_id", householdId).in("kind", ["allergy", "medical"]).limit(200),
    supabase.from("household_members").select("id, display_name, nickname").eq("household_id", householdId).eq("status", "active").limit(100),
  ]);
  // Unread is not "no allergies": the caller stops rather than plan a dish nobody checked.
  if (rules.error || members.error) throw new Error(`listAllergyRules failed: ${rules.error?.code ?? members.error?.code ?? "unknown"}`);
  const names = new Map(((members.data ?? []) as { id: string; display_name: string; nickname: string | null }[]).map((member) => [member.id, member.nickname || member.display_name]));
  return ((rules.data ?? []) as { member_id: string | null; subject: string }[]).flatMap((rule): AllergyRule[] => {
    if (rule.member_id === null) return [{ name: null, food: rule.subject }];
    const name = names.get(rule.member_id);
    return name ? [{ name, food: rule.subject }] : [];
  });
}

/** What a household recipe is made of, every line of it: an optional nut is still a nut. */
export async function recipeIngredientNames(supabase: SupabaseClient, householdId: string, recipeId: string): Promise<string[]> {
  const { data, error } = await supabase.from("recipe_ingredients").select("name").eq("household_id", householdId).eq("recipe_id", recipeId).limit(200);
  if (error) throw new Error(`recipeIngredientNames failed: ${error.code ?? "unknown"}`);
  return ((data ?? []) as { name: string }[]).map((row) => row.name);
}
