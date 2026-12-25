import type { SupabaseClient } from "@supabase/supabase-js";
import { TIDY_REASONS } from "../homesend/archive-reasons";
import type { TidiedEntry } from "../homebrain/intake/tidy";

import { formatterFor } from "../i18n/format";
import { NO_MEMBER_CHOICES, parseHouseholdSettings, resolvePreferences } from "../i18n/preferences";
import { log } from "../observability/logger";
import type { ChannelAdapter, DeliveryChannel } from "./channels";
import { createNotification } from "./create";
import {
  aiKeyNotices,
  chatNotices,
  eventChangeNotices,
  eventReplyNotices,
  goalCheckInNotices,
  schoolWorkNotices,
  type SchoolWorkRow,
  helperAbsenceNotices,
  homesendNotices,
  homesendQuestionNotices,
  homesendSummaryNotices,
  SUMMARY_HOUR,
  type SetAsideRow,
  type AddedRow,
  type NeedsYouRow,
  NOTICE_SOURCE_TYPES,
  orderNotices,
  autopayNotices,
  type AutopayRunRow,
  weatherNotices,
  type AbsenceRow,
  type AiKeyAlertRow,
  type ChatMessageRow,
  type ChatParticipantRow,
  type ChatThreadRow,
  type CheckInRow,
  type EventChangeRow,
  type ParticipantRow,
  type EventRow,
  type GuestRow,
  type HelperRow,
  type CheckingRow,
  type HomeSendRow,
  type Notice,
  type OrderRow,
} from "./notices";
import { householdWeather } from "../home/weather-service";
import type { LaundryNeed, LaundryState } from "../home/laundry";
import { buildDirectory } from "./plan";
import { reminderText } from "./sources";
import { localMoment } from "./timing";

/**
 * Bringing a household's notices in line with its records (stories 27-004 to
 * 27-014). The same shape as the reminder pass: read what the records say,
 * work out the one notice each deserves for one person, and make the
 * notifications table agree — create what is new (and send it, once), rewrite
 * what changed, resolve what has settled. Running it twice changes nothing.
 *
 * It is called from the reminder pass (a page opened, the daily sweep) and by
 * the delivery clock for any household whose records changed since its last
 * tick (`householdsWithNoticeChanges`), so a notice lands within minutes of the
 * thing that happened, whether or not anyone has the app open.
 *
 * A person who dismissed a notice is not told the same thing again; one whose
 * words have since changed (an order that shipped after it was placed) is.
 */

export type NoticeSweep = { created: number; updated: number; resolved: number };
const NOTHING: NoticeSweep = { created: 0, updated: 0, resolved: 0 };
const OPEN = ["generated", "delivered", "seen"];

type Open = { id: string; recipient_member_id: string; thread_key: string; title: string; body: string };

/** Today's tidy, as its run row keeps it: ids, reasons and who sent each, nothing else. */
function tidiedToday(rows: unknown): TidiedEntry[] {
  const archived = (Array.isArray(rows) ? (rows[0] as { archived?: unknown } | undefined)?.archived : null) ?? [];
  if (!Array.isArray(archived)) return [];
  return archived.filter(
    (entry): entry is TidiedEntry =>
      Boolean(entry) && typeof (entry as TidiedEntry).id === "string" && (TIDY_REASONS as readonly string[]).includes((entry as TidiedEntry).reason),
  );
}

export async function sweepNotices(
  admin: SupabaseClient,
  householdId: string,
  now: Date = new Date(),
  options: { adapters?: Record<DeliveryChannel, ChannelAdapter> } = {},
): Promise<NoticeSweep> {
  try {
    return await sweep(admin, householdId, now, options.adapters);
  } catch (thrown) {
    // A notice pass that fails leaves the notices as they were; it never takes a page down.
    log.warn("notice sweep failed", { reason: thrown instanceof Error ? thrown.name : "unknown" });
    return NOTHING;
  }
}

async function sweep(admin: SupabaseClient, householdId: string, now: Date, adapters: Record<DeliveryChannel, ChannelAdapter> | undefined): Promise<NoticeSweep> {
  const { data: household } = await admin.from("households").select("timezone, region, currency, measurement_system, default_language").eq("id", householdId).maybeSingle();
  if (!household) return NOTHING;
  const settings = parseHouseholdSettings({ ...household, language: household.default_language });
  const format = formatterFor(resolvePreferences(NO_MEMBER_CHOICES, { ...settings, language: "en" }));
  const timeZone = settings.timezone;
  const since = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const today = localMoment(now, timeZone).dateKey;

  const [members, roles, responsibilities, guardians, items, checks, addedToday, setAsideToday, needsOpen, events, absences, helpers, orders, changes, checkIns, schoolWork, chatMessages, chatThreads, chatParticipants, open, closed, keyAlerts, tidyRun, autopayRuns] = await Promise.all([
    admin.from("household_members").select("id, profile_id, member_type, status, display_name, nickname").eq("household_id", householdId),
    admin.from("household_roles").select("member_id, role").eq("household_id", householdId),
    admin.from("responsibilities").select("outcome_key, primary_member_id, backup_member_id").eq("household_id", householdId),
    admin.from("member_guardians").select("child_member_id, guardian_member_id").eq("household_id", householdId),
    // Everything still waiting, however old: one grouped notice counts it all, and the 30-day archive bounds it.
    admin.from("home_send_items").select("id, created_by_member_id, status, classified_kind, content_type, updated_at").eq("household_id", householdId).in("status", ["classified", "failed"]).order("updated_at", { ascending: false }).limit(500),
    // Entries added as Checking in the last month, with HomeTalk's questions about them (14-062).
    admin.from("home_send_items").select("id, status, updated_at, checking:understanding->checking").eq("household_id", householdId).eq("status", "routed").gte("updated_at", since(30)).limit(200),
    // What HomeSend added in the last day, for the daily summary (counted on the household's own day).
    admin.from("homesend_changes").select("created_by_member_id, created_at, confirmation_state").eq("household_id", householdId).eq("change_type", "created").is("undone_at", null).gte("created_at", since(1)).limit(500),
    // What HomeSend set aside on its own today, for the same summary (2026-11-20).
    admin.from("home_send_items").select("created_by_member_id, archived_at, archive_reason").eq("household_id", householdId).eq("status", "archived").gte("archived_at", since(1)).limit(500),
    // The open "Needs you" questions; before their migration the read fails, and the older notices speak instead.
    admin.from("needs_you_items").select("recipient_member_id, source, kind:prompt->>kind").eq("household_id", householdId).eq("status", "open").limit(500),
    admin.from("family_events").select("id, title, owner_member_id, starts_at, ends_at, kind, status, all_day").eq("household_id", householdId).gte("starts_at", since(1)).limit(300),
    admin.from("availability_exceptions").select("id, member_id, on_date").eq("household_id", householdId).eq("available", false).gte("on_date", today).limit(200),
    admin.from("helper_profiles").select("member_id").eq("household_id", householdId),
    admin.from("orders").select("id, provider, status, total_minor, currency, approved_by_member_id, updated_at").eq("household_id", householdId).gte("updated_at", since(3)).limit(100),
    admin.from("family_event_changes").select("id, event_id, kind, changed_by_member_id, new_starts_at, created_at").eq("household_id", householdId).gte("created_at", since(3)).limit(100),
    // A child's "Done" waiting for a grown-up; before the verification migration there is none (the read fails and is empty).
    admin.from("child_goal_checkins").select("id, goal_id, child_member_id, on_day, verified_at, child_goals(title)").eq("household_id", householdId).is("verified_at", null).gte("on_day", since(7).slice(0, 10)).limit(200),
    // School work a child marked done, waiting the same way.
    admin.from("school_items").select("id, child_member_id, title, status, completed_at").eq("household_id", householdId).eq("status", "submitted").gte("completed_at", since(7)).limit(200),
    // Chat: the last week's messages (their words only to see who is mentioned), the chats and who has read what.
    // Before the chat tables exist these reads fail and are empty.
    admin.from("chat_messages").select("thread_id, author_member_id, created_at, body, removed_at").eq("household_id", householdId).gte("created_at", since(7)).order("created_at", { ascending: false }).limit(500),
    admin.from("chat_threads").select("id, kind, title").eq("household_id", householdId).gte("last_message_at", since(7)).limit(200),
    admin.from("chat_participants").select("thread_id, member_id, left_at, last_read_at").eq("household_id", householdId).limit(2000),
    admin.from("notifications").select("id, recipient_member_id, thread_key, title, body").eq("household_id", householdId).in("source_type", [...NOTICE_SOURCE_TYPES]).in("status", OPEN).limit(1000),
    admin.from("notifications").select("recipient_member_id, thread_key, title, body").eq("household_id", householdId).in("source_type", [...NOTICE_SOURCE_TYPES]).in("status", ["acted", "dismissed"]).gte("created_at", since(14)).limit(1000),
    // The household's AI keys a provider has stopped taking; before the alerts migration the call fails and is empty.
    Promise.resolve()
      .then(() => admin.rpc("household_ai_key_alerts", { p_household_id: householdId }))
      .catch(() => ({ data: [] })),
    // What HomeSend's daily tidy set aside today, for the one line in the grouped notice; before its migration the read fails and is empty.
    Promise.resolve()
      .then(() => admin.from("homesend_tidy_runs").select("archived").eq("household_id", householdId).eq("run_on", today).limit(1))
      .catch(() => ({ data: [] })),
    // Bills marked paid by autopay in the last three days (11-024); before its migration the read fails and is empty.
    Promise.resolve()
      .then(() => admin.from("obligation_autopay_runs").select("id, obligation_id, amount_minor, currency, owner_member_id, state, created_at, obligations(name)").eq("household_id", householdId).gte("created_at", since(3)).limit(100))
      .catch(() => ({ data: [] })),
  ]);

  const memberRows = (members.data ?? []) as { id: string; profile_id: string | null; member_type: "adult" | "child" | "helper"; status: string; display_name: string; nickname: string | null }[];
  const names = new Map(memberRows.map((row) => [row.id, row.nickname || row.display_name]));
  const directory = buildDirectory(memberRows, roles.data ?? [], responsibilities.data ?? [], guardians.data ?? []);

  const eventRows = (events.data ?? []) as EventRow[];
  const guestRows = eventRows.length > 0
    ? (((await admin.from("event_guests").select("event_id, response, party_size").eq("household_id", householdId).in("event_id", eventRows.map((row) => row.id)).limit(3000)).data ?? []) as GuestRow[])
    : [];
  const participantRows = eventRows.length > 0
    ? (((await admin.from("event_participants").select("event_id, member_id, response").eq("household_id", householdId).in("event_id", eventRows.map((row) => row.id)).limit(3000)).data ?? []) as ParticipantRow[])
    : [];
  const helperRows: HelperRow[] = ((helpers.data ?? []) as { member_id: string }[]).map((row) => ({ member_id: row.member_id, name: names.get(row.member_id) ?? "Your helper" }));

  // Weather speaks only where it changes a plan, and only where the household has weather on:
  // read the forecast only when there is an outing or outdoor washing for it to change.
  const weatherNeeds = await weatherCandidates(admin, householdId, eventRows, now);
  const forecast = weatherNeeds.outings || weatherNeeds.laundry.length > 0 ? await householdWeather(admin, householdId, { now, hours: 36 }) : null;
  const weather = forecast?.state === "ready" ? weatherNotices(forecast.windows, eventRows, weatherNeeds.laundry, directory, now, timeZone) : [];

  const wanted: Notice[] = [
    // One daily summary with the "Needs you" count (2026-11-14); the grouped "waiting" and "questions" notices only before its migration.
    ...(needsOpen.error
      ? [
          ...homesendNotices((items.data ?? []) as HomeSendRow[], directory, now, timeZone, tidiedToday(tidyRun.data)),
          ...homesendQuestionNotices((checks.data ?? []) as CheckingRow[], directory, now),
        ]
      : homesendSummaryNotices((addedToday.data ?? []) as AddedRow[], (needsOpen.data ?? []) as NeedsYouRow[], directory, now, timeZone, (setAsideToday.data ?? []) as SetAsideRow[])),
    ...eventReplyNotices(eventRows, guestRows, directory, now),
    ...helperAbsenceNotices((absences.data ?? []) as AbsenceRow[], helperRows, directory, now, timeZone),
    ...orderNotices((orders.data ?? []) as OrderRow[], directory, now),
    ...autopayNotices(
      ((autopayRuns.data ?? []) as (Omit<AutopayRunRow, "bill_name"> & { obligations: { name: string } | { name: string }[] | null })[]).map((row) => {
        const bill = Array.isArray(row.obligations) ? row.obligations[0] : row.obligations;
        return { ...row, bill_name: bill?.name ?? "A bill" };
      }),
      directory,
      now,
    ),
    ...weather,
    ...checkInNotices((checkIns.data ?? []) as (CheckInRow & { child_goals: { title: string } | { title: string }[] | null })[], directory, names, now),
    ...schoolWorkNotices((schoolWork.data ?? []) as SchoolWorkRow[], directory, names, now),
    ...eventChangeNotices((changes.data ?? []) as EventChangeRow[], eventRows, participantRows, directory, names, now, timeZone),
    ...aiKeyNotices((keyAlerts.data ?? []) as AiKeyAlertRow[], directory, now),
    ...chatNotices((chatThreads.data ?? []) as ChatThreadRow[], (chatParticipants.data ?? []) as ChatParticipantRow[], (chatMessages.data ?? []) as ChatMessageRow[], directory, names, now),
  ];

  const result: NoticeSweep = { created: 0, updated: 0, resolved: 0 };
  const openByKey = new Map(((open.data ?? []) as Open[]).map((row) => [`${row.recipient_member_id}|${row.thread_key}`, row]));
  const closedKeys = new Set(((closed.data ?? []) as { recipient_member_id: string; thread_key: string; title: string; body: string }[]).map((row) => `${row.recipient_member_id}|${row.thread_key}|${row.title}|${row.body}`));
  const wantedKeys = new Set<string>();

  for (const notice of wanted) {
    const key = `${notice.recipientMemberId}|${notice.threadKey}`;
    wantedKeys.add(key);
    const words = reminderText(notice.title, notice.body, notice.priority === "high" ? "high" : "medium", format);
    const existing = openByKey.get(key);
    if (existing && existing.title === words.title.slice(0, 160) && existing.body === words.body.slice(0, 500)) continue;
    if (!existing && closedKeys.has(`${key}|${words.title.slice(0, 160)}|${words.body.slice(0, 500)}`)) continue;
    const created = await createNotification(
      admin,
      {
        householdId,
        decision: {
          kind: "notify",
          recipientMemberId: notice.recipientMemberId,
          type: "action",
          threadKey: notice.threadKey,
          updatesExistingThread: Boolean(existing),
          deliverAt: now,
          impact: words.body,
          action: notice.action,
          factors: { riskLevel: notice.priority === "high" ? "high" : "low", source: notice.sourceType },
        },
        title: words.title,
        body: words.body,
        category: notice.category,
        source: { type: notice.sourceType, id: notice.sourceId },
        copy: words.copy,
        reason: "reminder",
        refreshUnread: true,
        expiresAt: notice.expiresAt,
      },
      { now, ...(adapters ? { adapters } : {}) },
    );
    if (created) result[existing ? "updated" : "created"] += 1;
  }

  // What the records no longer say is resolved: the item was confirmed, the absence undone, the event over.
  for (const [key, row] of openByKey) {
    if (wantedKeys.has(key)) continue;
    const { error } = await admin.from("notifications").update({ status: "resolved", resolved_at: now.toISOString() }).eq("id", row.id).in("status", OPEN);
    if (!error) result.resolved += 1;
  }
  return result;
}

/**
 * The households whose records a notice reads from changed since `since`: the
 * delivery clock sweeps these, so nobody has to open the app for a notice to
 * land. Bounded, and read from each table's own "recently changed" index.
 */
export async function householdsWithNoticeChanges(admin: SupabaseClient, since: Date, limit = 200): Promise<string[]> {
  const iso = since.toISOString();
  const [items, guests, orders, absences, changes, checkIns, schoolWork, chat, keys, autopay, autopaySettled] = await Promise.all([
    admin.from("home_send_items").select("household_id").gte("updated_at", iso).limit(limit),
    admin.from("event_guests").select("household_id").gte("updated_at", iso).limit(limit),
    admin.from("orders").select("household_id").gte("updated_at", iso).limit(limit),
    admin.from("availability_exceptions").select("household_id").gte("created_at", iso).limit(limit),
    admin.from("family_event_changes").select("household_id").gte("created_at", iso).limit(limit),
    admin.from("child_goal_checkins").select("household_id").gte("created_at", iso).limit(limit),
    admin.from("school_items").select("household_id").eq("status", "submitted").gte("completed_at", iso).limit(limit),
    admin.from("chat_messages").select("household_id").gte("created_at", iso).limit(limit),
    Promise.resolve()
      .then(() => admin.rpc("ai_key_alert_households", { p_since: iso }))
      .catch(() => ({ data: [] })),
    // A bill marked paid by autopay, or its run undone or confirmed (11-024); none before its migration.
    Promise.resolve()
      .then(() => admin.from("obligation_autopay_runs").select("household_id").gte("created_at", iso).limit(limit))
      .catch(() => ({ data: [] })),
    Promise.resolve()
      .then(() => admin.from("obligation_autopay_runs").select("household_id").gte("settled_at", iso).limit(limit))
      .catch(() => ({ data: [] })),
  ]);
  const ids = new Set<string>();
  for (const result of [items, guests, orders, absences, changes, checkIns, schoolWork, chat, autopay, autopaySettled]) for (const row of (result.data ?? []) as { household_id: string }[]) ids.add(row.household_id);
  for (const id of ((keys.data ?? []) as string[])) if (typeof id === "string") ids.add(id);
  // The daily HomeSend summary (2026-11-20): a household that had HomeSend activity today is swept once
  // as its evening begins (`SUMMARY_HOUR`, on its own clock), so the summary goes out with nothing else changing.
  for (const id of await summaryDue(admin, since, limit)) ids.add(id);
  return [...ids].slice(0, limit);
}

/** Households whose clock passed `SUMMARY_HOUR` since `since`, with something HomeSend did in the last day. */
export async function summaryDue(admin: SupabaseClient, since: Date, limit = 200, now: Date = new Date()): Promise<string[]> {
  try {
    const { data } = await admin.from("homesend_changes").select("household_id").gte("created_at", new Date(now.getTime() - 86_400_000).toISOString()).limit(limit * 5);
    const active = [...new Set(((data ?? []) as { household_id: string }[]).map((row) => row.household_id))].slice(0, limit);
    if (active.length === 0) return [];
    const { data: households } = await admin.from("households").select("id, timezone").in("id", active).limit(limit);
    return ((households ?? []) as { id: string; timezone: string | null }[])
      .filter((row) => {
        const zone = row.timezone || "UTC";
        const before = localMoment(since, zone);
        const after = localMoment(now, zone);
        return after.hour >= SUMMARY_HOUR && (before.dateKey !== after.dateKey || before.hour < SUMMARY_HOUR);
      })
      .map((row) => row.id);
  } catch {
    return [];
  }
}

/** What a forecast could change: an outing in the next day and a half, or washing that has to dry outside by then. */
async function weatherCandidates(admin: SupabaseClient, householdId: string, events: readonly EventRow[], now: Date): Promise<{ outings: boolean; laundry: LaundryNeed[] }> {
  const soon = now.getTime() + 36 * 3_600_000;
  const outings = events.some((event) => event.kind === "outing" && event.status !== "cancelled" && new Date(event.starts_at).getTime() >= now.getTime() && new Date(event.starts_at).getTime() <= soon);
  const { data } = await admin
    .from("laundry_needs")
    .select("id, label, for_member_id, needed_by, state, state_as_of, drying_hours, requires_outdoor_drying")
    .eq("household_id", householdId)
    .eq("requires_outdoor_drying", true)
    .neq("state", "ready")
    .gte("needed_by", now.toISOString())
    .lte("needed_by", new Date(soon).toISOString())
    .limit(50);
  const laundry = ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    label: row.label as string,
    forMemberId: (row.for_member_id as string | null) ?? null,
    neededBy: new Date(row.needed_by as string),
    state: row.state as LaundryState,
    stateAsOf: row.state_as_of ? new Date(row.state_as_of as string) : null,
    dryingHours: Number(row.drying_hours),
    requiresOutdoorDrying: true,
  }));
  return { outings, laundry };
}

function checkInNotices(rows: readonly (CheckInRow & { child_goals: { title: string } | { title: string }[] | null })[], directory: Parameters<typeof goalCheckInNotices>[2], names: ReadonlyMap<string, string>, now: Date) {
  const titles = new Map<string, string>();
  for (const row of rows) {
    const goal = Array.isArray(row.child_goals) ? row.child_goals[0] : row.child_goals;
    if (goal?.title) titles.set(row.goal_id, goal.title);
  }
  return goalCheckInNotices(rows, titles, directory, names, now);
}
