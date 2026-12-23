import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";

/**
 * A household's subscription row, handed on within one request.
 *
 * `listMemberships` is the first read of every signed-in screen and brings the
 * subscription with it (same client, same access rules), so `loadSubscription`
 * need not spend a round trip on it afterwards. React's `cache` scopes the
 * store to one server render, and it is keyed by the client that read the row:
 * nothing is kept between requests, and in a route handler, where `cache`
 * keeps nothing, the plan is read as before.
 */
export type SubscriptionRow = { plan_key: string; status: string; current_period_start: string | null };

const offered = cache(() => new WeakMap<SupabaseClient, Map<string, SubscriptionRow | null>>());

export function offerSubscriptionRow(supabase: SupabaseClient, householdId: string, row: SubscriptionRow | null): void {
  const store = offered();
  const rows = store.get(supabase) ?? new Map<string, SubscriptionRow | null>();
  rows.set(householdId, row);
  store.set(supabase, rows);
}

/** The row, null when the household has none, or undefined when nobody has read it in this request. */
export function offeredSubscriptionRow(supabase: SupabaseClient, householdId: string): SubscriptionRow | null | undefined {
  return offered().get(supabase)?.get(householdId);
}
