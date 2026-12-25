import type { SupabaseClient } from "@supabase/supabase-js";

import { log } from "../observability/logger";

/**
 * The wording at `/legal` that "you agree to our terms and privacy" points to.
 * Change it whenever that page's words change (not for a new legal name or
 * address saved in Platform admin), so a record always names what
 * the person could read. "notice": the page still says formal terms are not
 * published; publishing them (HOME-03) needs a new version here, and a way to
 * ask the people who already have an account.
 */
export const TERMS_VERSION = "notice-2026-12-25";

export type SignUpMethod = "email" | "google" | "phone";

/** How long after an account appears a sign-in still counts as its sign-up. */
const JUST_CREATED_MS = 15 * 60_000;

/** Whether this sign-in made the account: the one moment the terms line was what they went past. */
export function justCreated(user: { created_at?: string | null }, now = Date.now()): boolean {
  const created = Date.parse(user.created_at ?? "");
  return Number.isFinite(created) && now - created < JUST_CREATED_MS;
}

/**
 * Records that a new account agreed to the current terms. The first record
 * stands: a second call for the same version changes nothing. A failure is
 * logged and never stops the sign-up.
 */
export async function recordTermsAcceptance(admin: SupabaseClient, userId: string, method: SignUpMethod): Promise<boolean> {
  try {
    const { error } = await admin
      .from("terms_acceptances")
      .upsert({ user_id: userId, version: TERMS_VERSION, method }, { onConflict: "user_id,version", ignoreDuplicates: true });
    if (!error) return true;
    log.error("terms acceptance not recorded", { reason: error.code ?? "unknown", method });
  } catch {
    log.error("terms acceptance not recorded", { reason: "unreachable", method });
  }
  return false;
}
