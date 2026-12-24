import type { SupabaseClient } from "@supabase/supabase-js";

import { formatterFor } from "../i18n/format";
import { NO_MEMBER_CHOICES, parseHouseholdSettings, resolvePreferences } from "../i18n/preferences";
import { createNotification } from "../notifications/create";
import { chooseRecipient, decideNotification } from "../notifications/decide";
import { msg, plain } from "../notifications/message";
import { reminderText } from "../notifications/sources";
import { atLocal, localMoment, shiftDate } from "../notifications/timing";
import { candidatesFor } from "./reminders";

/**
 * Checkup and recheck reminders (2026-12-24). "Remind me to recheck" and a
 * recurring checkup saved a date that nothing ever read again. The same sweep
 * `routine-reminders.ts` runs for measurements: a week before, and on the
 * day, from 9:00 on the household's clock, each once. To the person it is
 * for, or a child's guardian. One already booked is the appointment's to
 * remind about.
 */

type Row = Record<string, unknown>;

export type CheckupReminderSummary = { checked: number; sent: number; skipped: number };

const CHECKUP_MINUTE = 9 * 60;
const AHEAD_DAYS = 7;

/** Which reminder of a checkup due on `dueOn` is due right `now`, if any. */
export function checkupStageNow(dueOn: string, now: Date, timeZone: string): "week" | "day" | null {
  const local = localMoment(now, timeZone);
  if (local.minuteOfDay < CHECKUP_MINUTE) return null;
  if (local.dateKey === dueOn) return "day";
  return local.dateKey === shiftDate(dueOn, -AHEAD_DAYS) ? "week" : null;
}

export async function runCheckupReminderSweep(admin: SupabaseClient, now: Date = new Date()): Promise<CheckupReminderSummary> {
  const utcToday = now.toISOString().slice(0, 10);
  // A day either side of UTC's; each row is then checked on its own household's clock.
  const days = [-1, 0, 1].flatMap((offset) => [shiftDate(utcToday, offset), shiftDate(utcToday, offset + AHEAD_DAYS)]);
  const { data, error } = await admin
    .from("health_checkups")
    .select("id, household_id, member_id, label, next_due_on, households(timezone, region, currency, measurement_system, default_language)")
    .eq("status", "active")
    .is("linked_appointment_id", null)
    .in("next_due_on", days)
    .limit(2000);
  if (error) throw new Error(`runCheckupReminderSweep failed to list checkups: ${error.code ?? "unknown"}`);

  const summary: CheckupReminderSummary = { checked: 0, sent: 0, skipped: 0 };
  const due = ((data as Row[] | null) ?? []).flatMap((row) => {
    const household = ((Array.isArray(row.households) ? row.households[0] : row.households) ?? {}) as Row;
    const timeZone = (household.timezone as string | null) ?? "Asia/Kolkata";
    const dueOn = row.next_due_on as string;
    const stage = checkupStageNow(dueOn, now, timeZone);
    return stage ? [{ row, household, timeZone, dueOn, stage, threadKey: `health_checkup:${row.id as string}:${stage}:${dueOn}` }] : [];
  });
  if (due.length === 0) return summary;

  const { data: sentRows, error: sentError } = await admin
    .from("notifications")
    .select("thread_key")
    .eq("source_type", "health_checkup")
    .in("source_id", due.map((entry) => entry.row.id as string))
    .limit(10000);
  if (sentError) throw new Error(`runCheckupReminderSweep failed to read what was sent: ${sentError.code ?? "unknown"}`);
  const sent = new Set(((sentRows ?? []) as { thread_key: string }[]).map((entry) => entry.thread_key));

  for (const { row, household, timeZone, dueOn, stage, threadKey } of due) {
    if (sent.has(threadKey)) continue;
    summary.checked += 1;
    const householdId = row.household_id as string;
    const candidates = await candidatesFor(admin, householdId, row.member_id as string);
    const format = formatterFor(resolvePreferences(NO_MEMBER_CHOICES, parseHouseholdSettings({ ...household, language: household.default_language })));
    const title = plain(row.label as string);
    const text = reminderText(title, stage === "day" ? msg("reminder.dueToday", { title: { msg: title } }) : msg("reminder.dueOn", { title: { msg: title }, date: { date: dueOn } }), "medium", format);
    const decision = chooseRecipient(candidates)
      ? decideNotification(
          {
            threadKey,
            outcomeKey: `health_checkup:${row.id as string}`,
            kind: "exception",
            aiResolvable: false,
            riskLevel: "low",
            // Due by the end of its own day, never "now": the wording says which day.
            dueAt: atLocal(dueOn, CHECKUP_MINUTE, timeZone),
            impact: text.body,
            recommendedAction: { action: "view_checkup" },
          },
          { candidates, openThreadKeys: [], now },
        )
      : null;
    const created =
      decision?.kind === "notify"
        ? await createNotification(admin, {
            householdId,
            decision,
            title: text.title,
            body: text.body,
            copy: text.copy,
            category: "appointments",
            source: { type: "health_checkup", id: row.id as string },
            reason: "reminder",
          })
        : null;
    if (created) summary.sent += 1;
    else summary.skipped += 1;
  }
  return summary;
}
