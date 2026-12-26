import type { SupabaseClient } from "@supabase/supabase-js";

import { accountMail } from "../email/auth-email";
import { platformMailer, sendPersistently, singleRecipient, type Mailer } from "../email/mailer";
import { removeWithRetry } from "../household/reset-repository";
import { translatorForRecipient } from "../notifications/deliver";
import { siteOrigin } from "../notifications/email";
import { log } from "../observability/logger";
import { settledSettingsEnv } from "../platform/settings/runtime-env";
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
 * The person is told by email once it is done. Their address goes with the
 * rest, so it is read first and kept only until that email has gone.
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
  mailer?: Mailer | null,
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

    const person = subjectMemberId ? await whoToTell(adminClient, householdId, subjectMemberId) : null;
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
    const done = result as { home_closed?: boolean; account_deleted?: boolean } | null;
    const homeClosed = done?.home_closed === true;
    if (person) await tellThemItIsDone(person, { homeClosed, signInGone: done?.account_deleted === true }, mailer);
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

type ToTell = { email: string; household: string; found: NonNullable<Awaited<ReturnType<typeof translatorForRecipient>>> };

/** The address and language to tell a person in, or null for someone who never signs in. */
async function whoToTell(adminClient: SupabaseClient, householdId: string, memberId: string): Promise<ToTell | null> {
  try {
    const [{ data: home }, { data: member }] = await Promise.all([
      adminClient.from("households").select("name, timezone, region, currency, measurement_system, default_language").eq("id", householdId).maybeSingle(),
      adminClient.from("household_members").select("profile_id, language, date_format, time_format, measurement_system").eq("id", memberId).maybeSingle(),
    ]);
    const profileId = (member as { profile_id: string | null } | null)?.profile_id;
    if (!home || !profileId) return null;
    const { data } = await adminClient.auth.admin.getUserById(profileId);
    const email = data.user?.email ? singleRecipient(data.user.email) : null;
    const found = await translatorForRecipient(home, member);
    return email && found ? { email, household: (home as { name: string }).name, found } : null;
  } catch {
    log.warn("deleted person's address not read", { memberId, allow: ["memberId"] });
    return null;
  }
}

/** The data is gone whether or not the email arrives. */
async function tellThemItIsDone(person: ToTell, outcome: { homeClosed: boolean; signInGone: boolean }, given?: Mailer | null): Promise<void> {
  try {
    const mailer = given === undefined ? platformMailer(await settledSettingsEnv()) : given;
    const { t, preferences } = person.found;
    const mail = accountMail(person.email, { kind: "deletion_done", household: person.household, closesHome: outcome.homeClosed, signInGone: outcome.signInGone }, { t, lang: preferences.language }, siteOrigin());
    const sent = mailer ? await sendPersistently(mailer, mail) : null;
    if (!sent?.ok) log.warn("deletion email not sent", { reason: sent ? sent.reason : "no_mailbox", allow: ["reason"] });
  } catch (thrown) {
    log.warn("deletion email not sent", { reason: thrown instanceof Error ? thrown.name : "unknown", allow: ["reason"] });
  }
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
