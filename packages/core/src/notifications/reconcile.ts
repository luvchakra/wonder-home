import type { SupabaseClient } from "@supabase/supabase-js";

import { loadNothingWaits } from "../household/nothing-waits-repository";
import { ownSlugs } from "../household/own-outcome-key";
import { unconfirmedEntityIds } from "../homesend/changes";
import { sameTitledOnDay } from "../calendar/duplicates";
import type { OccurrenceException } from "../calendar/recurrence";
import { isPartRow } from "../finance/part-payment";
import { formatterFor } from "../i18n/format";
import { parseCopy, sameCopy } from "./message";
import { NO_MEMBER_CHOICES, parseHouseholdSettings, resolvePreferences } from "../i18n/preferences";
import type { ChannelAdapter, DeliveryChannel } from "./channels";
import { deliverNotification } from "./deliver";
import { learnedMinuteFrom } from "./learning";
import {
  buildDirectory,
  backupFor,
  isUnansweredForChannel,
  chooseReminderRecipients,
  isUnanswered,
  nextReminderCheck,
  planEscalation,
  planReminder,
  type ChosenRecipient,
  type DesiredReminder,
  type Directory,
  type DirectoryMember,
} from "./plan";
import { backupWaitFor, backupWaits } from "./backup-wait";
import { REMINDER_POLICIES } from "./policies";
import { sweepNotices } from "./notices-sweep";
import { HOUSEHOLD_NOTIFICATIONS_POLICY, QUIET_HOURS_POLICY, parseHouseholdNotificationSettings, presetForMember, quietFromPolicy } from "./household-settings";
import { childQuietHours } from "./child-quiet";
import { escalateAcrossChannels } from "./channel-escalation";
import {
  BILL_AHEAD_DAYS,
  RECONCILED_SOURCE_TYPES,
  billDueToRemind,
  billSubject,
  eventsToRemind,
  notYetConfirmed,
  occasionSubjects,
  familySubject,
  grocerySubject,
  mealSubject,
  petSubject,
  sameOccasionAsEvent,
  examPaperSubject,
  schoolDaySubject,
  schoolSubject,
  groceriesRunningLow,
  assetSubjects,
  type BillMonths,
  type BillRow,
  type FamilyEventRow,
  type HomeAssetRow,
  type StockedRow,
  type MealRow,
  type PetCareRow,
  type ReminderSourceType,
  type ReminderSubject,
  type SchoolItemRow,
  type SourceContext,
} from "./sources";
import { localMoment, quietHoursFrom, shiftDate, type QuietHours } from "./timing";

/**
 * Keeping reminders true to the household (stories 23-001, 23-003, 23-004).
 *
 * Reminders are not fired and forgotten. This pass reads what the household's
 * records say right now — which bills are still unpaid, which school work is
 * still pending, what is planned for dinner — works out the one reminder each
 * deserves for its responsible person, and brings the notifications table in
 * line: a new reminder is created, a changed one updated, a finished source's
 * reminder resolved, a stale one expired. Running it twice changes nothing
 * the second time (story 23-003's idempotency): the thread key plus the
 * one-open-per-thread index are the dedupe key, and an unchanged reminder is
 * never written.
 *
 * It runs when a member opens Home, Today or Notifications (throttled per
 * household) and from the daily cron, so a change in household state is
 * re-evaluated without a finer-grained scheduler. Service role only: nobody
 * can write their own reminders.
 */

/** The household's own quiet-hours rule, for anyone who has not set their own (kept here for its callers). */
export { quietFromPolicy };

export const RECONCILE_EVERY_MINUTES = 5;
/** Reminders timed for one person that are made outside this pass: HomeTalk's own, and health's. */
const TIMED_ELSEWHERE = new Set(["reminder", "health_appointment", "health_routine"]);
/** A reminder that fell due longer ago than this is shown in-app, not pushed late. */
const FRESH_DELIVERY_MINUTES = 120;

export type ReconcileResult = {
  ran: boolean;
  created: number;
  updated: number;
  resolved: number;
  expired: number;
  delivered: number;
};

const NOTHING: ReconcileResult = { ran: false, created: 0, updated: 0, resolved: 0, expired: 0, delivered: 0 };

export type OpenRow = {
  id: string;
  recipient_member_id: string;
  thread_key: string;
  source_type: string | null;
  reminder_seq: number;
  scheduled_for: string;
  snooze_count: number;
  status: string;
  title: string;
  body: string;
  message?: unknown;
  priority: string;
  earliest_at: string | null;
  latest_at: string | null;
  expires_at: string | null;
  reminder_policy: string | null;
  delivered_at: string | null;
  decision_factors?: unknown;
};

/**
 * Who already has their own reminder about a record (2026-11-22: "a reminder for Asmi's music exam on 24th"
 * records the exam and sets the reminder the person asked for, tied to it, `executor.ts` `recordDatedThing`).
 * The record's own derived reminder then skips that person, so they are not reminded twice; anyone else it
 * goes to still hears. Keys are `recipient|sourceType:sourceId`.
 */
export function ownRemindersAbout(rows: readonly Pick<OpenRow, "recipient_member_id" | "source_type" | "decision_factors">[]): Set<string> {
  const covered = new Set<string>();
  for (const row of rows) {
    if (row.source_type !== "reminder" || !row.decision_factors || typeof row.decision_factors !== "object") continue;
    const about = (row.decision_factors as { about?: { sourceType?: unknown; sourceId?: unknown } }).about;
    if (about && typeof about.sourceType === "string" && typeof about.sourceId === "string") covered.add(`${row.recipient_member_id}|${about.sourceType}:${about.sourceId}`);
  }
  return covered;
}

/**
 * Whether a person's own reminder already covers this subject. For one date of
 * a repeating event it covers only the date it was set for: a reminder about
 * this Saturday says nothing about next Saturday.
 */
function coveredByOwn(subject: ReminderSubject, memberId: string, covered: ReadonlySet<string>, rows: readonly OpenRow[]): boolean {
  const about = `${memberId}|${subject.sourceType}:${subject.sourceId}`;
  if (!covered.has(about)) return false;
  const at = subject.occurrenceAt?.getTime();
  if (at === undefined) return true;
  return rows.some((row) => {
    const set = Date.parse(row.scheduled_for);
    return set <= at && set > at - 2 * 86_400_000 && ownRemindersAbout([row]).has(about);
  });
}

export async function reconcileHouseholdReminders(
  admin: SupabaseClient,
  householdId: string,
  options: { now?: Date; force?: boolean; adapters?: Record<DeliveryChannel, ChannelAdapter> } = {},
): Promise<ReconcileResult> {
  const now = options.now ?? new Date();
  if (!options.force && !(await claimReconcile(admin, householdId, now))) return NOTHING;

  try {
    return await reconcile(admin, householdId, now, options.adapters);
  } catch {
    // A reminder pass that fails leaves yesterday's reminders exactly as they
    // were; it never takes the page that asked for it down with it.
    return NOTHING;
  }
}

/** A pass that finished this recently is not taken again, even when a record has changed since. */
const RECLAIM_AFTER_SECONDS = 15;

/**
 * Which households' turn it is: the last pass is older than the throttle, or
 * a record a reminder reads changed since it (`wh.mark_reminders_due` moved
 * `next_due_at` to now) and that pass is more than a few seconds old. Without
 * the second half, a bill paid or a HomeSend item confirmed a minute after a
 * pass left its reminder on the Notifications screen for up to five minutes
 * (the owner, 2026-11-03: "too many things going on").
 */
export function reconcileClaimFilter(now: Date): string {
  const cutoff = new Date(now.getTime() - RECONCILE_EVERY_MINUTES * 60_000).toISOString();
  const recent = new Date(now.getTime() - RECLAIM_AFTER_SECONDS * 1000).toISOString();
  return `reconciled_at.lt."${cutoff}",and(next_due_at.lte."${now.toISOString()}",reconciled_at.lt."${recent}")`;
}

/** Takes this household's turn, or reports that another pass ran recently and nothing has changed since. */
async function claimReconcile(admin: SupabaseClient, householdId: string, now: Date): Promise<boolean> {
  const { data: updated, error: updateError } = await admin
    .from("notification_reconciliations")
    .update({ reconciled_at: now.toISOString() })
    .eq("household_id", householdId)
    .or(reconcileClaimFilter(now))
    // The filtered columns are asked for too: PostgREST 12.2.8 answers 42703 to an
    // update with an `or` on a column its select leaves out, so no pass would run.
    .select("household_id, reconciled_at, next_due_at");
  if (updateError) return false;
  if (updated && updated.length > 0) return true;

  const { error } = await admin
    .from("notification_reconciliations")
    .insert({ household_id: householdId, reconciled_at: now.toISOString() });
  // A conflict means a recent pass already holds the row.
  return !error;
}

async function reconcile(
  admin: SupabaseClient,
  householdId: string,
  now: Date,
  adapters: Record<DeliveryChannel, ChannelAdapter> | undefined,
): Promise<ReconcileResult> {
  // While this pass reads, a write to the records moves the household's next check to now (a database
  // trigger); the marker is how the end of the pass knows none did. A pass that dies is retried when it lapses.
  const marker = new Date(now.getTime() + PASS_MARKER_MINUTES * 60_000).toISOString();
  await admin.from("notification_reconciliations").update({ next_due_at: marker }).eq("household_id", householdId);

  const { data: household } = await admin
    .from("households")
    .select("timezone, region, currency, measurement_system, default_language")
    .eq("id", householdId)
    .maybeSingle();
  if (!household) return NOTHING;

  const settings = parseHouseholdSettings({ ...household, language: household.default_language });
  const timeZone = settings.timezone;
  const context: SourceContext = {
    timeZone,
    // The stored words are the English record, in the household's region;
    // each recipient reads them in their own language from `message`.
    format: formatterFor(resolvePreferences(NO_MEMBER_CHOICES, { ...settings, language: "en" })),
    now,
  };

  const horizon = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString();
  const since = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

  const [bills, school, meals, groceries, pets, assets, serviceRequests, events, repeatingEvents, members, roles, responsibilities, guardians, playbook, reminderPrefs, channelPrefs, householdPolicies, open, closed, checking, nothingWaits, papers, petNames] =
    await Promise.all([
      admin
        .from("obligations")
        .select("id, name, payee, amount_minor, currency, due_on, due_day, status, responsible_member_id, recurrence")
        .eq("household_id", householdId)
        .in("status", ["expected", "received", "scheduled", "overdue"])
        .lte("due_on", horizon(BILL_AHEAD_DAYS).slice(0, 10)),
      admin
        .from("school_items")
        .select("id, child_member_id, kind, title, due_at, due_time_known, status")
        .eq("household_id", householdId)
        .in("status", ["pending", "in_progress"])
        .gte("due_at", since(1))
        .lte("due_at", horizon(3)),
      admin
        .from("meals")
        .select("id, name, slot, ready_by, status, cook_member_id, recipes(total_minutes)")
        .eq("household_id", householdId)
        .in("status", ["planned", "at_risk"])
        .gte("ready_by", now.toISOString())
        .lte("ready_by", horizon(2)),
      admin
        .from("consumables")
        .select(
          "name, category, low_level, typical_quantity, days_per_unit, evidence_basis, last_purchased_on, last_purchased_quantity, inventory_balances(quantity, updated_at), shopping_list_entries(id, state)",
        )
        .eq("household_id", householdId)
        .eq("active", true)
        .eq("shopping_list_entries.state", "to_buy")
        .limit(1000),
      admin
        .from("pet_care_needs")
        .select("id, pet_id, kind, due_on, last_done_on, interval_days, responsible_member_id, created_at, pets(name, active)")
        .eq("household_id", householdId),
      admin
        .from("home_assets")
        .select("id, name, service_interval_days, last_serviced_on, warranty_expires_on, amc_expires_on, responsible_member_id, created_at")
        .eq("household_id", householdId)
        .eq("status", "active")
        .limit(500),
      admin
        .from("service_requests")
        .select("asset_id")
        .eq("household_id", householdId)
        .in("status", ["requested", "scheduled", "in_progress", "awaiting_parts"])
        .limit(500),
      admin
        .from("family_events")
        .select(EVENT_COLUMNS)
        .eq("household_id", householdId)
        .in("status", ["proposed", "planned", "confirmed"])
        .is("soft_deleted_at", null)
        .is("recurrence", null)
        // From two days back: an all-day event started at midnight, and its reminder comes that morning.
        .gte("starts_at", since(2))
        .lte("starts_at", horizon(2)),
      // A repeating event's row holds only its first date, however long ago; `eventsToRemind` works out the ones near now.
      admin
        .from("family_events")
        .select(EVENT_COLUMNS)
        .eq("household_id", householdId)
        .in("status", ["proposed", "planned", "confirmed"])
        .is("soft_deleted_at", null)
        .not("recurrence", "is", null)
        .lte("starts_at", horizon(2))
        .limit(500),
      admin.from("household_members").select("id, profile_id, member_type, status, display_name, setup_name, nickname, date_of_birth, special_occasion_date, special_occasion_label").eq("household_id", householdId),
      admin.from("household_roles").select("member_id, role").eq("household_id", householdId),
      admin.from("responsibilities").select("outcome_key, primary_member_id, backup_member_id").eq("household_id", householdId),
      admin.from("member_guardians").select("child_member_id, guardian_member_id").eq("household_id", householdId),
      // How long the household gives each responsibility before its backup is told (02-011).
      admin.from("playbook_items").select("outcome_key, escalation").eq("household_id", householdId).eq("active", true).neq("escalation", "{}").limit(200),
      admin.from("reminder_preferences").select("member_id, category, preset, enabled").eq("household_id", householdId),
      admin
        .from("notification_preferences")
        .select("member_id, enabled, quiet_from, quiet_until, quiet_from_minute, quiet_until_minute, learn_timing")
        .eq("household_id", householdId)
        .eq("channel", "in_app"),
      // The household's quiet hours and what an Admin decided for everyone, in one read.
      admin
        .from("policies")
        .select("name, rule")
        .eq("household_id", householdId)
        .eq("category", "notifications")
        .in("name", [QUIET_HOURS_POLICY, HOUSEHOLD_NOTIFICATIONS_POLICY])
        .eq("active", true),
      admin
        .from("notifications")
        .select(
          "id, recipient_member_id, thread_key, source_type, reminder_seq, scheduled_for, snooze_count, status, title, body, message, priority, earliest_at, latest_at, expires_at, reminder_policy, delivered_at, decision_factors",
        )
        .eq("household_id", householdId)
        .in("status", ["generated", "delivered", "seen"]),
      admin
        .from("notifications")
        .select("recipient_member_id, thread_key, reminder_seq")
        .eq("household_id", householdId)
        .in("status", ["acted", "dismissed"])
        .in("source_type", [...RECONCILED_SOURCE_TYPES])
        .gte("created_at", since(30)),
      // Entries HomeSend added below the household's bar: they remind as usual, marked "not yet confirmed" (decision 3, 2026-11-14).
      unconfirmedEntityIds(admin, householdId),
      // An Admin may switch decision 3 back: then a Checking entry's reminders wait until it is confirmed (the 2026-11-03 rule).
      loadNothingWaits(admin, householdId),
      // Exam days (a timetable read from HomeSend, or added on the School page): reminded like a school exam (2026-11-21).
      admin
        .from("school_exam_papers")
        .select("id, exam_id, subject, on_date, starts_at, exam:school_exams!school_exam_papers_exam_id_fkey(child_member_id, title, active)")
        .eq("household_id", householdId)
        .eq("active", true)
        .gte("on_date", since(1).slice(0, 10))
        .lte("on_date", horizon(3).slice(0, 10))
        .limit(60),
      // Every pet's name, for the responsibilities set up for one of them (02-012).
      admin.from("pets").select("id, name, setupName:setup_name").eq("household_id", householdId).eq("active", true).limit(100),
    ]);
  const holdChecking = nothingWaits.remindChecking === false;
  // A read that failed must not look like "everything there is done": its open reminders are left as they are.
  const unread = new Set<ReminderSourceType>();
  if (bills.error) unread.add("obligation");
  if (school.error || papers.error) unread.add("school_item").add("school_day");
  if (meals.error) unread.add("meal");
  if (groceries.error) unread.add("grocery_list");
  if (pets.error || petNames.error) unread.add("pet_care_need");
  if (assets.error || serviceRequests.error) unread.add("home_asset");
  if (events.error || repeatingEvents.error || members.error) unread.add("family_event");

  const billRows = (bills.data ?? []) as BillRow[];
  const repeatingRows = (repeatingEvents.data ?? []) as FamilyEventRow[];
  const datedEvents = [...((events.data ?? []) as FamilyEventRow[]), ...repeatingRows];
  const appointmentEvents = datedEvents.filter((row) => row.kind === "appointment");
  const [billMonths, exceptions, healthLinked, invited] = await Promise.all([
    monthsOnRecord(admin, householdId, billRows, localMoment(now, timeZone).dateKey),
    eventExceptions(admin, householdId, repeatingRows.map((row) => row.id)),
    healthLinkedEvents(admin, householdId, appointmentEvents.map((row) => row.id)),
    invitedTo(admin, householdId, datedEvents.map((row) => row.id)),
  ]);
  for (const row of appointmentEvents) row.health_linked = healthLinked === null || healthLinked.has(row.id);
  for (const row of datedEvents) row.invited = invited?.get(row.id) ?? [];
  if (billMonths === null) unread.add("obligation");
  if (exceptions === null || healthLinked === null || invited === null) unread.add("family_event");

  // 1. What the records say deserves a reminder.
  const memberRows = (members.data ?? []) as {
    id: string;
    profile_id: string | null;
    member_type: DirectoryMember["memberType"];
    status: string;
    display_name: string;
    setup_name?: string | null;
    nickname: string | null;
    date_of_birth: string | null;
    special_occasion_date?: string | null;
    special_occasion_label?: string | null;
  }[];
  const displayNames = new Map(memberRows.map((row) => [row.id, row.nickname || row.display_name]));

  const childSlugs = ownSlugs(memberRows.filter((row) => row.member_type === "child" && row.status === "active").map((row) => ({ id: row.id, name: row.display_name, setupName: row.setup_name })));
  const petSlugs = ownSlugs((petNames.data ?? []) as { id: string; name: string; setupName?: string | null }[]);

  const subjects: ReminderSubject[] = [];
  const schoolRows = new Map<ReminderSubject, SchoolItemRow>();
  for (const row of billMonths ? billRows : []) {
    const subject = billSubject(row, context, billMonths!.get(row.id));
    if (!checking.has(row.id)) push(subjects, subject);
    else if (!holdChecking) push(subjects, notYetConfirmed(subject, true, context.format));
  }
  const eventRows = eventsToRemind([...((events.data ?? []) as FamilyEventRow[]), ...(exceptions ? repeatingRows : [])], exceptions ?? new Map(), context);
  type PaperRead = { id: string; exam_id: string; subject: string; on_date: string; starts_at: string | null; exam: { child_member_id: string; title: string | null; active: boolean } | null };
  for (const paper of ((papers.data ?? []) as unknown as PaperRead[])) {
    if (!paper.exam?.active) continue;
    // An exam added as Checking (read from a photo): its days remind marked "not yet confirmed", or wait when an Admin chose that.
    const unconfirmed = checking.has(paper.exam_id);
    if (holdChecking && unconfirmed) continue;
    const read = examPaperSubject({ ...paper, child_member_id: paper.exam.child_member_id, exam_title: paper.exam.title, own_slug: childSlugs.get(paper.exam.child_member_id) }, displayNames.get(paper.exam.child_member_id) ?? null, context);
    const subject = unconfirmed ? notYetConfirmed(read, false, context.format) : read;
    if (subject && subject.expiresAt > now) subjects.push(subject);
  }
  for (const row of (school.data ?? []) as SchoolItemRow[]) {
    if (holdChecking && checking.has(row.id)) continue;
    // The same occasion as a family event that day is reminded once, by the event.
    if (sameOccasionAsEvent(row, eventRows, timeZone)) continue;
    const read = schoolSubject({ ...row, own_slug: childSlugs.get(row.child_member_id) }, displayNames.get(row.child_member_id) ?? null, context);
    const subject = checking.has(row.id) ? notYetConfirmed(read, false, context.format) : read;
    // Something already past its moment is no longer worth grouping with the rest.
    if (subject && subject.expiresAt > now) {
      subjects.push(subject);
      schoolRows.set(subject, row);
    }
  }
  for (const row of (meals.data ?? []) as (Omit<MealRow, "recipe_total_minutes"> & { recipes: { total_minutes: number } | { total_minutes: number }[] | null })[]) {
    const recipe = Array.isArray(row.recipes) ? row.recipes[0] : row.recipes;
    push(subjects, mealSubject({ ...row, recipe_total_minutes: recipe?.total_minutes ?? null }, context));
  }
  type Balance = { quantity: number | string; updated_at: string };
  type StockRead = Omit<StockedRow, "balance" | "listed"> & { inventory_balances: Balance | Balance[] | null; shopping_list_entries: { state: string }[] | null };
  const numeric = (value: number | string | null) => (value === null || value === undefined ? null : Number(value));
  const stocked = ((groceries.data ?? []) as unknown as StockRead[]).map((row): StockedRow => {
    const balance = Array.isArray(row.inventory_balances) ? row.inventory_balances[0] : row.inventory_balances;
    return {
      ...row,
      low_level: numeric(row.low_level),
      typical_quantity: numeric(row.typical_quantity),
      days_per_unit: numeric(row.days_per_unit),
      last_purchased_quantity: numeric(row.last_purchased_quantity),
      balance: balance ? { quantity: Number(balance.quantity), updated_at: balance.updated_at } : null,
      listed: (row.shopping_list_entries ?? []).some((entry) => entry.state === "to_buy"),
    };
  });
  push(subjects, grocerySubject(groceriesRunningLow(stocked, context), context));
  const serviceAsked = new Set(((serviceRequests.data ?? []) as { asset_id: string | null }[]).map((row) => row.asset_id));
  for (const row of serviceRequests.error ? [] : ((assets.data ?? []) as HomeAssetRow[])) subjects.push(...assetSubjects(row, serviceAsked.has(row.id), context));
  for (const row of (pets.data ?? []) as (Omit<PetCareRow, "pet_name"> & { pet_id: string; pets: { name: string; active: boolean } | { name: string; active: boolean }[] | null })[]) {
    const pet = Array.isArray(row.pets) ? row.pets[0] : row.pets;
    if (pet?.active) push(subjects, petSubject({ ...row, pet_name: pet.name, own_slug: petSlugs.get(row.pet_id) }, context));
  }
  // A calendar entry HomeSend recorded as Checking reminds too, marked "not yet confirmed" (14-068, events recorded first).
  for (const row of eventRows) {
    if (!checking.has(row.id)) push(subjects, familySubject(row, context));
    else if (!holdChecking) push(subjects, notYetConfirmed(familySubject(row, context), false, context.format));
  }
  // Birthdays and special days, from the members' own dates; one the household also wrote down as an event is told once, by the event.
  const occasionMembers = memberRows
    .filter((row) => row.status !== "inactive")
    .map((row) => ({
      id: row.id,
      name: row.nickname || row.display_name,
      member_type: row.member_type,
      date_of_birth: row.date_of_birth ?? null,
      special_occasion_date: row.special_occasion_date ?? null,
      special_occasion_label: row.special_occasion_label ?? null,
    }));
  const planned = eventRows.map((event) => ({ sourceId: event.id, title: event.title, start: new Date(event.starts_at) }));
  for (const subject of occasionSubjects(occasionMembers, context)) {
    const date = subject.anchor.kind === "day" ? subject.anchor.date : "";
    if (!sameTitledOnDay(planned, { title: subject.text("today", now).title, date, timeZone })) subjects.push(subject);
  }

  // 2. Who is responsible, and how they like to be reminded.
  const directory = buildDirectory(memberRows, roles.data ?? [], responsibilities.data ?? [], guardians.data ?? []);
  const policyRows = (householdPolicies.data ?? []) as { name: string; rule: unknown }[];
  const householdQuiet = quietFromPolicy(policyRows.find((row) => row.name === QUIET_HOURS_POLICY)?.rule);
  const householdChoices = parseHouseholdNotificationSettings(policyRows.find((row) => row.name === HOUSEHOLD_NOTIFICATIONS_POLICY)?.rule);
  const quietByMember = new Map<string, QuietHours | null>();
  for (const row of (channelPrefs.data ?? []) as { member_id: string; enabled: boolean; quiet_from: number | null; quiet_until: number | null; quiet_from_minute: number; quiet_until_minute: number }[]) {
    quietByMember.set(
      row.member_id,
      quietHoursFrom({ quietFrom: row.quiet_from, quietUntil: row.quiet_until, quietFromMinute: row.quiet_from_minute, quietUntilMinute: row.quiet_until_minute }),
    );
  }
  const prefs = new Map(
    ((reminderPrefs.data ?? []) as { member_id: string; category: string; preset: string; enabled: boolean }[]).map((row) => [
      `${row.member_id}|${row.category}`,
      row,
    ]),
  );
  const closedSeq = new Map<string, number>();
  for (const row of (closed.data ?? []) as { recipient_member_id: string; thread_key: string; reminder_seq: number }[]) {
    const key = `${row.recipient_member_id}|${row.thread_key}`;
    closedSeq.set(key, Math.max(closedSeq.get(key) ?? 0, row.reminder_seq));
  }

  const learning = new Set(
    ((channelPrefs.data ?? []) as { member_id: string; learn_timing?: boolean | null }[]).filter((row) => row.learn_timing).map((row) => row.member_id),
  );
  const learned = learning.size > 0 ? await learnedTimes(admin, householdId, learning, timeZone, now) : new Map<string, number>();

  // Each subject's one responsible person; then a child's school things due
  // the same day, going to the same person, become one reminder (23-008).
  const routed: { subject: ReminderSubject; recipient: ChosenRecipient }[] = [];
  const ownReminder = ownRemindersAbout((open.data ?? []) as OpenRow[]);
  for (const subject of subjects) {
    for (const recipient of chooseReminderRecipients(subject, directory))
      // Someone who set their own reminder about it hears that one, not this one too.
      if (!coveredByOwn(subject, recipient.memberId, ownReminder, (open.data ?? []) as OpenRow[])) routed.push({ subject, recipient });
  }
  const assignments = REMINDER_POLICIES.school.batching ? batchSchoolDays(routed, schoolRows, displayNames, context) : routed;

  const childQuietFor = (memberId: string): QuietHours | null => {
    const row = memberRows.find((candidate) => candidate.id === memberId);
    return row ? childQuietHours({ memberType: row.member_type, dateOfBirth: row.date_of_birth }, now) : null;
  };
  const settingsFor = (memberId: string, category: ReminderSubject["category"]) => {
    const chosen = prefs.get(`${memberId}|${category}`);
    // The household's starting timing, until this person picks their own.
    const householdPreset = presetForMember(householdChoices, category, null);
    return {
      preset: presetForMember(householdChoices, category, chosen?.preset),
      // A kind the household turned off reaches nobody, whatever a person chose.
      enabled: (chosen?.enabled ?? true) && !householdChoices.kindsOff.includes(category),
      // A child's own window, else their age's (27-015), else the household's.
      quiet: quietByMember.get(memberId) ?? childQuietFor(memberId) ?? (quietByMember.has(memberId) ? null : householdQuiet),
      // A timing the person chose themselves always wins over a learned one.
      // Saving the settings writes every kind, so only a preset other than
      // the one they would start from counts as a choice.
      learnedMinute:
        chosen && chosen.preset !== householdPreset ? null : (learned.get(`${memberId}|${category}`) ?? null),
    };
  };

  const waits = backupWaits((playbook.data ?? []) as { outcome_key: string; escalation: unknown }[]);
  const desired = new Map<string, DesiredReminder>();
  const subjectOf = new Map<string, ReminderSubject>();
  for (const { subject, recipient } of assignments) {
    const key = `${recipient.memberId}|${subject.threadKey}`;
    const planned = planReminder(subject, recipient, settingsFor(recipient.memberId, subject.category), closedSeq.get(key) ?? 0, timeZone, now);
    if (planned) {
      const backupAfterMinutes = backupWaitFor(subject.outcomeKeys, waits);
      desired.set(key, backupAfterMinutes === undefined ? planned : { ...planned, backupAfterMinutes });
      subjectOf.set(key, subject);
    }
  }

  // The backup hears about it only when the responsible person has not
  // answered the last reminder, and only once (23-010).
  const openRows = (open.data ?? []) as OpenRow[];
  const openByKey = new Map(openRows.map((row) => [`${row.recipient_member_id}|${row.thread_key}`, row]));
  const escalations: { primaryRowId: string; backupId: string }[] = [];
  for (const [key, want] of householdChoices.backupStep ? [...desired] : []) {
    if (want.recipientRole !== "primary") continue;
    const primaryOpen = openByKey.get(key);
    if (!primaryOpen) continue;
    const backupId = backupFor(subjectOf.get(key)!, directory, want.recipientMemberId);
    if (!backupId) continue;
    const backupKey = `${backupId}|${want.threadKey}`;
    if (desired.has(backupKey)) continue;
    const alreadyEscalated = openByKey.has(backupKey);
    if (!alreadyEscalated && !isUnanswered(want, primaryOpen, now)) continue;
    const escalation = planEscalation(
      want,
      backupId,
      displayNames.get(want.recipientMemberId) ?? null,
      settingsFor(backupId, want.category),
      closedSeq.get(backupKey) ?? 0,
      timeZone,
      now,
    );
    if (!escalation) continue;
    // The backup is asked once: a later reminder to the responsible person rewords theirs, and never sends it again.
    desired.set(backupKey, alreadyEscalated ? { ...escalation, reminderSeq: openByKey.get(backupKey)!.reminder_seq } : escalation);
    if (!alreadyEscalated) escalations.push({ primaryRowId: primaryOpen.id, backupId });
  }

  // The person's own channel step comes before the backup: a second way to reach
  // them, once, when their last reminder has gone unanswered (27-007).
  const channelSteps: { row: OpenRow; category: ReminderSubject["category"]; via: readonly DeliveryChannel[] }[] = [];
  for (const [key, want] of householdChoices.channelStep ? desired : new Map<string, DesiredReminder>()) {
    if (want.recipientRole !== "primary") continue;
    const step = REMINDER_POLICIES[want.category].channelEscalation;
    const row = openByKey.get(key);
    if (step && row && isUnansweredForChannel(want, row, now)) channelSteps.push({ row, category: want.category, via: step.via });
  }

  // 3. Bring the table in line.
  const result: ReconcileResult = { ran: true, created: 0, updated: 0, resolved: 0, expired: 0, delivered: 0 };
  const managed = new Set<string>(RECONCILED_SOURCE_TYPES);
  const seen = new Set<string>();

  for (const row of openRows) {
    // Anything past its own expiry stops being shown, whoever wrote it.
    if (row.expires_at && new Date(row.expires_at) <= now) {
      if (await setStatus(admin, row.id, "expired", now)) result.expired += 1;
      continue;
    }
    if (!row.source_type || !managed.has(row.source_type)) continue;

    const key = `${row.recipient_member_id}|${row.thread_key}`;
    const want = desired.get(key);
    if (!want) {
      if (unread.has(row.source_type as ReminderSourceType)) continue;
      // The source is done, the person turned this off, or it went to someone else.
      if (await setStatus(admin, row.id, "resolved", now)) result.resolved += 1;
      continue;
    }
    seen.add(key);
    const patch = patchFor(row, want, now);
    if (patch) {
      const { error } = await admin.from("notifications").update(patch).eq("id", row.id);
      if (!error) result.updated += 1;
    }
  }

  for (const [key, want] of desired) {
    if (seen.has(key) || subjectOf.get(key)?.onlyIfOpen) continue;
    const { error } = await admin.from("notifications").insert(insertFor(householdId, want));
    // A unique violation is a concurrent pass that got there first.
    if (!error) result.created += 1;
  }

  for (const { row, category, via } of channelSteps) {
    await escalateAcrossChannels(admin, { householdId, row, category, via, now, ...(adapters ? { adapters } : {}) });
  }

  // The trail says who it went to next, on the reminder that went unanswered.
  for (const { primaryRowId } of escalations) {
    await admin.from("notification_events").insert({
      household_id: householdId,
      notification_id: primaryRowId,
      event_type: "escalated",
      channel: "in_app",
      metadata: { to: "backup" },
    });
  }

  // 3b. Notices — what has happened and is still true — are brought in line the same way (module 27).
  await sweepNotices(admin, householdId, now, adapters ? { adapters } : {});

  // 4. What has come due is delivered — in the app always, and on the
  //    person's other live channels when it is still fresh.
  result.delivered += await deliverDueNotifications(admin, householdId, now, adapters);

  // 5. When the clock should look again: the next moment any of this changes by itself.
  await recordNextCheck(admin, householdId, nextReminderCheck(desired.values(), openByKey, now), marker, now);

  return result;
}

/** How long a pass's marker stands before the clock takes the household again. */
const PASS_MARKER_MINUTES = 10;

async function recordNextCheck(admin: SupabaseClient, householdId: string, at: Date, marker: string, now: Date): Promise<void> {
  const { data } = await admin
    .from("notification_reconciliations")
    .update({ next_due_at: at.toISOString() })
    .eq("household_id", householdId)
    .eq("next_due_at", marker)
    .select("household_id");
  if (data && data.length > 0) return;
  // A forced pass for a household no page has opened yet gets its row. A row a write moved to now keeps now (the insert conflicts).
  await admin.from("notification_reconciliations").insert({ household_id: householdId, reconciled_at: now.toISOString(), next_due_at: at.toISOString() });
}

const EVENT_COLUMNS = "id, title, kind, starts_at, ends_at, status, owner_member_id, all_day, timezone, recurrence, external_id, visibility";

/**
 * What the household has on record for the later months of a repeating bill
 * that still has an old month open: paid ahead, skipped, or an amount given.
 * Read only for those bills, which are few. Null when it can't be read.
 */
async function monthsOnRecord(admin: SupabaseClient, householdId: string, rows: readonly BillRow[], today: string): Promise<Map<string, BillMonths> | null> {
  const behind = rows.filter((row) => row.due_on && billDueToRemind(row, today)?.dueOn !== row.due_on && row.recurrence).map((row) => row.id);
  const months = new Map<string, { closed: Set<string>; given: Map<string, { amountMinor: number; currency: string }> }>();
  if (behind.length === 0) return months;
  // A year back holds every month that could be the one reminded about; the bill's own older months stay as they are.
  const since = shiftDate(today, -366).slice(0, 7);
  const [paid, skipped, given] = await Promise.all([
    admin.from("obligation_history").select("obligation_id, period_label, amount_minor, due_minor").eq("household_id", householdId).in("obligation_id", behind).gte("period_label", since).limit(1000),
    admin.from("obligation_skips").select("obligation_id, period_label").eq("household_id", householdId).in("obligation_id", behind).gte("period_label", since).limit(1000),
    admin.from("obligation_periods").select("obligation_id, period_label, amount_minor, currency").eq("household_id", householdId).in("obligation_id", behind).gte("period_label", since).limit(1000),
  ]);
  if (paid.error || skipped.error || given.error) return null;
  const of = (id: string) => {
    const found = months.get(id) ?? { closed: new Set<string>(), given: new Map<string, { amountMinor: number; currency: string }>() };
    months.set(id, found);
    return found;
  };
  type Month = { obligation_id: string; period_label: string; amount_minor: number; currency: string };
  // A month paid only in part is still owed.
  for (const row of (paid.data ?? []) as (Pick<Month, "obligation_id" | "period_label">)[]) if (!isPartRow(row as never)) of(row.obligation_id).closed.add(row.period_label);
  for (const row of (skipped.data ?? []) as Pick<Month, "obligation_id" | "period_label">[]) of(row.obligation_id).closed.add(row.period_label);
  for (const row of (given.data ?? []) as Month[]) of(row.obligation_id).given.set(row.period_label, { amountMinor: Number(row.amount_minor), currency: row.currency });
  return months;
}

/** Which of these calendar events a Health appointment stands behind, or null when that could not be read. */
async function healthLinkedEvents(admin: SupabaseClient, householdId: string, eventIds: readonly string[]): Promise<Set<string> | null> {
  if (eventIds.length === 0) return new Set();
  const { data, error } = await admin.from("health_appointments").select("family_event_id").eq("household_id", householdId).in("family_event_id", [...eventIds]);
  return error ? null : new Set(((data ?? []) as { family_event_id: string }[]).map((row) => row.family_event_id));
}

/** Who is on each event and has not declined, or null when that could not be read. */
async function invitedTo(admin: SupabaseClient, householdId: string, eventIds: readonly string[]): Promise<Map<string, string[]> | null> {
  const byEvent = new Map<string, string[]>();
  if (eventIds.length === 0) return byEvent;
  const { data, error } = await admin.from("event_participants").select("event_id, member_id").eq("household_id", householdId).neq("response", "no").in("event_id", [...eventIds]).limit(3000);
  if (error) return null;
  for (const row of (data ?? []) as { event_id: string; member_id: string }[]) byEvent.set(row.event_id, [...(byEvent.get(row.event_id) ?? []), row.member_id]);
  return byEvent;
}

/** One date's own changes to a repeating event, by event. Null when they can't be read: a date called off must never remind. */
async function eventExceptions(admin: SupabaseClient, householdId: string, eventIds: readonly string[]): Promise<Map<string, OccurrenceException[]> | null> {
  const byEvent = new Map<string, OccurrenceException[]>();
  if (eventIds.length === 0) return byEvent;
  const { data, error } = await admin
    .from("event_exceptions")
    .select("event_id, occurrence_date, cancelled, title, starts_at, ends_at")
    .eq("household_id", householdId)
    .in("event_id", [...eventIds])
    .limit(1000);
  if (error) return null;
  for (const row of (data ?? []) as { event_id: string; occurrence_date: string; cancelled: boolean; title: string | null; starts_at: string | null; ends_at: string | null }[]) {
    byEvent.set(row.event_id, [
      ...(byEvent.get(row.event_id) ?? []),
      {
        occurrenceDate: row.occurrence_date,
        cancelled: row.cancelled === true,
        title: row.title ?? null,
        startsAt: row.starts_at ? new Date(row.starts_at) : null,
        endsAt: row.ends_at ? new Date(row.ends_at) : null,
      },
    ]);
  }
  return byEvent;
}

function push(list: ReminderSubject[], subject: ReminderSubject | null): void {
  if (subject) list.push(subject);
}

/**
 * School items for one child, due the same local day and going to the same
 * person, replaced by one grouped subject. Everything else passes through.
 */
export function batchSchoolDays(
  routed: readonly { subject: ReminderSubject; recipient: ChosenRecipient }[],
  schoolRows: ReadonlyMap<ReminderSubject, SchoolItemRow>,
  names: ReadonlyMap<string, string>,
  context: SourceContext,
): { subject: ReminderSubject; recipient: ChosenRecipient }[] {
  const groups = new Map<string, { recipient: ChosenRecipient; items: { row: SchoolItemRow; subject: ReminderSubject }[] }>();
  const rest: { subject: ReminderSubject; recipient: ChosenRecipient }[] = [];
  for (const entry of routed) {
    const row = schoolRows.get(entry.subject);
    if (!row) {
      rest.push(entry);
      continue;
    }
    const day =
      entry.subject.anchor.kind === "day" ? entry.subject.anchor.date : localMoment(entry.subject.anchor.at, context.timeZone).dateKey;
    const key = `${entry.recipient.memberId}|${row.child_member_id}|${day}`;
    const group = groups.get(key) ?? { recipient: entry.recipient, items: [] };
    group.items.push({ row, subject: entry.subject });
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const childId = group.items[0]!.row.child_member_id;
    const batched = schoolDaySubject(group.items, names.get(childId) ?? null, context);
    if (batched) rest.push({ subject: batched, recipient: group.recipient });
    else for (const item of group.items) rest.push({ subject: item.subject, recipient: group.recipient });
  }
  return rest;
}

/** How long a person's past actions are looked at to learn their timing. */
const LEARNING_WINDOW_DAYS = 60;

/**
 * Everything of this household's that has come due: marked delivered (the
 * inbox), and sent on the recipient's other live channels while it is still
 * fresh — a reminder pushed two hours late is noise, so it waits in the app.
 * Run by every reconcile and, every five minutes, by the dispatch clock
 * (`/api/v1/notifications/dispatch`), so a reminder lands at its time.
 * Returns how many came due.
 */
export async function deliverDueNotifications(
  admin: SupabaseClient,
  householdId: string,
  now: Date,
  adapters?: Record<DeliveryChannel, ChannelAdapter>,
): Promise<number> {
  const managed = new Set<string>(RECONCILED_SOURCE_TYPES);
  let delivered = 0;
  const { data: due, error: dueError } = await admin
    .from("notifications")
    .update({ status: "delivered", delivered_at: now.toISOString() })
    .eq("household_id", householdId)
    .eq("status", "generated")
    .lte("scheduled_for", now.toISOString())
    .select("id, recipient_member_id, title, body, message, priority, scheduled_for, source_type, category");
  // Refused is not "nothing due": the clock must see it, or reminders stop with every run green.
  if (dueError) throw new Error(`due reminders not marked: ${dueError.code ?? "unknown"}`);
  for (const row of (due ?? []) as { id: string; recipient_member_id: string; title: string; body: string; message: unknown; priority: string; scheduled_for: string; source_type: string | null; category: string | null }[]) {
    delivered += 1;
    const fresh = now.getTime() - new Date(row.scheduled_for).getTime() <= FRESH_DELIVERY_MINUTES * 60_000;
    // A health reminder held back by quiet hours is timed for its person too, so it goes out the same way when it lands.
    const ownDelivery = row.source_type !== null && (managed.has(row.source_type) || TIMED_ELSEWHERE.has(row.source_type));
    if (fresh && ownDelivery) {
      await deliverNotification(
        admin,
        {
          householdId,
          notificationId: row.id,
          recipientMemberId: row.recipient_member_id,
          notification: { title: row.title, body: row.body, priority: row.priority === "critical" || row.priority === "high" || row.priority === "low" ? row.priority : "normal" },
          copy: parseCopy(row.message),
          // Only reminders reach here (a record's, HomeTalk's, health's): each was timed for this person.
          reason: "reminder",
          category: row.category,
          now,
        },
        adapters,
      );
    }
  }

  return delivered;
}

/**
 * When each learning member usually acts on each kind of reminder, from the
 * times they acted on one (23-012). Only members who asked for it are read.
 */
async function learnedTimes(
  admin: SupabaseClient,
  householdId: string,
  members: ReadonlySet<string>,
  timeZone: string,
  now: Date,
): Promise<Map<string, number>> {
  const { data } = await admin
    .from("notification_events")
    .select("created_at, notifications!inner(recipient_member_id, category)")
    .eq("household_id", householdId)
    .eq("event_type", "acted")
    .gte("created_at", new Date(now.getTime() - LEARNING_WINDOW_DAYS * 86_400_000).toISOString())
    .limit(2000);
  const times = new Map<string, Date[]>();
  for (const row of (data ?? []) as { created_at: string; notifications: { recipient_member_id: string; category: string } | { recipient_member_id: string; category: string }[] | null }[]) {
    const notification = Array.isArray(row.notifications) ? row.notifications[0] : row.notifications;
    if (!notification || !members.has(notification.recipient_member_id)) continue;
    const key = `${notification.recipient_member_id}|${notification.category}`;
    times.set(key, [...(times.get(key) ?? []), new Date(row.created_at)]);
  }
  const learned = new Map<string, number>();
  for (const [key, acted] of times) {
    const time = learnedMinuteFrom(acted, timeZone);
    if (time) learned.set(key, time.minute);
  }
  return learned;
}

async function setStatus(admin: SupabaseClient, id: string, status: "resolved" | "expired", now: Date): Promise<boolean> {
  const { error } = await admin
    .from("notifications")
    .update({ status, ...(status === "resolved" ? { resolved_at: now.toISOString() } : {}) })
    .eq("id", id)
    .in("status", ["generated", "delivered", "seen"]);
  return !error;
}

/** Why a reminder is what it is, in closed words — read back to explain it, never shown raw. */
export function decisionFactors(want: DesiredReminder): Record<string, unknown> {
  return {
    recipientRole: want.recipientRole,
    stage: want.stageKey,
    placement: want.placement,
    ...(want.timing === "learned" ? { timing: "learned" } : {}),
    ...(want.escalatedFrom ? { escalatedFrom: want.escalatedFrom } : {}),
    ...(want.items ? { items: want.items } : {}),
  };
}

function contentOf(want: DesiredReminder) {
  return {
    title: want.title.slice(0, 160),
    body: want.body.slice(0, 500),
    message: want.copy,
    priority: want.storedPriority,
    category: want.category,
    earliest_at: want.earliestAt.toISOString(),
    latest_at: want.latestAt.toISOString(),
    expires_at: want.expiresAt.toISOString(),
    reminder_policy: want.reminderPolicy,
  };
}

function insertFor(householdId: string, want: DesiredReminder) {
  return {
    household_id: householdId,
    recipient_member_id: want.recipientMemberId,
    type: "action",
    thread_key: want.threadKey,
    action: want.action,
    status: "generated",
    source_type: want.sourceType,
    source_id: want.sourceId,
    reminder_seq: want.reminderSeq,
    scheduled_for: want.scheduledFor.toISOString(),
    decision_factors: decisionFactors(want),
    ...contentOf(want),
  };
}

/**
 * The smallest update that makes an open reminder what it should be, or null
 * when it already is. A new stage starts the reminder over (it is news
 * again); within a stage, a snooze the person chose is kept.
 */
export function patchFor(row: OpenRow, want: DesiredReminder, now: Date): Record<string, unknown> | null {
  const content = contentOf(want);
  if (want.reminderSeq !== row.reminder_seq) {
    return {
      ...content,
      reminder_seq: want.reminderSeq,
      scheduled_for: want.scheduledFor.toISOString(),
      status: "generated",
      seen_at: null,
      delivered_at: null,
      decision_factors: decisionFactors(want),
    };
  }

  const patch: Record<string, unknown> = {};
  if (row.title !== content.title) patch.title = content.title;
  if (row.body !== content.body) patch.body = content.body;
  // The message is compared as its parameters: a reminder written before
  // messages existed gains one, and a change only in how it reads elsewhere
  // (a time, in another language) still reaches every reader.
  if (!sameCopy(row.message, content.message)) patch.message = content.message;
  if (row.priority !== content.priority) patch.priority = content.priority;
  if (row.reminder_policy !== content.reminder_policy) patch.reminder_policy = content.reminder_policy;
  for (const field of ["earliest_at", "latest_at", "expires_at"] as const) {
    if (!sameInstant(row[field], content[field])) patch[field] = content[field];
  }
  // A snoozed reminder waits for the time its person chose.
  if (row.snooze_count === 0 && !sameInstant(row.scheduled_for, want.scheduledFor.toISOString())) {
    patch.scheduled_for = want.scheduledFor.toISOString();
    // Why it lands when it does travels with the time it lands.
    patch.decision_factors = decisionFactors(want);
    // Moved into the future (the due date changed): it waits again, and is
    // delivered afresh when its new time comes.
    if (want.scheduledFor > now && row.status !== "generated") {
      patch.status = "generated";
      patch.delivered_at = null;
      patch.seen_at = null;
    }
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

function sameInstant(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return new Date(a).getTime() === new Date(b).getTime();
}

/** At most this many households take a reminder pass on one tick of the delivery clock. */
export const STAGE_HOUSEHOLDS_PER_TICK = 40;

/**
 * Reminders whose next stage is due move on with the delivery clock, not
 * only when somebody opens the app (the owner's review, 2026-10-22: a school
 * trip's "this morning" reminder, due at 7:00, was made at 7:25, when someone
 * happened to open WonderHome; the daily sweep comes at 8:30). Each pass
 * records when the household next needs one (`next_due_at`: a stage, an
 * expiry, an escalation's wait — `nextReminderCheck`), and a write to the
 * records it reads, or a person closing a reminder, moves that to now (a
 * database trigger). Every five minutes the households that are due take the
 * same pass a page load gives them, under the same five-minute claim, so a
 * page load and the clock never both run it: the longest-waiting first, at
 * most `STAGE_HOUSEHOLDS_PER_TICK` a tick, and nobody else is read.
 */
export async function advanceDueStages(
  admin: SupabaseClient,
  now: Date = new Date(),
  options: { limit?: number; pass?: (householdId: string) => Promise<ReconcileResult> } = {},
): Promise<SweepSummary> {
  const limit = options.limit ?? STAGE_HOUSEHOLDS_PER_TICK;
  const pass = options.pass ?? ((householdId: string) => reconcileHouseholdReminders(admin, householdId, { now }));
  const summary: SweepSummary = { households: 0, created: 0, updated: 0, resolved: 0, expired: 0, delivered: 0 };
  const { data: due, error } = await admin
    .from("notification_reconciliations")
    .select("household_id")
    .lte("next_due_at", now.toISOString())
    .order("next_due_at", { ascending: true })
    .limit(limit);
  if (error) return summary;
  for (const { household_id: householdId } of (due ?? []) as { household_id: string }[]) {
    const result = await pass(householdId);
    if (!result.ran) continue;
    summary.households += 1;
    summary.created += result.created;
    summary.updated += result.updated;
    summary.resolved += result.resolved;
    summary.expired += result.expired;
    summary.delivered += result.delivered;
  }
  return summary;
}

export type SweepSummary = { households: number; created: number; updated: number; resolved: number; expired: number; delivered: number };

/**
 * The daily pass over every active household, for the ones nobody opened
 * today: their reminders still move on, expire and resolve. Forced, since
 * the throttle exists for page loads, not for this.
 */
export async function reconcileAllHouseholds(admin: SupabaseClient, now: Date = new Date(), limit = 500): Promise<SweepSummary> {
  const { data } = await admin.from("households").select("id").eq("status", "active").limit(limit);
  const summary: SweepSummary = { households: 0, created: 0, updated: 0, resolved: 0, expired: 0, delivered: 0 };
  for (const row of (data ?? []) as { id: string }[]) {
    const result = await reconcileHouseholdReminders(admin, row.id, { now, force: true });
    if (!result.ran) continue;
    summary.households += 1;
    summary.created += result.created;
    summary.updated += result.updated;
    summary.resolved += result.resolved;
    summary.expired += result.expired;
    summary.delivered += result.delivered;
  }
  return summary;
}

export { buildDirectory };
