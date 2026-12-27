import type { SupabaseClient } from "@supabase/supabase-js";

import { reportError } from "../observability/error-reporter";
import { periodStart } from "./entitlements";
import { freePeriodOpen } from "./free-period";

/** What a new home starts on while everything is free (owner, 2026-12-27). */
export const STARTING_PLAN_KEY = "pro";

/**
 * Puts a home that was just created on Pro while the free period runs, so
 * meals, bills, school, health and voice are there from the first minute.
 * After it, a new home has no row and is on Free, as before.
 *
 * Written as the person who created it, never with the service key: once Pro
 * is sold, the database refuses the row and the home simply starts on Free.
 * Never throws. The home exists either way, and its Admin can still switch.
 */
export async function startOnFreePeriodPlan(supabase: SupabaseClient, householdId: string, now: Date = new Date()): Promise<void> {
  if (!freePeriodOpen(now)) return;
  try {
    const { error } = await supabase.from("household_subscriptions").insert({
      household_id: householdId,
      plan_key: STARTING_PLAN_KEY,
      status: "active",
      current_period_start: periodStart("month", now).toISOString(),
    });
    if (error && error.code !== "42501") throw new Error(`startOnFreePeriodPlan failed: ${error.code ?? "unknown"}`);
  } catch (error) {
    reportError({ message: "A new home was not put on its starting plan", context: { householdId }, cause: error });
  }
}
