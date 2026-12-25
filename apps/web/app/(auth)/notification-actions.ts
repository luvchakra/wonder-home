"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { toErrorBody } from "@wonderhome/core/api/errors";
import { createClient } from "@wonderhome/core/db/server";
import { markObligationPaid } from "@wonderhome/core/finance/repository";
import { confirmByAction } from "@wonderhome/core/homesend/changes";
import { markPetCareDone } from "@wonderhome/core/home/repository";
import { requireMembership } from "@wonderhome/core/identity/households";
import {
  SNOOZE_PRESETS,
  dismissNotification,
  snoozeNotification,
  snoozeUntil,
  validSnoozeTime,
} from "@wonderhome/core/notifications/actions";
import { seriesOf, stopRepeatingReminder } from "@wonderhome/core/notifications/repeating";
import { atLocal, localMoment } from "@wonderhome/core/notifications/timing";
import { completeSchoolItem } from "@wonderhome/core/school/repository";

import { reconcileRemindersNow } from "../_lib/reminders";
import type { ActionState } from "./actions";

/**
 * What a person does with a reminder (module 23).
 *
 * Two kinds of thing, kept apart on purpose:
 *   * the reminder itself — snooze it, dismiss it, mark it seen — through
 *     the person's own session, where the recipient guard lets them change
 *     its state and never its content;
 *   * the thing it is about — pay the bill, hand in the project, give the
 *     medicine — through that domain's own service, exactly as its own
 *     screen would. The reminder then resolves because its source no longer
 *     needs anyone; nothing here writes a domain table on a reminder's say-so.
 */

const idSchema = z.object({ notificationId: z.uuid(), householdId: z.uuid() });

/**
 * A row may stand for several alike reminders (`_lib/reminder-groups.ts`), so
 * putting it off or "Not needed" carries each of their ids. Each still goes
 * through the person's own session one by one, where the recipient guard lets
 * them change only their own reminder's state.
 */
const idsSchema = z.object({ notificationIds: z.array(z.uuid()).min(1).max(50), householdId: z.uuid() });
const idsOf = (formData: FormData) => [...new Set(formData.getAll("notificationId").map(String))];

export async function dismissReminderAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = idsSchema.safeParse({ notificationIds: idsOf(formData), householdId: formData.get("householdId") });
  if (!parsed.success) return { error: "That reminder could not be found." };
  try {
    const supabase = await createClient();
    await requireMembership(supabase, parsed.data.householdId);
    const now = new Date();
    for (const id of parsed.data.notificationIds) await dismissNotification(supabase, id, now);
  } catch (thrown) {
    return { error: toErrorBody(thrown, "notifications").body.error.message };
  }
  revalidateReminders();
  // The row leaves the list, so the page says what happened.
  redirect("/notifications?done=dismissed");
}

/** "Stop repeating" on a reminder that comes back (HOME-19): it is ended for good, not only for the day it is on. */
export async function stopRepeatingReminderAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = idsSchema.safeParse({ notificationIds: idsOf(formData), householdId: formData.get("householdId") });
  if (!parsed.success) return { error: "That reminder could not be found." };
  try {
    const supabase = await createClient();
    const membership = await requireMembership(supabase, parsed.data.householdId);
    const { data } = await supabase
      .from("notifications")
      .select("decision_factors")
      .in("id", parsed.data.notificationIds)
      .eq("household_id", parsed.data.householdId)
      .eq("recipient_member_id", membership.memberId)
      .eq("source_type", "reminder");
    const series = [...new Set(((data ?? []) as { decision_factors: unknown }[]).map((row) => seriesOf(row.decision_factors)).filter((id) => id !== null))];
    if (series.length === 0) return { error: "That reminder could not be found." };
    const stopped = await Promise.all(series.map((id) => stopRepeatingReminder(supabase, { householdId: parsed.data.householdId, memberId: membership.memberId, series: id })));
    if (stopped.includes(false)) return { error: "That reminder could not be stopped. Try again." };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "notifications").body.error.message };
  }
  revalidateReminders();
  redirect("/notifications?done=stopped");
}

/**
 * "Remove" on a person's own reminder on the Calendar (26-025): it is dismissed,
 * exactly as "Not needed" in Notifications, and leaves both. One that comes
 * back is ended, because the Calendar shows only its next day. Only the
 * recipient's own plain reminder in this household is touched — checked here by
 * id, household, recipient and kind, and again by the recipient guard (RLS).
 */
export async function removeCalendarReminderAction(input: { householdId: string; notificationId: string }): Promise<{ error?: string }> {
  const parsed = idSchema.safeParse(input);
  if (!parsed.success) return { error: "That reminder could not be found." };
  try {
    const supabase = await createClient();
    const membership = await requireMembership(supabase, parsed.data.householdId);
    const { data } = await supabase
      .from("notifications")
      .select("id, decision_factors")
      .eq("id", parsed.data.notificationId)
      .eq("household_id", parsed.data.householdId)
      .eq("recipient_member_id", membership.memberId)
      .eq("source_type", "reminder")
      .maybeSingle();
    if (!data) return { error: "That reminder could not be found." };
    const series = seriesOf((data as { decision_factors: unknown }).decision_factors);
    if (!series) await dismissNotification(supabase, parsed.data.notificationId);
    else if (!(await stopRepeatingReminder(supabase, { householdId: parsed.data.householdId, memberId: membership.memberId, series }))) return { error: "That reminder could not be removed. Try again." };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "notifications").body.error.message };
  }
  revalidatePath("/calendar");
  revalidateReminders();
  return {};
}

const snoozeSchema = idsSchema.extend({
  preset: z.enum([...SNOOZE_PRESETS, "custom"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
});

export async function snoozeReminderAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = snoozeSchema.safeParse({
    notificationIds: idsOf(formData),
    householdId: formData.get("householdId"),
    preset: formData.get("preset"),
    date: formData.get("date") || undefined,
    time: formData.get("time") || undefined,
  });
  if (!parsed.success) return { error: "Pick when to be reminded." };

  let until: Date;
  try {
    const supabase = await createClient();
    const membership = await requireMembership(supabase, parsed.data.householdId);
    const timeZone = membership.household.timezone;
    const now = new Date();
    if (parsed.data.preset === "custom") {
      if (!parsed.data.date || !parsed.data.time) return { error: "Pick a day and a time." };
      const [hour, minute] = parsed.data.time.split(":").map(Number) as [number, number];
      until = atLocal(parsed.data.date, hour * 60 + minute, timeZone);
      if (!validSnoozeTime(until, now)) return { error: "Pick a time later than now and within the next month." };
    } else {
      until = snoozeUntil(parsed.data.preset, now, timeZone);
    }
    for (const id of parsed.data.notificationIds) await snoozeNotification(supabase, id, until, now);
  } catch (thrown) {
    return { error: toErrorBody(thrown, "notifications").body.error.message };
  }
  revalidateReminders();
  // The row moves to Upcoming, so the page says when it comes back.
  redirect(`/notifications?done=snoozed&until=${encodeURIComponent(until.toISOString())}`);
}

/**
 * The one action on the thing itself, chosen by what the reminder is about.
 * The reminder is read through the person's own session, so only their own
 * reminder can start this, and the domain service then applies that
 * domain's own permissions (only an Admin marks a bill paid).
 */
export async function completeReminderSourceAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = idSchema.safeParse({ notificationId: formData.get("notificationId"), householdId: formData.get("householdId") });
  if (!parsed.success) return { error: "That reminder could not be found." };

  let target: string;
  try {
    const supabase = await createClient();
    const membership = await requireMembership(supabase, parsed.data.householdId);
    const { data } = await supabase
      .from("notifications")
      .select("source_type, source_id, decision_factors")
      .eq("id", parsed.data.notificationId)
      .maybeSingle();
    const row = data as { source_type: string | null; source_id: string | null; decision_factors: { items?: unknown } | null } | null;
    if (!row?.source_id) return { error: "There is nothing to mark done for this one." };
    const today = localMoment(new Date(), membership.household.timezone).dateKey;

    // The row disappears once its source is done, so the confirmation is the
    // page's, carried as a closed code rather than free text in the address.
    let done: string;
    switch (row.source_type) {
      case "obligation": {
        const { nextDueOn } = await markObligationPaid(supabase, { householdId: parsed.data.householdId, obligationId: row.source_id, paidOn: today });
        // Marking a Checking bill paid confirms it (confirmed_basis "marked_paid").
        await confirmByAction(supabase, parsed.data.householdId, row.source_id, membership.memberId, "marked_paid");
        done = nextDueOn ? `paid&next=${nextDueOn}` : "paid";
        break;
      }
      case "school_item":
        done = (await completeSchoolItem(supabase, { householdId: parsed.data.householdId, itemId: row.source_id, byMemberId: membership.memberId })) === "waiting" ? "sent" : "done";
        break;
      case "school_day": {
        // A child's day, grouped: each thing in it is marked done on its own,
        // through the same service the Kids & School screen uses.
        const items = Array.isArray(row.decision_factors?.items) ? row.decision_factors.items.filter((id): id is string => typeof id === "string" && z.uuid().safeParse(id).success) : [];
        if (items.length === 0) return { error: "There is nothing to mark done for this one." };
        done = "done_all";
        for (const itemId of items) {
          if ((await completeSchoolItem(supabase, { householdId: parsed.data.householdId, itemId, byMemberId: membership.memberId })) === "waiting") done = "sent";
        }
        break;
      }
      case "pet_care_need":
        await markPetCareDone(supabase, { householdId: parsed.data.householdId, needId: row.source_id, doneOn: today });
        done = "done";
        break;
      default:
        return { error: "There is nothing to mark done for this one." };
    }

    // Done from the reminder itself: that is when this person acts on this
    // kind of thing, the only evidence learned timing (23-012) ever uses.
    await supabase.from("notifications").update({ status: "acted" }).eq("id", parsed.data.notificationId).in("status", ["generated", "delivered", "seen"]);

    // The reminder resolves because its source changed — right away, not at the next pass.
    await reconcileRemindersNow(parsed.data.householdId, { force: true });
    revalidateReminders();
    revalidatePath("/bills");
    revalidatePath("/school");
    revalidatePath("/household/home");
    target = `/notifications?done=${done}`;
  } catch (thrown) {
    return { error: toErrorBody(thrown, "notifications").body.error.message };
  }
  redirect(target);
}

function revalidateReminders(): void {
  revalidatePath("/notifications");
  revalidatePath("/");
}
