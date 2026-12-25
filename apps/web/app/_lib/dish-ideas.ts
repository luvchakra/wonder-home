import type { SupabaseClient } from "@supabase/supabase-js";

import { readHouseholdKey } from "@wonderhome/core/ai/credentials";
import { createDishIdeaModel } from "@wonderhome/core/ai/dish-idea-model";
import { currentPlatformKey, resolveModelKey } from "@wonderhome/core/ai/model-key";
import { routeToProvider } from "@wonderhome/core/ai/privacy";
import { loadDataUse } from "@wonderhome/core/ai/privacy-repository";
import { consume, may } from "@wonderhome/core/billing/repository";
import { suggestDishIdeas } from "@wonderhome/core/meals/dish-idea-service";
import type { DishIdea } from "@wonderhome/core/meals/dish-ideas";

/**
 * Ideas for a meal from what is at home (25-018), with every gate in front of
 * them: the plan, the household's key and its data-use agreement, and the
 * allowance. The one way in for both doors, Meals' own button and HomeTalk's
 * "what can we cook tonight?" (2026-12-23), so they can never disagree.
 */
export type DishIdeasReply =
  | { ok: true; ideas: DishIdea[] }
  | { ok: false; reason: "no_provider" | "not_allowed" | "nothing_at_home" | "none" | "limit" | "failed"; message: string };

export async function dishIdeasFor(
  supabase: SupabaseClient,
  input: { householdId: string; slot: string; serves: number; /** A HomeTalk turn was already counted when it was sent. */ alreadyCounted?: boolean },
): Promise<DishIdeasReply> {
  const { householdId, slot, serves } = input;
  const planning = await may(supabase, householdId, "meals.planning");
  if (!planning.allowed) return { ok: false, reason: "not_allowed", message: planning.reason };

  const key = resolveModelKey(await readHouseholdKey(householdId).catch(() => null), await currentPlatformKey());
  const policy = await loadDataUse(supabase, householdId);
  // What is at home is ordinary household content; the gate decides whether any of it may leave.
  const route = routeToProvider({ provider: key.provider, keySource: key.source, policy, hasContent: true });
  if (!route.ok || !key.provider || !key.key) {
    return route.ok || route.code === "no_provider_configured"
      ? { ok: false, reason: "no_provider", message: "Ideas need the AI assistant, which isn't set up for this household yet. An Admin can set it up in Settings → AI Assistant." }
      : { ok: false, reason: "not_allowed", message: route.reason };
  }

  if (!input.alreadyCounted) {
    // A model call is spent from the same allowance a HomeTalk message is.
    const spent = await consume(supabase, householdId, "conversation.text").catch(() => may(supabase, householdId, "conversation.text"));
    if (!spent.allowed) return { ok: false, reason: "limit", message: spent.reason };
  }

  const result = await suggestDishIdeas(supabase, { householdId, slot, serves, model: createDishIdeaModel(key.provider, key.key), healthMayLeave: policy.allowedClasses.includes("health") });
  if (result.status === "nothing_at_home") {
    return { ok: false, reason: "nothing_at_home", message: "Nothing is on record as being at home yet. Add what you have in Groceries, and ideas can start from it." };
  }
  if (result.status === "none") {
    return { ok: false, reason: "none", message: "No idea fitted what is at home and what the family avoids. Try another meal, or add more of what you have in Groceries." };
  }
  return { ok: true, ideas: result.ideas };
}
