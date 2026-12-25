import type { SupabaseClient } from "@supabase/supabase-js";

import { log } from "../observability/logger";
import { DELETION_GRACE_DAYS } from "./retention";
import { MIN_RETENTION_WINDOW_DAYS, loadRetentionWindows } from "./retention-window-repository";

/**
 * Periodic cleanup of passed household ephemera (the owner, 2026-10-28; design
 * in `docs/data-retention.md`).
 *
 * Entries that existed only so the household would not forget a dated, upcoming
 * thing stop being load-bearing once that thing has passed and been handled.
 * This marks such rows `soft_deleted_at = now` — a reversible claim — after
 * they are older than the household's retention window. 30 days later the
 * purge (`purgeSoftDeleted`) deletes them for good.
 *
 * It is the companion of `purge.ts`. `purge.ts` applies the *platform*
 * schedule to system-inferred data and hard-deletes on a fixed window; this
 * applies the *household's* own window to records a person created, and only
 * hides them first. What never needed hiding (settled notifications, items
 * HomeSend set aside) is `cleanup-direct.ts`. All run from the same nightly `/platform/retention`
 * sweep, on the admin client, across every household at once — which is exactly
 * the work that must never be reachable from a household's own session.
 *
 * The invariants (all in the design doc):
 *  - **Never clean health, allergy, safety, financial or purchase history, or a
 *    child's school work.** Those tables are not in `CLEANUP_SPECS` at all.
 *  - **Idempotent.** Every pass only touches rows still `soft_deleted_at is
 *    null`, so running twice the same night changes nothing new.
 *  - **Bounded.** A fixed number of pages per table per night.
 *  - **Fail-safe to keep.** If the windows cannot be read, the run is skipped;
 *    a household whose window reads as "off" is skipped.
 *  - **Never orphans or resurrects.** Soft-delete leaves the row in place, so
 *    inbound foreign keys are untouched, and the targeted rows are older than
 *    every reminder/notice source read's window, so no stray reminder is left
 *    or regenerated (design §6).
 */

const MS_PER_DAY = 86_400_000;
/** Rows read per page, and written per statement (ids travel in the URL, so a write stays small). */
const PAGE = 500;
const WRITE = 100;
/** The most rows PostgREST gives in one answer. */
export const ANSWER_LIMIT = 1000;
/** Pages per table per night, so no run is unbounded; the rest wait for the next one. */
const MAX_PAGES = 200;

/**
 * How long a hidden entry can still be brought back before it is deleted for
 * good (the owner, 2026-10-28: "soft-delete → grace period → purge"): the same
 * 30 days a person who left has (`DELETION_GRACE_DAYS`).
 */
export const PURGE_GRACE_DAYS = DELETION_GRACE_DAYS;

export type CleanupSpec = {
  /** Stable name recorded in the audit trail. */
  category: string;
  table: string;
  /** The column the row's age is measured from. */
  ageColumn: string;
  /** True when the column is a `date` (compare to YYYY-MM-DD, not a timestamp). */
  dateOnly?: boolean;
  /** Extra conditions a row must meet to be eligible (applied to every read). */
  filters?: {
    /** Column must equal the value. */
    eq?: readonly [string, unknown][];
    /** Column must be null (e.g. keep recurring events: `recurrence is null`). */
    isNull?: readonly string[];
    /** Column must NOT be one of these values (e.g. keep birthdays, appointments). */
    notIn?: readonly [string, readonly string[]][];
  };
  /** What must also hold before a hidden row is deleted for good. A row that fails it simply stays hidden. */
  purge?: {
    isNull?: readonly string[];
    /** Rows another table still points at are kept: deleting them would take that row, or its link, away. */
    keepIfReferencedBy?: readonly { table: string; column: string }[];
  };
};

/** The query-builder methods the scans chain; kept loose to avoid deep generic instantiation. */
export type FilterQuery = {
  eq: (column: string, value: unknown) => FilterQuery;
  is: (column: string, value: unknown) => FilterQuery;
  in: (column: string, values: readonly unknown[]) => FilterQuery;
  not: (column: string, op: string, value: unknown) => FilterQuery;
  lt: (column: string, value: unknown) => FilterQuery;
  gt: (column: string, value: unknown) => FilterQuery;
  order: (column: string, options: { ascending: boolean }) => FilterQuery;
  limit: (count: number) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};

/** Applies a spec's extra filters to a query builder, in read and candidate scans alike. */
function withFilters(query: FilterQuery, spec: CleanupSpec): FilterQuery {
  let next = query;
  for (const [col, val] of spec.filters?.eq ?? []) next = next.eq(col, val);
  for (const col of spec.filters?.isNull ?? []) next = next.is(col, null);
  for (const [col, vals] of spec.filters?.notIn ?? []) next = next.not(col, "in", `(${vals.join(",")})`);
  return next;
}

/**
 * The tables cleaned, and why each is safe (design §4.2). Only the phase-1
 * categories are enabled; the rest are staged in the design doc and get their
 * own `soft_deleted_at` column, indexes and reader filters when enabled.
 *
 * `availability_exceptions`: a helper's day off. A past `on_date` is the
 * "passed" signal; the row has no inbound foreign keys, so nothing is orphaned.
 * `family_event_changes`: a server-only change log (no session reads it),
 * `excluded` from the knowledge index; old rows are pure history.
 */
export const CLEANUP_SPECS: readonly CleanupSpec[] = [
  { category: "availability_exceptions", table: "availability_exceptions", ageColumn: "on_date", dateOnly: true },
  { category: "family_event_changes", table: "family_event_changes", ageColumn: "created_at" },
  // Passed one-off calendar events (the owner, Q1): cleaned once they ended
  // longer ago than the window. Kept whatever the window: `protected` events,
  // `birthday` (annual, a keepsake), and `appointment` (health-adjacent — this
  // also avoids ever touching an event a `health_appointment` points at).
  {
    category: "family_events",
    table: "family_events",
    ageColumn: "ends_at",
    // Keep: recurring events (they never "pass"), protected ones, birthdays
    // (annual keepsakes) and appointments (health-adjacent).
    filters: { eq: [["protected", false]], isNull: ["recurrence"], notIn: [["kind", ["birthday", "appointment"]]] },
    purge: {
      // An imported event stays hidden: deleted, the next sync would bring it back as new.
      isNull: ["integration_id"],
      // A gift plan would be deleted with its event, and a health appointment would lose its link.
      keepIfReferencedBy: [
        { table: "gift_plans", column: "event_id" },
        { table: "health_appointments", column: "family_event_id" },
      ],
    },
  },
];

export type CleanupOutcome = {
  category: string;
  /** Rows hidden (cleanup) or deleted (purge) this run. */
  marked: number;
  /** Set when this spec could not be swept; the rest still are. */
  error?: string;
};

export type CleanupSummary = {
  households: number;
  marked: number;
  outcomes: CleanupOutcome[];
  skipped?: "windows_unreadable";
};

const NOTHING: CleanupSummary = { households: 0, marked: 0, outcomes: [] };

/** `now` minus `days`, as the string the spec's column compares against. */
function cutoff(now: Date, days: number, dateOnly: boolean): string {
  const at = new Date(now.getTime() - days * MS_PER_DAY);
  return dateOnly ? at.toISOString().slice(0, 10) : at.toISOString();
}

type OldRow = Record<string, unknown> & { id: string; household_id: string };

/**
 * Walks a table's old rows page by page (by id, so a row this run keeps is
 * never read twice and never hides the ones after it), handing each page on
 * with the households that keep everything already dropped, and each row
 * checked against its own household's cutoff.
 */
export async function forEachOldPage(
  input: {
    query: () => FilterQuery;
    ageColumn: string;
    dateOnly?: boolean;
    now: Date;
    /** Days a household keeps these rows, or null for "keep everything". */
    daysFor: (householdId: string) => number | null;
    /** The shortest of those, for the read itself. */
    minDays: number;
  },
  each: (rows: OldRow[]) => Promise<void>,
): Promise<void> {
  const dateOnly = input.dateOnly ?? false;
  let last: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let query = input.query().lt(input.ageColumn, cutoff(input.now, input.minDays, dateOnly));
    if (last) query = query.gt("id", last);
    const { data, error } = await query.order("id", { ascending: true }).limit(PAGE);
    if (error) throw new Error(error.code ?? "read_failed");
    const rows = (data as OldRow[] | null) ?? [];
    if (rows.length === 0) return;
    last = rows[rows.length - 1]!.id;
    const due = rows.filter((row) => {
      const days = input.daysFor(row.household_id);
      if (days === null) return false;
      const before = new Date(cutoff(input.now, days, dateOnly)).getTime();
      return new Date(String(row[input.ageColumn])).getTime() < before;
    });
    if (due.length > 0) await each(due);
    if (rows.length < PAGE) return;
  }
}

/** Ids in statement-sized groups. */
export function inGroups<T>(items: readonly T[], size = WRITE): T[][] {
  const groups: T[][] = [];
  for (let start = 0; start < items.length; start += size) groups.push(items.slice(start, start + size));
  return groups;
}

/** Adds rows a statement touched to the per-household counts the audit records. */
export function countByHousehold(counts: Map<string, number>, rows: unknown): number {
  const touched = (rows as { household_id: string }[] | null) ?? [];
  for (const row of touched) counts.set(row.household_id, (counts.get(row.household_id) ?? 0) + 1);
  return touched.length;
}

/** Each household's own window, or the platform's default where it never chose; never under the floor. */
export function windowReader(windows: ReadonlyMap<string, number | null>, defaultDays: number | null) {
  const floor = (days: number | null) => (days === null ? null : Math.max(days, MIN_RETENTION_WINDOW_DAYS));
  const daysFor = (householdId: string) => floor(windows.has(householdId) ? windows.get(householdId)! : defaultDays);
  const inUse = [defaultDays, ...windows.values()].map(floor).filter((days): days is number => days !== null);
  return { daysFor, minDays: inUse.length > 0 ? Math.min(...inUse) : null };
}

/**
 * Soft-deletes everything past its household's window, writing a counts-only
 * audit row per (household, category) that touched something.
 */
export async function runRetentionCleanup(admin: SupabaseClient, now: Date = new Date()): Promise<CleanupSummary> {
  const { windows, defaultDays, ok } = await loadRetentionWindows(admin);
  if (!ok) {
    log.warn("retention cleanup skipped: windows unreadable");
    return { ...NOTHING, skipped: "windows_unreadable" };
  }
  const { daysFor, minDays } = windowReader(windows, defaultDays);
  if (minDays === null) return NOTHING;

  const touched = new Set<string>();
  const outcomes: CleanupOutcome[] = [];
  for (const spec of CLEANUP_SPECS) {
    const outcome: CleanupOutcome = { category: spec.category, marked: 0 };
    const counts = new Map<string, number>();
    try {
      await forEachOldPage(
        {
          query: () => withFilters(admin.from(spec.table).select(`id, household_id, ${spec.ageColumn}`).is("soft_deleted_at", null) as unknown as FilterQuery, spec),
          ageColumn: spec.ageColumn,
          dateOnly: spec.dateOnly,
          now,
          daysFor,
          minDays,
        },
        async (rows) => {
          for (const group of inGroups(rows)) {
            const { data, error } = await admin
              .from(spec.table)
              .update({ soft_deleted_at: now.toISOString() })
              .in("id", group.map((row) => row.id))
              .is("soft_deleted_at", null)
              .select("household_id");
            if (error) throw new Error(error.code ?? "write_failed");
            outcome.marked += countByHousehold(counts, data);
          }
        },
      );
    } catch (thrown) {
      outcome.error = thrown instanceof Error ? thrown.message : "unknown";
    }
    // Recorded even when a later page failed: what was hidden was hidden.
    await recordRuns(admin, spec.category, "soft_delete", counts, daysFor, now);
    for (const householdId of counts.keys()) touched.add(householdId);
    outcomes.push(outcome);
  }

  const marked = outcomes.reduce((sum, outcome) => sum + outcome.marked, 0);
  log.info("retention cleanup", { households: touched.size, marked, outcomes, allow: ["households", "marked", "outcomes"] });
  return { households: touched.size, marked, outcomes };
}

/** The counts-only audit rows (guardrail G6): never an id, title or body. */
export async function recordRuns(
  admin: SupabaseClient,
  category: string,
  phase: "soft_delete" | "purge",
  counts: ReadonlyMap<string, number>,
  daysFor: (householdId: string) => number | null,
  now: Date,
): Promise<void> {
  if (counts.size === 0) return;
  const { error } = await admin.from("retention_cleanup_runs").insert(
    [...counts].map(([householdId, affected]) => ({ household_id: householdId, category, phase, affected, window_days: daysFor(householdId), ran_at: now.toISOString() })),
  );
  if (error) log.warn("retention cleanup audit write failed", { reason: error.code ?? "unknown", allow: ["reason"] });
}

/** The ids among `ids` that one of these tables still points at. A failed read throws: nothing is deleted on a guess. */
async function referencedIds(admin: SupabaseClient, references: readonly { table: string; column: string }[], ids: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>();
  const reads = await Promise.all(references.map(({ table, column }) => admin.from(table).select(column).in(column, [...ids])));
  reads.forEach(({ data, error }, index) => {
    if (error) throw new Error(error.code ?? "read_failed");
    const rows = (data as unknown as Record<string, string>[] | null) ?? [];
    // A full answer may have been cut short, and a reference it left out would be lost.
    if (rows.length >= ANSWER_LIMIT) throw new Error("too_many_references");
    for (const row of rows) found.add(row[references[index]!.column]!);
  });
  return found;
}

/**
 * The purge: deletes for good what was hidden longer ago than the grace
 * (`PURGE_GRACE_DAYS`). The owner switched it on 2026-12-24, after two months
 * of nightly dry runs. Because hiding left every foreign key in place, the
 * existing `on delete cascade` / `set null` definitions keep the delete from
 * orphaning anything.
 *
 * A household that has since chosen "Keep everything" keeps its hidden rows,
 * a row that has since become one to keep (protected, now a birthday) stays,
 * and if the households' choices can't be read nothing is deleted at all.
 */
export async function purgeSoftDeleted(admin: SupabaseClient, now: Date = new Date()): Promise<CleanupSummary> {
  const { windows, defaultDays, ok } = await loadRetentionWindows(admin);
  if (!ok) {
    log.warn("retention purge skipped: windows unreadable");
    return { ...NOTHING, skipped: "windows_unreadable" };
  }
  const { daysFor } = windowReader(windows, defaultDays);
  const before = cutoff(now, PURGE_GRACE_DAYS, false);
  const touched = new Set<string>();
  const outcomes: CleanupOutcome[] = [];

  for (const spec of CLEANUP_SPECS) {
    const outcome: CleanupOutcome = { category: spec.category, marked: 0 };
    const counts = new Map<string, number>();
    try {
      await forEachOldPage(
        {
          query: () => {
            let query = withFilters(admin.from(spec.table).select("id, household_id, soft_deleted_at") as unknown as FilterQuery, spec);
            for (const column of spec.purge?.isNull ?? []) query = query.is(column, null);
            return query;
          },
          ageColumn: "soft_deleted_at",
          now,
          daysFor: (householdId) => (daysFor(householdId) === null ? null : PURGE_GRACE_DAYS),
          minDays: PURGE_GRACE_DAYS,
        },
        async (rows) => {
          for (const group of inGroups(rows)) {
            const ids = group.map((row) => row.id);
            const kept = await referencedIds(admin, spec.purge?.keepIfReferencedBy ?? [], ids);
            const doomed = ids.filter((id) => !kept.has(id));
            if (doomed.length === 0) continue;
            // Hidden still, and long enough: a row restored since the read is left alone.
            const { data, error } = await admin.from(spec.table).delete().in("id", doomed).lt("soft_deleted_at", before).select("household_id");
            if (error) throw new Error(error.code ?? "delete_failed");
            outcome.marked += countByHousehold(counts, data);
          }
        },
      );
    } catch (thrown) {
      outcome.error = thrown instanceof Error ? thrown.message : "unknown";
    }
    await recordRuns(admin, spec.category, "purge", counts, daysFor, now);
    for (const householdId of counts.keys()) touched.add(householdId);
    outcomes.push(outcome);
  }

  const marked = outcomes.reduce((sum, outcome) => sum + outcome.marked, 0);
  log.info("retention purge", { households: touched.size, deleted: marked, outcomes, allow: ["households", "deleted", "outcomes"] });
  return { households: touched.size, marked, outcomes };
}
