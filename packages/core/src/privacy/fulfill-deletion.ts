import type { SupabaseClient } from "@supabase/supabase-js";

import { removeWithRetry } from "../household/reset-repository";
import { log } from "../observability/logger";
import { dispatchWebhookEvent } from "../webhooks/dispatch";

/**
 * Carrying out a matured deletion request (story 16-007).
 *
 * The database part is one transaction, `public.fulfill_member_deletion`: every
 * row that is about the person goes (their contact details, health, HomeTalk
 * conversations, messages, school records, what they sent in), what the
 * household shares stays with nobody in charge of it, their member row is
 * emptied to "Removed member" so shared records still point somewhere, and
 * their sign-in goes when this was their only home. It either all happens or
 * none of it does, and a request that failed stays pending for the next night.
 *
 * An owner nobody can take over from closes the home with it: everything Reset
 * home clears goes in the same transaction. While another adult who signs in
 * is there (`is_owner`), or a provider still charges for the plan
 * (`paid_plan`), the request waits instead, and is tried again every night.
 *
 * What goes, what is unassigned and what is kept, with the reason, is
 * `member-deletion.json`; `scripts/test-member-deletion-rls.mjs` fails when a
 * new table names a member and nobody has decided. Words other people wrote
 * that happen to mention the person are not rewritten, and the Privacy screen
 * says so.
 *
 * Files are outside the transaction, so it lists them in
 * `privacy_file_removals`, and a row leaves that list only once Storage has
 * removed the file.
 */

type Row = Record<string, unknown>;

export type DeletionFulfillmentOutcome = {
  requestId: string;
  householdId: string;
  subjectMemberId: string | null;
  fulfilled: boolean;
  error?: string;
};

/** Every deletion request past its `acts_at` and still pending, then every file still waiting to go. */
export async function fulfillMaturedDeletions(
  adminClient: SupabaseClient,
  now: Date = new Date(),
): Promise<DeletionFulfillmentOutcome[]> {
  const { data, error } = await adminClient
    .from("privacy_requests")
    .select("id, household_id, subject_member_id")
    .eq("kind", "deletion")
    .eq("status", "pending")
    .lte("acts_at", now.toISOString());

  if (error) throw new Error(`fulfillMaturedDeletions lookup failed: ${error.code ?? "unknown"}`);

  const outcomes: DeletionFulfillmentOutcome[] = [];

  for (const row of (data ?? []) as Row[]) {
    const requestId = row.id as string;
    const householdId = row.household_id as string;
    const subjectMemberId = (row.subject_member_id as string | null) ?? null;

    const { data: result, error: failed } = await adminClient.rpc("fulfill_member_deletion", { p_request_id: requestId });
    if (failed) {
      const waitsFor = /\b(is_owner|paid_plan)\b/.exec(failed.message ?? "")?.[1];
      if (waitsFor) {
        log.info("deletion request waits", { requestId, reason: waitsFor, allow: ["requestId", "reason"] });
        outcomes.push({ requestId, householdId, subjectMemberId, fulfilled: false, error: waitsFor });
        continue;
      }
      const reason = failed.code ?? "unknown";
      log.error("deletion fulfillment failed", { requestId, reason, allow: ["requestId", "reason"] });
      outcomes.push({ requestId, householdId, subjectMemberId, fulfilled: false, error: reason });
      continue;
    }

    outcomes.push({ requestId, householdId, subjectMemberId, fulfilled: true });
    // A closed home has no endpoint left to tell.
    const homeClosed = (result as { home_closed?: boolean } | null)?.home_closed === true;
    if (subjectMemberId && !homeClosed) {
      // The data is gone whether or not the household's own endpoint hears of it.
      await dispatchWebhookEvent({
        householdId,
        eventType: "privacy.deletion_fulfilled",
        data: { memberId: subjectMemberId },
      }).catch(() => log.warn("deletion webhook not queued", { requestId, allow: ["requestId"] }));
    }
  }

  await removeWaitingFiles(adminClient);
  return outcomes;
}

/** Empties the list of files to remove. Anything Storage refuses stays on it and is tried again the next night. */
export async function removeWaitingFiles(adminClient: SupabaseClient): Promise<{ removed: number; left: number }> {
  const { data, error } = await adminClient.from("privacy_file_removals").select("id, bucket, path").order("created_at").limit(1000);
  if (error) {
    // Before the migration reaches this database there is no list, and nothing on it.
    if (error.code === "PGRST205" || error.code === "42P01") return { removed: 0, left: 0 };
    log.error("deleted person's files not read", { reason: error.code ?? "unknown", allow: ["reason"] });
    return { removed: 0, left: 0 };
  }

  const waiting = (data ?? []) as { id: string; bucket: string; path: string }[];
  let removed = 0;
  for (const bucket of new Set(waiting.map((file) => file.bucket))) {
    const files = waiting.filter((file) => file.bucket === bucket);
    const left = new Set(await removeWithRetry((paths) => adminClient.storage.from(bucket).remove(paths), files.map((file) => file.path)));
    const gone = files.filter((file) => !left.has(file.path)).map((file) => file.id);
    if (gone.length === 0) continue;
    const { error: unlisted } = await adminClient.from("privacy_file_removals").delete().in("id", gone);
    if (!unlisted) removed += gone.length;
  }

  const left = waiting.length - removed;
  if (left > 0) log.error("deleted person's files still in storage", { count: left, allow: ["count"] });
  return { removed, left };
}
