import type { SupabaseClient } from "@supabase/supabase-js";

import { hashInvitationToken } from "../identity/invitations";
import { log } from "../observability/logger";
import { parseMemberSource } from "./member-source";

/**
 * Saves where a new account came from, once (HOME-99). The database holds the
 * rules nobody can go round (`public.record_member_source`): only an account
 * made in the last day, the first record stands, someone a household invited
 * is always "share", and nothing is kept about a child.
 *
 * Returns whether the answer is settled, saved or not: false only when it
 * couldn't be asked. It never throws, so a sign-up is never stopped by it.
 */
export async function recordMemberSource(admin: () => SupabaseClient, userId: string, sent: unknown, next?: unknown): Promise<boolean> {
  const found = parseMemberSource(sent);
  if (!found) return true;
  try {
    const token = typeof next === "string" ? /^\/invite\/([^/?#]{1,200})/.exec(next)?.[1] : undefined;
    const { error } = await admin()
      .rpc("record_member_source", {
        p_user_id: userId,
        p_source: found.source,
        p_medium: found.medium,
        p_campaign: found.campaign,
        p_landing: found.landing,
        p_invitation_hash: token ? await hashInvitationToken(token) : null,
      })
      .abortSignal(AbortSignal.timeout(3000));
    if (!error) return true;
    log.warn("member source not saved", { reason: error.code ?? "unknown" });
  } catch {
    log.warn("member source not saved", { reason: "unreachable" });
  }
  return false;
}
