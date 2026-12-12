import type { SupabaseClient } from "@supabase/supabase-js";

import { savePolicy } from "../household/configuration-repository";

/**
 * "Every reply in the AI's words" (plan "AI for every decision", phase 4:
 * T8, T9, T10). Off by default, which keeps the balance the owner chose on
 * 2026-12-10 ("a balanced use of AI and rule based replies … the time it
 * takes"): short replies and confirmations are said by the rules at once.
 * On, the household's model says every reply HomeTalk's rules found,
 * confirmations, opened screens and places included, with a longer wait
 * allowed. Either way each reworded reply is checked (`homebrain/reword.ts`:
 * `validate.ts`, every detail kept, the reply style) and the rules' words
 * stand when it fails; failures, refusals and "Why?" stay plain.
 *
 * One versioned row in `policies`, category `ai_autonomy`, Admins only, like
 * "Ask before acting on what I say". A failure to read it is off: the faster
 * answer, never a different one.
 */

export const AI_WORDS_POLICY_NAME = "Every HomeTalk reply in the AI's words";

export async function loadAiWords(supabase: SupabaseClient, householdId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("policies")
    .select("rule")
    .eq("household_id", householdId)
    .eq("category", "ai_autonomy")
    .eq("name", AI_WORDS_POLICY_NAME)
    .eq("active", true)
    .maybeSingle();
  if (error || !data) return false;
  return (data as { rule: { on?: unknown } | null }).rule?.on === true;
}

export async function saveAiWords(
  supabase: SupabaseClient,
  input: { householdId: string; actorMemberId: string; on: boolean },
): Promise<{ id: string; downstream: string[] }> {
  return savePolicy(supabase, {
    householdId: input.householdId,
    actorMemberId: input.actorMemberId,
    category: "ai_autonomy",
    name: AI_WORDS_POLICY_NAME,
    rule: { on: input.on },
  });
}
