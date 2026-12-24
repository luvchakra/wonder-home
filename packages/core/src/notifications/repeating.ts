import type { SupabaseClient } from "@supabase/supabase-js";

import { parseRecurrence, type RecurrenceRule } from "../calendar/recurrence";
import { nextRepeat } from "../conversation/repeat-phrase";
import { log } from "../observability/logger";
import { resolveNotifications } from "./resolve";
import { localMoment } from "./timing";

/**
 * A person's own reminder that comes back ("take pills every day", HOME-19).
 *
 * Every day has its own `notifications` row, so putting one day off or saying
 * "Not needed" touches that day alone, and what was done stays in history. The
 * rows of one series share `decision_factors.series`; the newest also carries
 * `continueAt`, its own moment, until the delivery clock has made the one
 * after it. So exactly one row is ever waiting ahead.
 *
 * Nothing old is ever sent: the next row is the first moment after *now*, so
 * days missed while the clock was down are skipped, not caught up.
 */

/** Where a series stands, kept in `decision_factors`. */
export type RepeatFactors = {
  series: string;
  repeat: { rule: RecurrenceRule; from: string; minute: number };
  /** ISO moment at which the row after this one is due to be made; gone once it has been. */
  continueAt?: string;
};

/** At most this many series carried on per tick; the rest wait for the next one. */
const MAX_PER_TICK = 500;
const OPEN = ["generated", "delivered", "seen"] as const;
/** How a person (or HomeTalk's Undo) ends a series; a day marked done or "Not needed" does not. */
const ENDED = new Set(["resolved", "expired"]);

type SeriesRow = {
  id: string;
  household_id: string;
  recipient_member_id: string;
  type: string;
  priority: string;
  title: string;
  body: string;
  action: unknown;
  category: string;
  status: string;
  decision_factors: Record<string, unknown>;
};

export function repeatThreadKey(series: string, date: string): string {
  return `reminder:${series}:${date}`;
}

/** The series a reminder belongs to, or null for one that comes once. */
export function seriesOf(factors: unknown): string | null {
  const series = factors && typeof factors === "object" ? (factors as { series?: unknown }).series : null;
  return typeof series === "string" && series ? series : null;
}

function repeatOf(factors: Record<string, unknown>): RepeatFactors["repeat"] | null {
  const raw = factors.repeat as { rule?: unknown; from?: unknown; minute?: unknown } | null | undefined;
  const rule = parseRecurrence(raw?.rule);
  return rule && typeof raw?.from === "string" && typeof raw.minute === "number" ? { rule, from: raw.from, minute: raw.minute } : null;
}

/** Makes the next row of every series whose newest one has come due, and clears the days before it. */
export async function continueRepeatingReminders(admin: SupabaseClient, now: Date): Promise<{ continued: number; ended: number }> {
  const { data, error } = await admin
    .from("notifications")
    .select("id, household_id, recipient_member_id, type, priority, title, body, action, category, status, decision_factors")
    .eq("source_type", "reminder")
    .lte("decision_factors->>continueAt", now.toISOString())
    .limit(MAX_PER_TICK);
  if (error) throw new Error(`repeating reminders read failed: ${error.code ?? "unknown"}`);
  const rows = (data ?? []) as SeriesRow[];
  if (rows.length === 0) return { continued: 0, ended: 0 };

  const [homes, people] = await Promise.all([
    admin.from("households").select("id, timezone").in("id", [...new Set(rows.map((row) => row.household_id))]),
    admin.from("household_members").select("id, status").in("id", [...new Set(rows.map((row) => row.recipient_member_id))]),
  ]);
  if (homes.error || people.error) throw new Error("repeating reminders read failed: households");
  const zones = new Map(((homes.data ?? []) as { id: string; timezone: string }[]).map((home) => [home.id, home.timezone]));
  const inactive = new Set(((people.data ?? []) as { id: string; status: string }[]).filter((person) => person.status === "inactive").map((person) => person.id));

  let continued = 0;
  let ended = 0;
  for (const row of rows) {
    const { continueAt: _due, ...factors } = row.decision_factors;
    const series = seriesOf(factors);
    const repeat = repeatOf(factors);
    const zone = zones.get(row.household_id);
    const goesOn = series && repeat && zone && !ENDED.has(row.status) && !inactive.has(row.recipient_member_id);
    const next = goesOn ? nextRepeat(repeat.rule, repeat.from, repeat.minute, zone, now) : null;

    if (next) {
      const { error: refused } = await admin.from("notifications").insert({
        household_id: row.household_id,
        recipient_member_id: row.recipient_member_id,
        type: row.type,
        priority: row.priority,
        thread_key: repeatThreadKey(series!, localMoment(next, zone!).dateKey),
        title: row.title,
        body: row.body,
        action: row.action,
        decision_factors: { ...factors, continueAt: next.toISOString() },
        scheduled_for: next.toISOString(),
        category: row.category,
        source_type: "reminder",
      });
      // Already made by the other runner: that one stands. Anything else is tried again next tick.
      if (refused && refused.code !== "23505") {
        log.warn("repeating reminder not carried on", { reason: refused.code ?? "unknown" });
        continue;
      }
      continued += 1;
    } else {
      ended += 1;
    }
    await admin.from("notifications").update({ decision_factors: factors }).eq("id", row.id);
    if (next) await clearEarlierDays(admin, row, series!, now);
  }
  return { continued, ended };
}

/** Yesterday's reminder, still open when today's arrives, has nothing left to say. One put off to later is left alone. */
async function clearEarlierDays(admin: SupabaseClient, today: SeriesRow, series: string, now: Date): Promise<void> {
  const { data } = await admin
    .from("notifications")
    .select("id")
    .eq("household_id", today.household_id)
    .eq("source_type", "reminder")
    .eq("decision_factors->>series", series)
    .neq("id", today.id)
    .in("status", [...OPEN])
    .lte("scheduled_for", now.toISOString());
  const ids = ((data ?? []) as { id: string }[]).map((row) => row.id);
  await resolveNotifications(admin, { householdId: today.household_id, ids }, "duplicate", now);
}

/**
 * Ends a series for good, through the person's own session: every row still
 * open, and the newest even where its day was already settled, so the clock
 * makes no more. Returns false when nothing could be stopped.
 */
export async function stopRepeatingReminder(supabase: SupabaseClient, input: { householdId: string; memberId: string; series: string }, now: Date = new Date()): Promise<boolean> {
  const mine = () =>
    supabase
      .from("notifications")
      .update({ status: "resolved", resolved_at: now.toISOString() })
      .eq("household_id", input.householdId)
      .eq("recipient_member_id", input.memberId)
      .eq("source_type", "reminder")
      .eq("decision_factors->>series", input.series);
  // The newest first: once it is ended nothing can follow it.
  const newest = await mine().not("decision_factors->>continueAt", "is", null).select("id");
  if (newest.error) return false;
  const open = await mine().in("status", [...OPEN]).select("id");
  if (open.error) return false;
  return (newest.data?.length ?? 0) + (open.data?.length ?? 0) > 0;
}
