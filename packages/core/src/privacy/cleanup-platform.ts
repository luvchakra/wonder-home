import type { SupabaseClient } from "@supabase/supabase-js";

import { log } from "../observability/logger";
import { countByHousehold, forEachOldPage, inGroups, recordRuns, type CleanupOutcome, type CleanupSummary, type FilterQuery } from "./cleanup";
import { PLATFORM_RETENTION, platformRetention, type PlatformRetentionKey } from "./platform-retention";

/**
 * WhatsApp messages and in-app feedback, deleted on the times staff set
 * (story 15-017; the owner, 2026-12-25, HOME-33: "agreed. also make these
 * values configurable in platform admin page").
 *
 * Unlike `cleanup-direct.ts` these don't follow a household's own window: they
 * are the platform's copy of what was sent, like the chats on the published
 * schedule. What a WhatsApp message added (its HomeSend item, the entry, the
 * photo) is a row of its own and stays. A message's status doesn't matter: the
 * shortest time offered is a month, long after any retry has given up.
 *
 * If the saved times can't be read, nothing is deleted.
 */
export async function cleanPlatformRetention(
  admin: SupabaseClient,
  now: Date = new Date(),
  timesFor: typeof platformRetention = platformRetention,
): Promise<CleanupSummary> {
  const outcomes: CleanupOutcome[] = [];
  const touched = new Set<string>();
  let unreadable = false;

  for (const key of Object.keys(PLATFORM_RETENTION) as PlatformRetentionKey[]) {
    const { table, ageColumn } = PLATFORM_RETENTION[key];
    const { days, ok } = timesFor(key);
    if (!ok) {
      unreadable = true;
      continue;
    }
    if (days === null) continue;

    const outcome: CleanupOutcome = { category: table, marked: 0 };
    const counts = new Map<string, number>();
    try {
      await forEachOldPage(
        {
          query: () => admin.from(table).select(`id, household_id, ${ageColumn}`) as unknown as FilterQuery,
          ageColumn,
          now,
          daysFor: () => days,
          minDays: days,
        },
        async (rows) => {
          for (const group of inGroups(rows)) {
            const { data, error } = await admin.from(table).delete().in("id", group.map((row) => row.id)).select("household_id");
            if (error) throw new Error(error.code ?? "delete_failed");
            outcome.marked += countByHousehold(counts, data);
          }
        },
      );
    } catch (thrown) {
      outcome.error = thrown instanceof Error ? thrown.message : "unknown";
    }
    // Recorded even when a later page failed: what was deleted was deleted.
    await recordRuns(admin, table, "purge", counts, () => days, now);
    for (const householdId of counts.keys()) touched.add(householdId);
    outcomes.push(outcome);
  }

  const marked = outcomes.reduce((sum, outcome) => sum + outcome.marked, 0);
  log.info("retention platform cleanup", { deleted: marked, outcomes, allow: ["deleted", "outcomes"] });
  return { households: touched.size, marked, outcomes, ...(unreadable ? { skipped: "windows_unreadable" as const } : {}) };
}
