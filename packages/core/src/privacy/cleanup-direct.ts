import type { SupabaseClient } from "@supabase/supabase-js";

import { log } from "../observability/logger";
import { ANSWER_LIMIT, PURGE_GRACE_DAYS, countByHousehold, forEachOldPage, inGroups, recordRuns, windowReader, type CleanupOutcome, type CleanupSummary, type FilterQuery } from "./cleanup";
import { loadRetentionWindows } from "./retention-window-repository";

/**
 * Old rows deleted straight away, without being hidden first (story 15-013;
 * the owner, 2026-10-28 Q5 and 2026-12-24; `docs/data-retention.md`).
 *
 * `cleanup.ts` hides a passed entry before deleting it, because a person wrote
 * it. These two are different: a settled notification is WonderHome's own
 * message, already dealt with, and an item HomeSend set aside was already put
 * away and added nothing to the home. Both follow the household's window, and
 * a household that keeps everything keeps these too.
 */

/**
 * How long a settled notification is needed whatever the window: reminder
 * timing learns from the last 60 days (`notifications/reconcile.ts`), and what
 * was dismissed is remembered for 30 so it isn't raised again.
 */
export const MIN_NOTIFICATION_DAYS = 60;
/** The bar each kind of HomeSend item must pass is worked out from 90 days of undos (`homebrain/kind-bar.ts`). */
export const MIN_HOMESEND_DAYS = 90;

const SETTLED = ["acted", "resolved", "expired", "dismissed"] as const;
/** Set aside or taken back: nothing of it is in use. A `routed` item stays, as the source behind what it added. */
const SET_ASIDE = ["dismissed", "undone", "archived"] as const;
/** Money and health are never cleaned up (guardrails G1 and G2), a set-aside one included. */
const KEPT_KINDS = new Set(["bill", "receipt", "health_document"]);
const KEPT_DOMAINS = ["bill", "purchase", "health_document"];
/** Attachments checked in one read; their ids travel in the URL. */
const MOST_ATTACHMENTS = 100;
/** A household's notes are HomeSend items kept under this reason; HomeTalk reads them. */
const HOUSEHOLD_NOTE = "kept_as_note";

const SKIPPED: CleanupSummary = { households: 0, marked: 0, outcomes: [], skipped: "windows_unreadable" };

type Row = Record<string, unknown> & { id: string; household_id: string };

async function cleanDirect(
  admin: SupabaseClient,
  now: Date,
  spec: {
    category: string;
    query: () => FilterQuery;
    /** How long these rows are kept, given the household's window. */
    keepFor: (windowDays: number) => number;
    remove: (rows: Row[], counts: Map<string, number>) => Promise<number>;
  },
): Promise<CleanupSummary> {
  const { windows, defaultDays, ok } = await loadRetentionWindows(admin);
  if (!ok) return SKIPPED;
  const { daysFor, minDays } = windowReader(windows, defaultDays);
  const outcome: CleanupOutcome = { category: spec.category, marked: 0 };
  const counts = new Map<string, number>();
  if (minDays !== null) {
    try {
      await forEachOldPage(
        {
          query: spec.query,
          ageColumn: "updated_at",
          now,
          daysFor: (householdId) => {
            const days = daysFor(householdId);
            return days === null ? null : spec.keepFor(days);
          },
          minDays: spec.keepFor(minDays),
        },
        async (rows) => {
          for (const group of inGroups(rows)) outcome.marked += await spec.remove(group, counts);
        },
      );
    } catch (thrown) {
      outcome.error = thrown instanceof Error ? thrown.message : "unknown";
    }
    await recordRuns(admin, spec.category, "purge", counts, daysFor, now);
  }
  log.info("retention direct cleanup", { category: spec.category, deleted: outcome.marked, error: outcome.error, allow: ["category", "deleted", "error"] });
  return { households: counts.size, marked: outcome.marked, outcomes: [outcome] };
}

/** Notifications already dealt with, past the household's window. An open one is never touched. */
export function cleanSettledNotifications(admin: SupabaseClient, now: Date = new Date()): Promise<CleanupSummary> {
  return cleanDirect(admin, now, {
    category: "notifications",
    query: () => admin.from("notifications").select("id, household_id, updated_at").in("status", [...SETTLED]) as unknown as FilterQuery,
    keepFor: (days) => Math.max(days, MIN_NOTIFICATION_DAYS),
    remove: async (rows, counts) => {
      const { data, error } = await admin
        .from("notifications")
        .delete()
        .in("id", rows.map((row) => row.id))
        .in("status", [...SETTLED])
        .select("household_id");
      if (error) throw new Error(error.code ?? "delete_failed");
      return countByHousehold(counts, data);
    },
  });
}

/**
 * What HomeSend set aside, with its stored file, once it has sat for the
 * household's window and the same 30 days a hidden entry has.
 *
 * Kept, whatever its age: anything that reads as a bill, a receipt or a health
 * document or ever wrote one; a household note; anything with an entry still on
 * record; and an email with an attachment that must be kept, since deleting the
 * email deletes its attachments.
 */
export function cleanSetAsideHomeSend(admin: SupabaseClient, now: Date = new Date()): Promise<CleanupSummary> {
  return cleanDirect(admin, now, {
    category: "home_send_items",
    query: () => admin.from("home_send_items").select("id, household_id, updated_at, status, classified_kind, archive_reason, file_path").in("status", [...SET_ASIDE]) as unknown as FilterQuery,
    keepFor: (days) => Math.max(days + PURGE_GRACE_DAYS, MIN_HOMESEND_DAYS),
    remove: async function remove(rows, counts): Promise<number> {
      const candidates = rows.filter(isPlainSetAside);
      if (candidates.length === 0) return 0;
      const attachments = await admin
        .from("home_send_items")
        .select("id, household_id, parent_item_id, status, classified_kind, archive_reason, file_path")
        .in("parent_item_id", candidates.map((row) => row.id));
      if (attachments.error) throw new Error(attachments.error.code ?? "read_failed");
      const children = (attachments.data as unknown as (Row & { parent_item_id: string })[] | null) ?? [];
      const inHalves = async () => {
        const middle = Math.ceil(candidates.length / 2);
        // One item with more than can be checked in full is kept.
        return candidates.length < 2 ? 0 : (await remove(candidates.slice(0, middle), counts)) + (await remove(candidates.slice(middle), counts));
      };
      if (children.length > MOST_ATTACHMENTS) return inHalves();

      const changes = await admin
        .from("homesend_changes")
        .select("intake_id, domain, undone_at")
        .in("intake_id", [...candidates, ...children].map((row) => row.id));
      if (changes.error) throw new Error(changes.error.code ?? "read_failed");
      // A full answer may have been cut short, and an entry it left out would lose its source.
      if ((changes.data ?? []).length >= ANSWER_LIMIT) return inHalves();
      const inUse = new Set(
        ((changes.data as { intake_id: string; domain: string; undone_at: string | null }[] | null) ?? [])
          .filter((change) => change.undone_at === null || KEPT_DOMAINS.includes(change.domain))
          .map((change) => change.intake_id),
      );
      const heldBack = new Set(children.filter((child) => inUse.has(child.id) || !isPlainSetAside(child)).map((child) => child.parent_item_id));
      const doomed = candidates.filter((row) => !inUse.has(row.id) && !heldBack.has(row.id));
      if (doomed.length === 0) return 0;

      // Files first: if they can't be removed the items stay, and tomorrow's run tries again.
      const ids = new Set(doomed.map((row) => row.id));
      const paths = [...doomed, ...children.filter((child) => ids.has(child.parent_item_id))].map((row) => row.file_path).filter((path): path is string => typeof path === "string");
      if (paths.length > 0) {
        const { error } = await admin.storage.from("home-send").remove([...new Set(paths)]);
        if (error) throw new Error("storage");
      }
      const { data, error } = await admin.from("home_send_items").delete().in("id", [...ids]).in("status", [...SET_ASIDE]).select("household_id");
      if (error) throw new Error(error.code ?? "delete_failed");
      return countByHousehold(counts, data);
    },
  });
}

/** Set aside, not money or health by its own reading, and not a household note. */
function isPlainSetAside(row: Row): boolean {
  return (
    (SET_ASIDE as readonly string[]).includes(row.status as string) &&
    !KEPT_KINDS.has((row.classified_kind as string | null) ?? "") &&
    row.archive_reason !== HOUSEHOLD_NOTE
  );
}
