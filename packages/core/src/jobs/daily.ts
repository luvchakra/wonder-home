import type { SupabaseClient } from "@supabase/supabase-js";

import { pruneExpiredReplies } from "../api/idempotency";
import { importOpenFoodFacts, todaysQueries, type ImportReport } from "../commerce/catalog-import";
import { runAutopay } from "../finance/autopay";
import { pruneExpiredShareHandoffs } from "../homesend/share-handoff";
import { log } from "../observability/logger";
import { listEmailsInPortal } from "../platform/owner-emails";
import { settledSettingsEnv } from "../platform/settings/runtime-env";
import { purgeSoftDeleted, runRetentionCleanup, type CleanupSummary } from "../privacy/cleanup";
import { cleanSetAsideHomeSend, cleanSettledNotifications } from "../privacy/cleanup-direct";
import { cleanPlatformRetention } from "../privacy/cleanup-platform";
import { fulfillMaturedDeletions } from "../privacy/fulfill-deletion";
import { purgeExpired, summarise } from "../privacy/purge";

/**
 * The nightly retention sweeps, which email nobody but the person whose deletion was carried out (story 15-007 and
 * the sweeps folded in beside it): the published retention schedule, staged
 * share handoffs, matured deletion requests, the household's own cleanup
 * window (hiding passed entries, deleting them for good 30 days later, and
 * deleting settled notifications and set-aside HomeSend items), WhatsApp
 * messages and feedback past the times set in Platform admin, old event
 * rows, copies of replies kept for a retry once their day is over, a few grocery catalog staples from Open Food Facts, and bills paid by
 * autopay recorded on their due date (11-024; it writes the record only, and
 * the notice sweep tells the bill's owner).
 *
 * Moved out of `/api/v1/platform/retention` (2026-11-07) so the GitHub runner
 * can do it with nothing but the database; the route still does it whenever
 * the runner has not (`daily.retention` heartbeat). The parts of that route
 * that send notifications or need the app (health reminders, the reminder
 * reconcile, the retry queue, payments) stay on Vercel.
 *
 * Every step is idempotent: a second run on the same day deletes what is
 * newly past its window, nothing twice. Counts only come back.
 */
export type RetentionSweepResult = {
  swept: { table: string; deleted: number; error?: string }[];
  deletionsFulfilled: number;
  /** -1 when the lookup itself failed. */
  deletionsFailed: number;
  cleanup: CleanupSummary | { error: string };
  /** Hidden entries deleted for good, once their 30 days were up. */
  purge: CleanupSummary | { error: string };
  /** Settled notifications and set-aside HomeSend items deleted on the household's window. */
  direct: CleanupSummary[] | { error: string };
  /** WhatsApp messages and feedback deleted on the times set in Platform admin. */
  platform: CleanupSummary | { error: string };
  catalog: ImportReport | null;
  /** Bills recorded as paid by autopay today (11-024), Checking with Undo. */
  autopay: { households: number; marked: number; failed: number } | { error: string };
  /** True when any part failed (the route answers 207, the runner exits non-zero). */
  partial: boolean;
};

export type RetentionDeps = { fetch?: typeof fetch };

export async function runRetentionSweeps(admin: SupabaseClient, now: Date = new Date(), deps: RetentionDeps = {}): Promise<RetentionSweepResult> {
  const outcomes = await purgeExpired(admin, now);

  // Staged, pre-account share content has its own fixed 30-minute window
  // (`pruneExpiredShareHandoffs`), not the day-scale published schedule.
  let handoffsDeleted = 0;
  let handoffsError: string | undefined;
  try {
    handoffsDeleted = await pruneExpiredShareHandoffs(admin);
  } catch (thrown) {
    handoffsError = thrown instanceof Error ? thrown.message : "unknown";
  }

  // A matured deletion request acts on its own `acts_at`, not an age cutoff.
  let deletionsFulfilled = 0;
  let deletionsFailed = 0;
  try {
    const deletionOutcomes = await fulfillMaturedDeletions(admin, now);
    deletionsFulfilled = deletionOutcomes.filter((outcome) => outcome.fulfilled).length;
    deletionsFailed = deletionOutcomes.filter((outcome) => !outcome.fulfilled).length;
  } catch (thrown) {
    deletionsFailed = -1;
    log.error("deletion fulfillment sweep failed", { reason: thrown instanceof Error ? thrown.message : "unknown", allow: ["reason"] });
  }

  // The household's own retention window on records a person created (`docs/data-retention.md`). The purge runs
  // before the hiding, and each part on its own: one failing never stops the others.
  const part = async <T>(name: string, run: () => Promise<T>): Promise<T | { error: string }> => {
    try {
      return await run();
    } catch (thrown) {
      const reason = thrown instanceof Error ? thrown.message : "unknown";
      log.error(`${name} failed`, { reason, allow: ["reason"] });
      return { error: reason };
    }
  };
  const purge = await part("retention purge", () => purgeSoftDeleted(admin, now));
  const cleanup = await part("retention cleanup", () => runRetentionCleanup(admin, now));
  const direct = await part("retention direct cleanup", async () => [await cleanSettledNotifications(admin, now), await cleanSetAsideHomeSend(admin, now)]);
  // WhatsApp messages and feedback, on the times staff set (15-017).
  const platform = await part("retention platform cleanup", () => cleanPlatformRetention(admin, now));

  const dayAgo = new Date(now.getTime() - 86_400_000).toISOString();
  const ninetyDaysAgo = new Date(now.getTime() - 90 * 86_400_000).toISOString();
  const counters = await admin.from("rate_limit_counters").delete({ count: "exact" }).lt("window_start", dayAgo);
  const keptReplies = await pruneExpiredReplies(admin, now);
  const emailEvents = await admin.from("homesend_email_events").delete({ count: "exact" }).lt("created_at", ninetyDaysAgo);
  const channelEvents = await admin.from("hometalk_channel_events").delete({ count: "exact" }).lt("created_at", ninetyDaysAgo);
  const whatsappEvents = await admin.from("whatsapp_events").delete({ count: "exact" }).lt("created_at", ninetyDaysAgo);
  // A connect code is useful for fifteen minutes; a day later it is only a hash to keep.
  const linkRequests = await admin.from("whatsapp_link_requests").delete({ count: "exact" }).lt("expires_at", dayAgo);

  const swept = [
    ...outcomes.map(({ table, deleted, error }) => ({ table, deleted, error })),
    { table: "homesend_share_handoffs", deleted: handoffsDeleted, error: handoffsError },
    { table: "rate_limit_counters", deleted: counters.count ?? 0, error: counters.error?.code },
    { table: "idempotency_keys", ...keptReplies },
    { table: "homesend_email_events", deleted: emailEvents.count ?? 0, error: emailEvents.error?.code },
    { table: "hometalk_channel_events", deleted: channelEvents.count ?? 0, error: channelEvents.error?.code },
    { table: "whatsapp_events", deleted: whatsappEvents.count ?? 0, error: whatsappEvents.error?.code },
    { table: "whatsapp_link_requests", deleted: linkRequests.count ?? 0, error: linkRequests.error?.code },
  ];
  const failed = swept.filter((row) => row.error);

  // The shared grocery catalog (HomeFood 25-006): a few staples a night, so it stays current without one long run.
  let catalog: ImportReport | null = null;
  try {
    catalog = await importOpenFoodFacts(admin, deps.fetch ?? fetch, todaysQueries(now));
  } catch (thrown) {
    log.warn("grocery catalog refresh failed", { reason: thrown instanceof Error ? thrown.name : "unknown", allow: ["reason"] });
  }

  // Which emails WonderHome sends its owner, for the portal's email page. It never fails the sweep.
  await listEmailsInPortal(admin, await settledSettingsEnv(), deps.fetch ?? fetch);

  // Bills on autopay whose day has come, recorded as paid, Checking (11-024). WonderHome never pays.
  let autopay: RetentionSweepResult["autopay"];
  try {
    autopay = await runAutopay(admin, now);
  } catch (thrown) {
    autopay = { error: thrown instanceof Error ? thrown.message : "unknown" };
    log.error("autopay pass failed", { reason: autopay.error, allow: ["reason"] });
  }

  log.info("retention sweep", {
    summary: summarise(outcomes),
    handoffsDeleted,
    deletionsFulfilled,
    deletionsFailed,
    cleanupSummary: cleanup,
    purge,
    direct,
    platform,
    autopay,
    failed: failed.length,
    allow: ["summary", "handoffsDeleted", "deletionsFulfilled", "deletionsFailed", "cleanupSummary", "purge", "direct", "platform", "autopay", "failed"],
  });

  return {
    swept,
    deletionsFulfilled,
    deletionsFailed,
    cleanup,
    purge,
    direct,
    platform,
    catalog,
    autopay,
    partial: failed.length > 0 || deletionsFailed !== 0 || hadTrouble(cleanup) || hadTrouble(purge) || hadTrouble(direct) || hadTrouble(platform) || "error" in autopay || autopay.failed > 0,
  };
}

/** Whether a cleanup part failed, or was left undone because a household's choice could not be read. */
function hadTrouble(result: CleanupSummary | CleanupSummary[] | { error: string }): boolean {
  if (Array.isArray(result)) return result.some(hadTrouble);
  return "error" in result || result.skipped !== undefined || result.outcomes.some((outcome) => outcome.error !== undefined);
}
