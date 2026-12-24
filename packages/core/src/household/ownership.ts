import type { SupabaseClient } from "@supabase/supabase-js";

import { adminClientFor, type AdminGrant } from "../db/admin-context";
import { log } from "../observability/logger";

/**
 * Handing the home to another adult.
 *
 * The owner is the one person who always stays an Admin and who alone can
 * reset the home, so an owner who wants to leave, or have their data deleted,
 * hands that over first. The caller has checked the owner and a fresh step-up;
 * the grant can only be minted for the owner (`adminGrant.householdOwner`), and
 * `public.transfer_household_ownership` checks the owner and the new one again.
 */

export type OwnerCandidate = { memberId: string; name: string };

export type TransferOutcome = "ok" | "not_owner" | "not_eligible" | "not_available" | "failed";

/** The adults who could take over: in the home now, with their own sign-in, and not about to leave. */
export async function ownerCandidates(supabase: SupabaseClient, householdId: string, ownerMemberId: string): Promise<OwnerCandidate[]> {
  const [members, leaving] = await Promise.all([
    supabase
      .from("household_members")
      .select("id, display_name, nickname, nickname_preferred")
      .eq("household_id", householdId)
      .eq("status", "active")
      .eq("member_type", "adult")
      .not("profile_id", "is", null)
      .neq("id", ownerMemberId)
      .order("created_at", { ascending: true })
      .limit(50),
    supabase.from("privacy_requests").select("subject_member_id").eq("household_id", householdId).eq("kind", "deletion").in("status", ["pending", "ready"]).limit(100),
  ]);
  if (members.error) throw new Error(`ownerCandidates failed: ${members.error.code ?? "unknown"}`);

  const gone = new Set(((leaving.data ?? []) as { subject_member_id: string | null }[]).map((row) => row.subject_member_id));
  return ((members.data ?? []) as { id: string; display_name: string; nickname: string | null; nickname_preferred: boolean | null }[])
    .filter((row) => !gone.has(row.id))
    .map((row) => ({ memberId: row.id, name: row.nickname_preferred && row.nickname?.trim() ? row.nickname.trim() : row.display_name }));
}

export async function transferOwnership(
  grant: AdminGrant,
  input: { householdId: string; actorProfileId: string; newOwnerMemberId: string },
): Promise<TransferOutcome> {
  const { error } = await adminClientFor(grant, input.householdId).rpc("transfer_household_ownership", {
    p_household_id: input.householdId,
    p_actor_profile_id: input.actorProfileId,
    p_new_owner_member_id: input.newOwnerMemberId,
  });
  if (!error) return "ok";
  if (error.code === "PGRST202") return "not_available";
  if (/not_owner/.test(error.message ?? "")) return "not_owner";
  if (/not_eligible/.test(error.message ?? "")) return "not_eligible";
  log.error("ownership not handed over", { reason: error.code ?? "unknown", allow: ["reason"] });
  return "failed";
}
