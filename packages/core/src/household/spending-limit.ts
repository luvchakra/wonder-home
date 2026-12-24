import type { SupabaseClient } from "@supabase/supabase-js";

import type { MemberType } from "../identity/schemas";
import { conditionMatches, type ConditionalPolicy } from "./configuration";
import { activePolicies } from "./configuration-repository";

/**
 * The spending limit a household writes under Settings → Household → Policies.
 *
 * It never lets anything through: every order needs a person's OK with or
 * without one. What it adds is a second, explicit OK on an order above the
 * limit, asked for on the review and checked again on the server when the
 * order is placed.
 */

/**
 * The only policies people write themselves. Every other `policies` row is one
 * of WonderHome's own settings with its own editor ("AI data use", "Quiet
 * hours", what HomeSend may add…): saved through the policy form it would lose
 * its answers and fall back to the default, so the form, its save and its
 * stand-down all stay inside this category.
 */
export const WRITTEN_POLICY_CATEGORY = "spending";

export type SpendingLimit = { limitMinor: number; currency: string; name: string };

/**
 * The limit in force for one order. A limit narrowed to certain hours wins over
 * the everyday one while it applies; where several apply, the lowest does.
 */
export function spendingLimitIn(
  policies: readonly ConditionalPolicy[],
  context: { hour: number; memberType: MemberType; currency: string },
): SpendingLimit | null {
  const matching = policies.filter(
    (policy) => conditionMatches(policy.condition, context) && typeof policy.rule.limitMinor === "number" && policy.rule.limitMinor >= 0 && currencyOf(policy) === context.currency,
  );
  const narrowed = matching.filter((policy) => policy.condition !== null);
  const limits = (narrowed.length > 0 ? narrowed : matching)
    .map((policy) => ({ limitMinor: policy.rule.limitMinor as number, currency: currencyOf(policy), name: policy.name }))
    .sort((a, b) => a.limitMinor - b.limitMinor);
  return limits[0] ?? null;
}

/** Limits written before the currency was stored were always rupees. */
function currencyOf(policy: ConditionalPolicy): string {
  return typeof policy.rule.currency === "string" ? policy.rule.currency : "INR";
}

export async function loadSpendingLimit(
  supabase: SupabaseClient,
  householdId: string,
  context: { hour: number; memberType: MemberType; currency: string },
): Promise<SpendingLimit | null> {
  return spendingLimitIn(await activePolicies(supabase, householdId, WRITTEN_POLICY_CATEGORY), context);
}

/** Whether an order of this total needs the second OK. A total nobody could read counts as above any limit. */
export function isOverLimit(limit: SpendingLimit | null, totalMinor: number | null): boolean {
  if (!limit) return false;
  return totalMinor === null || totalMinor > limit.limitMinor;
}
