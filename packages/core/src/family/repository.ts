import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "../api/errors";
import type { HomeAssessment } from "../home/assessment";
import type { ExistingImport, ImportedEvent, ReconciliationPlan } from "./calendar-connector";
import {
  assessEvent,
  assessGift,
  commonAvailability,
  type BusyWindow,
  type EventKind,
  type FamilyEvent,
  type GiftPlan,
  type Window,
} from "./schedule";
import { invalidatesContext } from "../context/invalidation";
import { examPaperEvents, listExams } from "../school/exams";
import type { EventCategory, EventVisibility } from "../calendar/projection";
import { localMoment } from "../calendar/dates";
import { expandSeries, parseRecurrence, type OccurrenceException, type RecurrenceRule } from "../calendar/recurrence";

/**
 * Reading the family calendar (module 12).
 *
 * `availability` is the function the rest of the product has been waiting for:
 * school, meals and maintenance all estimate free time today and were written
 * to overstate it rather than invent it. It reads through wh.busy_windows,
 * which returns times and nothing about what anybody is doing — a planner that
 * could see why somebody is busy would have read a private appointment.
 */

type Row = Record<string, unknown>;

export async function listEvents(
  supabase: SupabaseClient,
  householdId: string,
  options: {
    from?: Date;
    to?: Date;
    /** At most this many rows, soonest first (a hot-path bound). */ limit?: number;
    /**
     * Also each child's exam papers in the window, as events (2026-11-21,
     * `school/exams.ts` `examPaperEvents`), on the household's clock. Only
     * screens that list events for people ask; HomeSend's matching never does.
     * The same screens get a repeating event on each of its dates in the
     * window (the next one only, when the window has no end), and each
     * birthday and special day every year: the rows hold one date only.
     */
    exams?: { timeZone: string };
  } = {},
): Promise<FamilyEvent[]> {
  if (options.exams) {
    const { exams, ...rest } = options;
    const [events, papers] = await Promise.all([
      listEvents(supabase, householdId, rest).then(async (rows) => {
        const repeating = await repeatingEvents(supabase, householdId, { ...rest, timeZone: exams.timeZone });
        const expanded = new Set(repeating.ids);
        return [...rows.filter((row) => !expanded.has(row.id)), ...repeating.events];
      }),
      listExams(supabase, householdId)
        .then((rows) => examPaperEvents(rows, exams.timeZone, { from: options.from, to: options.to }))
        .catch(() => [] as FamilyEvent[]),
    ]);
    const merged = [...events, ...papers].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    return options.limit ? merged.slice(0, options.limit) : merged;
  }
  let query = supabase
    .from("family_events")
    .select(EVENT_COLUMNS)
    .eq("household_id", householdId)
    .is("soft_deleted_at", null)
    .order("starts_at", { ascending: true });

  if (options.from) query = query.gte("ends_at", options.from.toISOString());
  if (options.to) query = query.lte("starts_at", options.to.toISOString());
  if (options.limit) query = query.limit(options.limit);

  const { data, error } = await query;
  if (error) throw new Error(`listEvents failed: ${error.code ?? "unknown"}`);

  return ((data ?? []) as unknown as Row[]).map(toFamilyEvent);
}

const EVENT_COLUMNS =
  "id, title, kind, starts_at, ends_at, protected, owner_member_id, status, action_state, action_due_at, all_day, location, visibility, source_subscription_id, recurrence, event_participants(member_id, response, required)";

/** With no end to the window, how far ahead the next date of a yearly event can be. */
const NEXT_WITHIN_DAYS = 400;

/**
 * The events that come round again, on their dates in the window: a repeating
 * event by its own rule, less the dates called off and with the ones moved;
 * and the database's birthday and special-day rows, which hold a single year,
 * every year. `ids` are the rows it stands in for. A read that fails leaves
 * the plain list as it was.
 */
async function repeatingEvents(
  supabase: SupabaseClient,
  householdId: string,
  options: { from?: Date; to?: Date; timeZone: string },
): Promise<{ ids: string[]; events: FamilyEvent[] }> {
  const { data, error } = await supabase
    .from("family_events")
    .select(`${EVENT_COLUMNS}, timezone, external_id`)
    .eq("household_id", householdId)
    .is("soft_deleted_at", null)
    .or("recurrence.not.is.null,external_id.like.member_birthday:*,external_id.like.member_special_occasion:*")
    .limit(500);
  const rows = error ? [] : ((data ?? []) as unknown as Row[]);
  if (rows.length === 0) return { ids: [], events: [] };

  const { data: changed, error: changedError } = await supabase
    .from("event_exceptions")
    .select("event_id, occurrence_date, cancelled, title, starts_at, ends_at, location")
    .eq("household_id", householdId)
    .in("event_id", rows.map((row) => row.id as string))
    .limit(1000);
  if (changedError) return { ids: [], events: [] };
  const exceptions = new Map<string, OccurrenceException[]>();
  for (const row of (changed ?? []) as Row[]) {
    exceptions.set(row.event_id as string, [
      ...(exceptions.get(row.event_id as string) ?? []),
      {
        occurrenceDate: row.occurrence_date as string,
        cancelled: row.cancelled === true,
        title: (row.title as string | null) ?? null,
        location: (row.location as string | null) ?? null,
        startsAt: row.starts_at ? new Date(row.starts_at as string) : null,
        endsAt: row.ends_at ? new Date(row.ends_at as string) : null,
      },
    ]);
  }

  const from = options.from ?? new Date();
  const until = options.to ?? new Date(from.getTime() + NEXT_WITHIN_DAYS * 86_400_000);
  const events: FamilyEvent[] = [];
  const ids: string[] = [];
  for (const row of rows) {
    const event = toFamilyEvent(row);
    const rule: RecurrenceRule | null = parseRecurrence(row.recurrence) ?? (row.external_id ? { freq: "yearly" } : null);
    if (!rule) continue;
    ids.push(event.id);
    const timeZone = (row.timezone as string | null) ?? options.timeZone;
    const occurrences = expandSeries(
      { start: event.startsAt, end: event.endsAt, allDay: event.allDay === true, timeZone, rule },
      { from: localMoment(from, timeZone).dateKey, to: localMoment(until, timeZone).dateKey },
      exceptions.get(event.id) ?? [],
    ).filter((occurrence) => occurrence.end >= from && occurrence.start <= until);
    for (const occurrence of options.to ? occurrences : occurrences.slice(0, 1)) {
      events.push({
        ...event,
        title: occurrence.exception?.title ?? event.title,
        location: occurrence.exception?.location ?? event.location,
        startsAt: occurrence.start,
        endsAt: occurrence.end,
      });
    }
  }
  return { ids, events };
}

function toFamilyEvent(row: Row): FamilyEvent {
  return {
    id: row.id as string,
    title: row.title as string,
    kind: row.kind as EventKind,
    startsAt: new Date(row.starts_at as string),
    endsAt: new Date(row.ends_at as string),
    protected: row.protected as boolean,
    ownerMemberId: (row.owner_member_id as string | null) ?? null,
    status: row.status as FamilyEvent["status"],
    actionState: (row.action_state as FamilyEvent["actionState"]) ?? null,
    actionDueAt: row.action_due_at ? new Date(row.action_due_at as string) : null,
    participants: ((row.event_participants as Row[] | null) ?? []).map((participant) => ({
      memberId: participant.member_id as string,
      response: participant.response as "unknown" | "yes" | "no" | "maybe",
      required: participant.required as boolean,
    })),
    allDay: row.all_day === true,
    location: (row.location as string | null) ?? null,
    // Unread is never "everyone": the narrowest, so a copy read without RLS fails closed.
    visibility: (row.visibility as FamilyEvent["visibility"]) ?? "private",
    sourceSubscriptionId: (row.source_subscription_id as string | null) ?? null,
    ...(row.recurrence ? { repeats: true } : {}),
  };
}

/**
 * When the named people are all free.
 *
 * The one function other modules should call instead of assuming availability.
 * It never returns a title or a location, because the free/busy source does not
 * expose them.
 */
export async function availability(
  supabase: SupabaseClient,
  householdId: string,
  members: readonly string[],
  search: Window,
  options: { minimumMinutes?: number } = {},
): Promise<Window[]> {
  const { data, error } = await supabase.rpc("busy_windows", {
    p_household_id: householdId,
    p_from: search.start.toISOString(),
    p_to: search.end.toISOString(),
  });

  if (error) throw new Error(`availability failed: ${error.code ?? "unknown"}`);

  const busy: BusyWindow[] = ((data as Row[] | null) ?? []).map((row) => ({
    memberId: row.member_id as string,
    start: new Date(row.busy_from as string),
    end: new Date(row.busy_to as string),
    protected: row.protected as boolean,
  }));

  return commonAvailability(members, busy, search, options);
}

export type CreateEventInput = {
  householdId: string;
  title: string;
  kind?: EventKind;
  startsAt: string;
  endsAt: string;
  location?: string | null;
  /** A place picked from Google Maps, re-read on the server; left out for a typed place. */
  locationPlaceId?: string | null;
  locationAddress?: string | null;
  protected?: boolean;
  ownerMemberId?: string | null;
  participantMemberIds?: readonly string[];
  /** Calendar fields (story 12-009); left out, the column keeps its default. */
  allDay?: boolean;
  timeZone?: string | null;
  category?: EventCategory | null;
  visibility?: EventVisibility;
  recurrence?: RecurrenceRule | null;
  notes?: string | null;
};

async function createEventImpl(
  supabase: SupabaseClient,
  input: CreateEventInput,
): Promise<{ id: string }> {
  const { data, error } = await supabase
    .from("family_events")
    .insert({
      household_id: input.householdId,
      title: input.title,
      kind: input.kind ?? "family_time",
      starts_at: input.startsAt,
      ends_at: input.endsAt,
      location: input.location ?? null,
      location_place_id: input.location ? (input.locationPlaceId ?? null) : null,
      location_address: input.location ? (input.locationAddress?.trim().slice(0, 300) || null) : null,
      protected: input.protected ?? false,
      owner_member_id: input.ownerMemberId ?? null,
      all_day: input.allDay ?? false,
      timezone: input.timeZone ?? null,
      category: input.category ?? null,
      visibility: input.visibility ?? "household",
      recurrence: input.recurrence ?? null,
      notes: input.notes?.trim().slice(0, 1000) || null,
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("You cannot add events to this household.");
    if (error.code === "23514") {
      // The one check a caller is likely to hit: protected time must be owned.
      throw ApiError.badRequest("Protected family time needs somebody to own it.");
    }
    throw new Error(`createEvent failed: ${error.code ?? "unknown"}`);
  }

  const id = (data as Row).id as string;

  if (input.participantMemberIds?.length) {
    const { error: participantError } = await supabase.from("event_participants").insert(
      input.participantMemberIds.map((memberId) => ({
        household_id: input.householdId,
        event_id: id,
        member_id: memberId,
      })),
    );
    if (participantError && participantError.code !== "23505") {
      throw new Error(`createEvent failed: ${participantError.code ?? "unknown"}`);
    }
  }

  return { id };
}

/**
 * Records that whatever an event was waiting on — a reply, a gift, some
 * preparation, travel — has been dealt with. The household does the replying
 * or the buying; WonderHome only stops asking.
 */
async function settleEventActionImpl(
  supabase: SupabaseClient,
  input: { householdId: string; eventId: string },
): Promise<void> {
  const { data, error } = await supabase
    .from("family_events")
    .update({ action_state: "ready" })
    .eq("id", input.eventId)
    .eq("household_id", input.householdId)
    .select("id");

  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("Only the event's owner or a household administrator can settle this.");
    throw new Error(`settleEventAction failed: ${error.code ?? "unknown"}`);
  }
  // RLS filters rather than refuses an update it will not allow: no row back
  // means the caller may not change this event, or it is gone.
  if (!data || data.length === 0) throw ApiError.forbidden("Only the event's owner or a household administrator can settle this.");
}

export const GIFT_STEPS = ["chosen", "ordered", "given"] as const;
export type GiftStep = (typeof GIFT_STEPS)[number];

/** Moves a gift along: needed → chosen → ordered → given. Wrapped is skipped on purpose — nobody wants to be asked about wrapping paper. */
async function advanceGiftImpl(
  supabase: SupabaseClient,
  input: { householdId: string; giftId: string; step: GiftStep },
): Promise<void> {
  const { data, error } = await supabase
    .from("gift_plans")
    .update({ status: input.step })
    .eq("id", input.giftId)
    .eq("household_id", input.householdId)
    .select("id");

  if (error) throw new Error(`advanceGift failed: ${error.code ?? "unknown"}`);
  if (!data || data.length === 0) throw ApiError.notFound("That gift is no longer on the list.");
}

/**
 * Closes a schedule conflict. "Resolved" means the household sorted it out
 * (moved something, dropped something); "declined" means they looked and
 * decided it is not a problem. Neither moves a commitment on its own — the
 * proposal was always a suggestion somebody accepts, never an automatic edit.
 */
async function resolveConflictImpl(
  supabase: SupabaseClient,
  input: { householdId: string; conflictId: string; memberId: string; outcome: "resolved" | "declined" },
): Promise<void> {
  const { data, error } = await supabase
    .from("schedule_conflicts")
    .update({ status: input.outcome, resolved_by_member_id: input.memberId, resolved_at: new Date().toISOString() })
    .eq("id", input.conflictId)
    .eq("household_id", input.householdId)
    .eq("status", "open")
    .select("id");

  if (error) throw new Error(`resolveConflict failed: ${error.code ?? "unknown"}`);
  if (!data || data.length === 0) throw ApiError.notFound("That clash has already been dealt with.");
}

export type FamilyAgenda = {
  events: HomeAssessment[];
  gifts: HomeAssessment[];
  conflicts: HomeAssessment[];
  checked: number;
  /** Every upcoming event it assessed, so a screen that lists them needs no second read. */
  rows: FamilyEvent[];
};

export async function familyAgenda(
  supabase: SupabaseClient,
  householdId: string,
  /**
   * `events`: rows a screen already read with `listEvents` from `now` or
   * earlier (no upper bound), so the same table is not read twice in one
   * request; the agenda keeps exactly the ones its own read would return.
   */
  options: { now?: Date; events?: FamilyEvent[]; /** Also the children's exam papers, as events (`listEvents` `exams`). */ timeZone?: string } = {},
): Promise<FamilyAgenda> {
  const now = options.now ?? new Date();

  const [events, giftRows, conflictRows] = await Promise.all([
    options.events
      ? options.events.filter((event) => event.endsAt.getTime() >= now.getTime())
      : listEvents(supabase, householdId, { from: now, ...(options.timeZone ? { exams: { timeZone: options.timeZone } } : {}) }),
    supabase
      .from("gift_plans")
      .select("id, recipient, needed_by, status, responsible_member_id")
      .eq("household_id", householdId),
    supabase
      .from("schedule_conflicts")
      .select("id, left_label, right_label, overlap_starts_at, proposed_action, proposed_detail")
      .eq("household_id", householdId)
      .eq("status", "open")
      // A clash that has passed needs nobody.
      .gte("overlap_ends_at", now.toISOString())
      .order("overlap_starts_at", { ascending: true })
      .limit(50),
  ]);

  const gifts: GiftPlan[] = ((giftRows.data as Row[] | null) ?? []).map((row) => ({
    id: row.id as string,
    recipient: row.recipient as string,
    neededBy: row.needed_by as string,
    status: row.status as GiftPlan["status"],
    responsibleMemberId: (row.responsible_member_id as string | null) ?? null,
  }));

  const conflicts: HomeAssessment[] = ((conflictRows.data as Row[] | null) ?? []).map((row) => ({
    subjectKey: `conflict.${row.id as string}`,
    // Both sides are named, because a conflict that says only "something
    // clashes" cannot be resolved by anybody.
    title: `${row.left_label as string} clashes with ${row.right_label as string}`,
    status: "blocked" as const,
    riskLevel: "medium" as const,
    notable: true,
    reason: (row.proposed_detail as string | null) ?? "These cannot both happen.",
    action: { action: row.proposed_action as string, target: row.id as string },
    dueOn: (row.overlap_starts_at as string).slice(0, 10),
  }));

  return {
    events: events.map((event) => assessEvent(event, now)).filter((assessment) => assessment.notable),
    gifts: gifts.map((gift) => assessGift(gift, now)).filter((assessment) => assessment.notable),
    conflicts,
    checked: events.length + gifts.length,
    rows: events,
  };
}

/**
 * Events this connection has imported before, as reconciliation needs them
 * (17-002). Identity only — the sync decides what to do from the provider's
 * ids and content hashes, never by comparing titles.
 */
export async function listImportedEvents(
  supabase: SupabaseClient,
  integrationId: string,
): Promise<ExistingImport[]> {
  const { data, error } = await supabase
    .from("family_events")
    .select("id, external_id, status")
    .eq("integration_id", integrationId);

  if (error) throw new Error(`listImportedEvents failed: ${error.code ?? "unknown"}`);

  return ((data as Row[] | null) ?? []).map((row) => ({
    id: row.id as string,
    externalId: row.external_id as string,
    status: row.status as ExistingImport["status"],
  }));
}

/**
 * Writes a reconciliation plan (17-002).
 *
 * Inserts and updates carry the provider identity so a retry lands on the same
 * rows; a vanished event is cancelled, never deleted. Participants are added,
 * never removed — an answer somebody already gave is theirs to keep. Nothing
 * here can set `protected`: the column is not written, so it keeps whatever a
 * person set.
 */
async function applyCalendarPlanImpl(
  supabase: SupabaseClient,
  input: { householdId: string; integrationId: string; plan: ReconciliationPlan },
): Promise<void> {
  const { householdId, integrationId, plan } = input;
  const fail = (step: string, error: { code?: string }) => {
    if (error.code === "42501") return ApiError.forbidden("You cannot change this household's calendar.");
    return new Error(`applyCalendarPlan ${step} failed: ${error.code ?? "unknown"}`);
  };
  const participants: { household_id: string; event_id: string; member_id: string }[] = [];

  if (plan.insert.length > 0) {
    const { data, error } = await supabase
      .from("family_events")
      .insert(plan.insert.map((event) => ({ household_id: householdId, integration_id: integrationId, ...eventColumns(event) })))
      .select("id, external_id");
    if (error) throw fail("insert", error);

    const idByExternal = new Map(((data as Row[] | null) ?? []).map((row) => [row.external_id as string, row.id as string]));
    for (const event of plan.insert) {
      const id = idByExternal.get(event.externalId);
      if (!id) continue;
      for (const memberId of event.participantMemberIds) {
        participants.push({ household_id: householdId, event_id: id, member_id: memberId });
      }
    }
  }

  for (const { id, event } of plan.update) {
    const { error } = await supabase.from("family_events").update(eventColumns(event)).eq("id", id);
    if (error) throw fail("update", error);
    for (const memberId of event.participantMemberIds) {
      participants.push({ household_id: householdId, event_id: id, member_id: memberId });
    }
  }

  if (plan.cancel.length > 0) {
    const { error } = await supabase.from("family_events").update({ status: "cancelled" }).in("id", plan.cancel);
    if (error) throw fail("cancel", error);
  }

  if (participants.length > 0) {
    const { error } = await supabase
      .from("event_participants")
      .upsert(participants, { onConflict: "event_id,member_id", ignoreDuplicates: true });
    if (error) throw fail("participants", error);
  }
}

function eventColumns(event: ImportedEvent) {
  return {
    external_id: event.externalId,
    title: event.title,
    kind: event.kind,
    starts_at: event.startsAt.toISOString(),
    ends_at: event.endsAt.toISOString(),
    location: event.location,
    status: event.status,
    owner_member_id: event.ownerMemberId,
  };
}

// Every write forgets the household's cached context once it succeeds, so
// the next HomeTalk answer sees the change (Wave 1 §14).
/**
 * Calendar-subscription import (story 26-022). Imported events live in
 * family_events keyed by (source_subscription_id, external_id), written only by
 * the sync's service-role client (members cannot write them — a restrictive
 * policy makes them read-only). These writers keep every family_events write in
 * this one repository, as HomeEvents' single door requires; the sync orchestrates
 * the fetch, parse and diff and calls them.
 */
export type SubscriptionEventInput = {
  externalId: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  timeZone: string | null;
  location: string | null;
  notes: string | null;
};

export type ExistingSubscriptionEvent = SubscriptionEventInput & { id: string };

export type SubscriptionImportPlan = {
  insert: SubscriptionEventInput[];
  update: { id: string; event: SubscriptionEventInput }[];
  deleteIds: string[];
};

/** The events a feed has already imported, with the columns the sync diffs on. */
export async function listSubscriptionEvents(supabase: SupabaseClient, subscriptionId: string): Promise<ExistingSubscriptionEvent[]> {
  const { data, error } = await supabase
    .from("family_events")
    .select("id, external_id, title, starts_at, ends_at, all_day, timezone, location, notes")
    .eq("source_subscription_id", subscriptionId);
  if (error) throw new Error(`listSubscriptionEvents failed: ${error.code ?? "unknown"}`);
  return ((data as Row[] | null) ?? []).map((row) => ({
    id: row.id as string,
    externalId: (row.external_id as string | null) ?? "",
    title: (row.title as string | null) ?? "",
    startsAt: new Date(row.starts_at as string),
    endsAt: new Date(row.ends_at as string),
    allDay: Boolean(row.all_day),
    timeZone: (row.timezone as string | null) ?? null,
    location: (row.location as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
  }));
}

function subscriptionEventColumns(event: SubscriptionEventInput, context: { householdId: string; subscriptionId: string; visibility: "household" | "private"; ownerMemberId: string | null }) {
  return {
    household_id: context.householdId,
    source_subscription_id: context.subscriptionId,
    external_id: event.externalId,
    title: event.title,
    kind: "family_time" as const,
    starts_at: event.startsAt.toISOString(),
    ends_at: event.endsAt.toISOString(),
    all_day: event.allDay,
    timezone: event.timeZone,
    location: event.location,
    notes: event.notes,
    status: "confirmed" as const,
    protected: false,
    category: null,
    visibility: context.visibility,
    // A personal feed's events belong to the member who added it; a household feed's have no single owner.
    owner_member_id: context.visibility === "private" ? context.ownerMemberId : null,
  };
}

/**
 * Applies a subscription's import diff (story 26-022): insert new occurrences,
 * update changed ones in place, delete occurrences the feed dropped. Run with
 * the service-role client, which bypasses the read-only policy on imported
 * events. A removed feed's events go via the FK cascade, not here.
 */
async function applySubscriptionImportPlanImpl(
  supabase: SupabaseClient,
  input: { householdId: string; subscriptionId: string; visibility: "household" | "private"; ownerMemberId: string | null; plan: SubscriptionImportPlan },
): Promise<{ inserted: number; updated: number; deleted: number }> {
  const { householdId, subscriptionId, visibility, ownerMemberId, plan } = input;
  const context = { householdId, subscriptionId, visibility, ownerMemberId };
  const fail = (step: string, error: { code?: string }) => new Error(`applySubscriptionImportPlan ${step} failed: ${error.code ?? "unknown"}`);

  if (plan.insert.length > 0) {
    const { error } = await supabase.from("family_events").insert(plan.insert.map((event) => subscriptionEventColumns(event, context)));
    if (error) throw fail("insert", error);
  }
  for (const { id, event } of plan.update) {
    const { error } = await supabase.from("family_events").update(subscriptionEventColumns(event, context)).eq("id", id);
    if (error) throw fail("update", error);
  }
  if (plan.deleteIds.length > 0) {
    const { error } = await supabase.from("family_events").delete().in("id", plan.deleteIds);
    if (error) throw fail("delete", error);
  }
  return { inserted: plan.insert.length, updated: plan.update.length, deleted: plan.deleteIds.length };
}

/** Re-scopes a feed's imported events when its visibility changes (service role; story 26-022). */
export async function setSubscriptionEventsVisibility(
  supabase: SupabaseClient,
  subscriptionId: string,
  visibility: "household" | "private",
  ownerMemberId: string | null,
): Promise<void> {
  const { error } = await supabase
    .from("family_events")
    .update({ visibility, owner_member_id: visibility === "private" ? ownerMemberId : null })
    .eq("source_subscription_id", subscriptionId);
  if (error) throw new Error(`setSubscriptionEventsVisibility failed: ${error.code ?? "unknown"}`);
}

export const createEvent = invalidatesContext(createEventImpl, (_supabase, input) => input.householdId);
export const settleEventAction = invalidatesContext(settleEventActionImpl, (_supabase, input) => input.householdId);
export const applyCalendarPlan = invalidatesContext(applyCalendarPlanImpl, (_supabase, input) => input.householdId);
export const applySubscriptionImportPlan = invalidatesContext(applySubscriptionImportPlanImpl, (_supabase, input) => input.householdId);
export const advanceGift = invalidatesContext(advanceGiftImpl, (_supabase, input) => input.householdId);
export const resolveConflict = invalidatesContext(resolveConflictImpl, (_supabase, input) => input.householdId);
