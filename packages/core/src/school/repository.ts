import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "../api/errors";
import type { HomeAssessment } from "../home/assessment";
import { ageBandFor, parseDateOfBirth } from "../identity/age";
import { assessCommunication, type SchoolCommunication } from "./communications";
import type { ExistingSchoolItemImport, SchoolItemsSyncPlan } from "./school-sync";
import type { TranslatedSchoolItem } from "./connector";
import { assessDeadline, childView, SCHOOL_ITEM_STATUSES, type SchoolItem, type SchoolItemKind, type SchoolItemStatus } from "./items";
import { invalidatesContext } from "../context/invalidation";

/**
 * Reading and writing school work (module 08).
 *
 * Every read goes through the caller's own client, so guardianship is enforced
 * by RLS as well as by the route. That redundancy is the point: the acceptance
 * criterion asks for guardian authorization "at both API and database layers",
 * and a single check is a single mistake away from a child's homework being
 * visible to the whole house.
 */

type Row = Record<string, unknown>;

const FINISHED: ReadonlySet<SchoolItemStatus> = new Set(["done", "submitted", "cancelled"]);

export async function listSchoolItems(
  supabase: SupabaseClient,
  householdId: string,
  options: { childMemberId?: string; id?: string; dueFrom?: Date; dueTo?: Date; finishedSince?: Date } = {},
): Promise<SchoolItem[]> {
  const read = async (statuses?: readonly SchoolItemStatus[], touchedSince?: Date): Promise<Row[]> => {
    let query = supabase
      .from("school_items")
      .select(
        "id, child_member_id, kind, title, subject, detail, due_at, due_time_known, ends_at, estimated_minutes, estimate_source, status, completed_at, provider, external_id, updated_at",
      )
      .eq("household_id", householdId)
      .order("due_at", { ascending: true, nullsFirst: false });

    if (options.childMemberId) query = query.eq("child_member_id", options.childMemberId);
    // One row by id: a write path reading back the item it changes, not the whole history.
    if (options.id) query = query.eq("id", options.id);
    // A near-term window for a caller that shows only those days; without one, every item.
    if (options.dueFrom) query = query.gte("due_at", options.dueFrom.toISOString());
    if (options.dueTo) query = query.lte("due_at", options.dueTo.toISOString());
    if (statuses) query = query.in("status", [...statuses]);
    if (touchedSince) query = query.gte("updated_at", touchedSince.toISOString());

    const { data, error } = await query;
    if (error) throw new Error(`listSchoolItems failed: ${error.code ?? "unknown"}`);
    return data ?? [];
  };

  if (!options.finishedSince) return (await read()).map(toItem);

  // Everything still open, whenever it is due, and finished work only from this day on: finished
  // work only ever grows, and past the API's row cap it would push out what is due next.
  const [open, finished] = await Promise.all([
    read(SCHOOL_ITEM_STATUSES.filter((status) => !FINISHED.has(status))),
    read([...FINISHED], options.finishedSince),
  ]);
  return [...open, ...finished].map(toItem).sort((a, b) => (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity) || 0);
}

function toItem(row: Row): SchoolItem {
  return {
    id: row.id as string,
    childMemberId: row.child_member_id as string,
    kind: row.kind as SchoolItemKind,
    title: row.title as string,
    subject: (row.subject as string | null) ?? null,
    detail: (row.detail as string | null) ?? null,
    dueAt: row.due_at ? new Date(row.due_at as string) : null,
    dueTimeKnown: Boolean(row.due_time_known),
    endsAt: row.ends_at ? new Date(row.ends_at as string) : null,
    estimatedMinutes: (row.estimated_minutes as number | null) ?? null,
    estimateSource: (row.estimate_source as SchoolItem["estimateSource"]) ?? null,
    status: row.status as SchoolItemStatus,
    completedAt: row.completed_at ? new Date(row.completed_at as string) : null,
    provider: (row.provider as string | null) ?? null,
    externalId: (row.external_id as string | null) ?? null,
    updatedAt: row.updated_at ? new Date(row.updated_at as string) : null,
  };
}

export type CreateSchoolItemInput = {
  householdId: string;
  childMemberId: string;
  kind: SchoolItemKind;
  title: string;
  subject?: string | null;
  detail?: string | null;
  dueAt?: string | null;
  /** True only when a time of day was actually given (see `school/times.ts`). */
  dueTimeKnown?: boolean;
  endsAt?: string | null;
  estimatedMinutes?: number | null;
};

async function createSchoolItemImpl(
  supabase: SupabaseClient,
  input: CreateSchoolItemInput,
): Promise<{ id: string }> {
  const { data, error } = await supabase
    .from("school_items")
    .insert({
      household_id: input.householdId,
      child_member_id: input.childMemberId,
      kind: input.kind,
      title: input.title,
      subject: input.subject ?? null,
      detail: input.detail ?? null,
      due_at: input.dueAt ?? null,
      due_time_known: Boolean(input.dueAt && input.dueTimeKnown),
      ends_at: input.dueAt && input.dueTimeKnown ? (input.endsAt ?? null) : null,
      estimated_minutes: input.estimatedMinutes ?? null,
      // A household typing in an estimate is a person confirming it, which is a
      // stronger source than anything WonderHome infers.
      estimate_source: input.estimatedMinutes == null ? null : "member_confirmed",
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "42501") {
      throw ApiError.forbidden("Only this child's guardians can add school work for them.");
    }
    if (error.code === "23503") throw ApiError.badRequest("That child is not part of this household.");
    throw new Error(`createSchoolItem failed: ${error.code ?? "unknown"}`);
  }

  return { id: (data as Row).id as string };
}

/**
 * Records that a piece of work is finished — by a person, never a connector.
 *
 * Whose word it is decides what is kept, the rule a goal's tick follows
 * (08-020): the child's own "Done" is `submitted`, waiting for a guardian or an
 * Admin, and earns nothing yet; a grown-up's is `done` at once. A grown-up
 * marking work the child already sent is their yes, and keeps the day the child
 * did it. The database refuses a child writing `done` themselves.
 */
async function completeSchoolItemImpl(
  supabase: SupabaseClient,
  input: { householdId: string; itemId: string; byMemberId: string },
): Promise<"done" | "waiting"> {
  const { data, error } = await supabase
    .from("school_items")
    .select("child_member_id, status")
    .eq("id", input.itemId)
    .eq("household_id", input.householdId)
    .maybeSingle();
  if (error) throw new Error(`completeSchoolItem failed: ${error.code ?? "unknown"}`);
  if (!data) throw ApiError.notFound("That is not part of this household.");

  const row = data as { child_member_id: string; status: SchoolItemStatus };
  if (row.status === "done") return "done";
  const own = row.child_member_id === input.byMemberId;
  if (row.status === "submitted") {
    if (own) return "waiting";
    await answerSchoolWorkImpl(supabase, { householdId: input.householdId, itemId: input.itemId, approve: true });
    return "done";
  }

  const { error: failed } = await supabase
    .from("school_items")
    .update({ status: own ? "submitted" : "done", completed_at: new Date().toISOString(), completion_source: "member_confirmed" })
    .eq("id", input.itemId)
    .eq("household_id", input.householdId)
    // Never over an answer that landed in between.
    .eq("status", row.status);
  if (failed) {
    if (failed.code === "42501") throw ApiError.forbidden("This is not yours to mark done.");
    throw new Error(`completeSchoolItem failed: ${failed.code ?? "unknown"}`);
  }
  return own ? "waiting" : "done";
}

/**
 * A grown-up's answer to school work a child says is finished: yes makes it
 * done, on the day the child did it; "not yet" makes it live again. Only work
 * still waiting is touched, so a second answer changes nothing.
 */
async function answerSchoolWorkImpl(supabase: SupabaseClient, input: { householdId: string; itemId: string; approve: boolean }): Promise<void> {
  const { error } = await supabase
    .from("school_items")
    .update(input.approve ? { status: "done" } : { status: "pending", completed_at: null, completion_source: null })
    .eq("id", input.itemId)
    .eq("household_id", input.householdId)
    .eq("status", "submitted");
  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("Only this child's guardians or an Admin can say it is done.");
    throw new Error(`answerSchoolWork failed: ${error.code ?? "unknown"}`);
  }
}

/**
 * Takes back a "done" a person marked by mistake (rule 12): the work is live
 * again, with no completion on record. Never touches what a portal reported.
 * The child takes back only what is still waiting; once a grown-up said yes it
 * is theirs to change.
 */
async function reopenSchoolItemImpl(supabase: SupabaseClient, input: { householdId: string; itemId: string; byMemberId: string }): Promise<void> {
  const reopened = () =>
    supabase
      .from("school_items")
      .update({ status: "pending", completed_at: null, completion_source: null })
      .eq("id", input.itemId)
      .eq("household_id", input.householdId)
      .eq("completion_source", "member_confirmed");
  // Still waiting: anyone who may write it. Otherwise only someone other than the child it belongs to.
  const waiting = await reopened().eq("status", "submitted").select("id");
  const { data, error } = waiting.error || waiting.data?.length ? waiting : await reopened().neq("child_member_id", input.byMemberId).select("id");
  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("This is not yours to change.");
    throw new Error(`reopenSchoolItem failed: ${error.code ?? "unknown"}`);
  }
  if (!data || data.length === 0) throw ApiError.notFound("That can't be taken back here.");
}

export type UpdateSchoolItemInput = {
  childMemberId?: string;
  kind?: SchoolItemKind;
  title?: string;
  subject?: string | null;
  detail?: string | null;
  dueAt?: string | null;
  /** Sent together with `dueAt`: whether it carries a real time of day, and when it ends. */
  dueTimeKnown?: boolean;
  endsAt?: string | null;
  estimatedMinutes?: number | null;
};

/**
 * The other half of adding a piece of school work (CLAUDE.md rule 12): a
 * household correcting what it already entered, the same way
 * `updateMemberProfile` lets it correct a person's details.
 */
async function updateSchoolItemImpl(
  supabase: SupabaseClient,
  householdId: string,
  itemId: string,
  input: UpdateSchoolItemInput,
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (input.childMemberId !== undefined) patch.child_member_id = input.childMemberId;
  if (input.kind !== undefined) patch.kind = input.kind;
  if (input.title !== undefined) patch.title = input.title;
  if (input.subject !== undefined) patch.subject = input.subject;
  if (input.detail !== undefined) patch.detail = input.detail;
  if (input.dueAt !== undefined) {
    patch.due_at = input.dueAt;
    // A new "when" replaces the whole of the old one: a day with no time is
    // all-day again, and an end never outlives the start it belonged to.
    patch.due_time_known = Boolean(input.dueAt && input.dueTimeKnown);
    patch.ends_at = input.dueAt && input.dueTimeKnown ? (input.endsAt ?? null) : null;
  }
  if (input.estimatedMinutes !== undefined) {
    patch.estimated_minutes = input.estimatedMinutes;
    // A household correcting the estimate is a person confirming it, same as at creation.
    patch.estimate_source = input.estimatedMinutes == null ? null : "member_confirmed";
  }

  if (Object.keys(patch).length === 0) return;

  const { data, error } = await supabase
    .from("school_items")
    .update(patch)
    .eq("id", itemId)
    .eq("household_id", householdId)
    .select("id");

  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("Only this child's guardians can change this.");
    throw new Error(`updateSchoolItem failed: ${error.code ?? "unknown"}`);
  }
  if (!data || data.length === 0) throw ApiError.notFound("That is not part of this household.");
}

/**
 * Stands a piece of school work down (rule 12's "remove", for a table that
 * already carries a status rather than a delete: `cancelled` already exists
 * for exactly this — a provider-cancelled item and a household-withdrawn
 * one look the same afterwards, which is correct, since neither is live
 * work anymore).
 */
async function cancelSchoolItemImpl(
  supabase: SupabaseClient,
  householdId: string,
  itemId: string,
): Promise<void> {
  const { data, error } = await supabase
    .from("school_items")
    .update({ status: "cancelled" })
    .eq("id", itemId)
    .eq("household_id", householdId)
    .select("id");

  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("Only this child's guardians can remove this.");
    throw new Error(`cancelSchoolItem failed: ${error.code ?? "unknown"}`);
  }
  if (!data || data.length === 0) throw ApiError.notFound("That is not part of this household.");
}

/**
 * Puts a cancelled school item back the way it was — HomeSend's undo of a
 * cancellation it made (Wave 3 §10). Only ever from `cancelled`, only ever
 * to a status the item could have had before it.
 */
async function restoreSchoolItemImpl(
  supabase: SupabaseClient,
  householdId: string,
  itemId: string,
  status: "pending" | "in_progress" | "submitted" | "done" | "missed",
): Promise<void> {
  const { data, error } = await supabase
    .from("school_items")
    .update({ status })
    .eq("id", itemId)
    .eq("household_id", householdId)
    .eq("status", "cancelled")
    .select("id");

  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("Only this child's guardians can change this.");
    throw new Error(`restoreSchoolItem failed: ${error.code ?? "unknown"}`);
  }
  if (!data || data.length === 0) throw ApiError.notFound("That is no longer cancelled, or not part of this household.");
}

export async function listCommunications(
  supabase: SupabaseClient,
  householdId: string,
): Promise<SchoolCommunication[]> {
  const { data, error } = await supabase
    .from("school_communications")
    .select("id, child_member_id, received_at, subject, summary, requires_action, action_label, action_due_at")
    .eq("household_id", householdId)
    .order("received_at", { ascending: false })
    .limit(100);

  if (error) throw new Error(`listCommunications failed: ${error.code ?? "unknown"}`);

  return (data ?? []).map((row: Row) => ({
    id: row.id as string,
    childMemberId: (row.child_member_id as string | null) ?? null,
    receivedAt: new Date(row.received_at as string),
    subject: (row.subject as string | null) ?? null,
    summary: row.summary as string,
    requiresAction: row.requires_action as boolean,
    actionLabel: (row.action_label as string | null) ?? null,
    actionDueAt: row.action_due_at ? new Date(row.action_due_at as string) : null,
  }));
}

export type SchoolAgenda = {
  deadlines: HomeAssessment[];
  messages: HomeAssessment[];
  checked: number;
  /** The rows it was assessed from, so a screen that lists them too needs no second read. */
  items: SchoolItem[];
  communications: SchoolCommunication[];
};

/**
 * What school currently needs from this household.
 *
 * The free time each child has before a deadline is not modelled yet — module
 * 12 owns the family calendar — so the assessment is given the honest amount:
 * the hours remaining, which is an upper bound. That overstates availability
 * rather than understating it, so nothing is called at risk purely because
 * WonderHome cannot see the diary.
 */
export async function schoolAgenda(
  supabase: SupabaseClient,
  householdId: string,
  /** `items`: the `listSchoolItems` read, when a screen already has it. `finishedSince`: how far back finished work is read, a year unless given. */
  options: { now?: Date; items?: SchoolItem[]; finishedSince?: Date } = {},
): Promise<SchoolAgenda> {
  const now = options.now ?? new Date();

  const [items, communications, children] = await Promise.all([
    options.items ?? listSchoolItems(supabase, householdId, { finishedSince: options.finishedSince ?? new Date(now.getTime() - 365 * 86_400_000) }),
    listCommunications(supabase, householdId),
    supabase
      .from("household_members")
      .select("id, date_of_birth")
      .eq("household_id", householdId)
      .eq("member_type", "child"),
  ]);

  const ageByChild = new Map(
    (children.data ?? []).map((row: Row) => [
      row.id as string,
      ageBandFor(parseDateOfBirth((row.date_of_birth as string | null) ?? null)),
    ]),
  );

  const deadlines = items
    .map((item) =>
      assessDeadline(item, {
        now,
        availableMinutesBeforeDue: item.dueAt
          ? Math.max(0, (item.dueAt.getTime() - now.getTime()) / 60_000)
          : Number.POSITIVE_INFINITY,
        ageBand: ageByChild.get(item.childMemberId) ?? null,
      }),
    )
    .filter((assessment) => assessment.notable);

  const messages = communications
    .map((communication) => assessCommunication(communication, now))
    .filter((assessment) => assessment.notable);

  return { deadlines, messages, checked: items.length + communications.length, items, communications };
}

/**
 * The slice of a household-wide school agenda that belongs to one child.
 *
 * `schoolAgenda` assesses every child's work in a single read, so a view that
 * shows one child at a time (the School overview, picked by name) must not let
 * a sibling's deadline surface on another child's page — a privacy and scoping
 * rule, not just tidiness (personalised views; a child's school work is theirs).
 * Deadlines carry their item id in the subject key (`school.<id>`) and messages
 * the communication id (`school_message.<id>`), so each assessment is mapped
 * back to its source row and kept only when that row is the child's. A school
 * message with no child is a household-wide notice and is kept for every child.
 * `childMemberId` null (a household with no children selected) returns the
 * agenda unchanged.
 */
export function scopeSchoolAgendaToChild(
  agenda: Pick<SchoolAgenda, "deadlines" | "messages" | "items" | "communications">,
  childMemberId: string | null,
): Pick<SchoolAgenda, "deadlines" | "messages" | "items" | "communications" | "checked"> {
  const items = agenda.items.filter((item) => !childMemberId || item.childMemberId === childMemberId);
  const communications = agenda.communications.filter(
    (comm) => !childMemberId || comm.childMemberId === childMemberId || comm.childMemberId === null,
  );
  const itemKeys = new Set(items.map((item) => `school.${item.id}`));
  const messageKeys = new Set(communications.map((comm) => `school_message.${comm.id}`));
  return {
    items,
    communications,
    deadlines: agenda.deadlines.filter((deadline) => itemKeys.has(deadline.subjectKey)),
    messages: agenda.messages.filter((message) => messageKeys.has(message.subjectKey)),
    checked: items.length + communications.length,
  };
}

/** A child's own plan: their work, their words, nothing of anybody else's. */
export async function childSchoolView(
  supabase: SupabaseClient,
  householdId: string,
  childMemberId: string,
  now: Date = new Date(),
) {
  const items = await listSchoolItems(supabase, householdId, { childMemberId });
  return childView(items, now);
}

/**
 * School items this connection has imported before, as reconciliation needs
 * them (17-004). Status travels with identity: a reconciler has to know
 * whether an item is already submitted or done before it can decide whether
 * a provider's cancellation signal is safe to apply.
 */
export async function listImportedSchoolItems(
  supabase: SupabaseClient,
  integrationId: string,
): Promise<ExistingSchoolItemImport[]> {
  const { data, error } = await supabase
    .from("school_items")
    .select("id, external_id, status")
    .eq("integration_id", integrationId);

  if (error) throw new Error(`listImportedSchoolItems failed: ${error.code ?? "unknown"}`);

  return ((data as Row[] | null) ?? []).map((row) => ({
    id: row.id as string,
    externalId: row.external_id as string,
    status: row.status as ExistingSchoolItemImport["status"],
  }));
}

/**
 * Writes a school sync plan (17-004).
 *
 * An insert is source-tagged by the provider column and starts at 'pending',
 * unless the provider itself reported the item cancelled, in which case it is
 * inserted already cancelled — there is no one's completion to protect yet. An
 * update touches only content columns and, when the plan says so, `status`
 * to 'cancelled' — never to 'done' or 'submitted', which only a person or a
 * provider-confirmed completion (never written here) may set.
 */
async function applySchoolItemsSyncPlanImpl(
  supabase: SupabaseClient,
  input: { householdId: string; integrationId: string; plan: SchoolItemsSyncPlan },
): Promise<void> {
  const { householdId, integrationId, plan } = input;
  const fail = (step: string, error: { code?: string }) => {
    if (error.code === "42501") throw ApiError.forbidden("You cannot add school work to this household.");
    return new Error(`applySchoolItemsSyncPlan ${step} failed: ${error.code ?? "unknown"}`);
  };

  if (plan.insert.length > 0) {
    const { error } = await supabase.from("school_items").insert(
      plan.insert.map((item) => ({
        household_id: householdId,
        integration_id: integrationId,
        status: item.providerCancelled ? "cancelled" : "pending",
        ...schoolItemColumns(item),
      })),
    );
    if (error) throw fail("insert", error);
  }

  for (const { id, item, cancel } of plan.update) {
    const { error } = await supabase
      .from("school_items")
      .update({ ...schoolItemColumns(item), ...(cancel ? { status: "cancelled" } : {}) })
      .eq("id", id);
    if (error) throw fail("update", error);
  }
}

function schoolItemColumns(item: TranslatedSchoolItem) {
  return {
    child_member_id: item.childMemberId,
    external_id: item.externalId,
    kind: item.kind,
    title: item.title,
    subject: item.subject,
    due_at: item.dueAt ? item.dueAt.toISOString() : null,
    due_time_known: Boolean(item.dueAt && item.dueTimeKnown),
    ends_at: item.dueAt && item.dueTimeKnown ? (item.endsAt?.toISOString() ?? null) : null,
    estimated_minutes: item.estimatedMinutes,
    estimate_source: item.estimateSource,
    provider: item.provider,
  };
}

// Every write forgets the household's cached context once it succeeds, so
// the next HomeTalk answer sees the change (Wave 1 §14).
export const createSchoolItem = invalidatesContext(createSchoolItemImpl, (_supabase, input) => input.householdId);
export const completeSchoolItem = invalidatesContext(completeSchoolItemImpl, (_supabase, input) => input.householdId);
export const answerSchoolWork = invalidatesContext(answerSchoolWorkImpl, (_supabase, input) => input.householdId);
export const reopenSchoolItem = invalidatesContext(reopenSchoolItemImpl, (_supabase, input) => input.householdId);
export const updateSchoolItem = invalidatesContext(updateSchoolItemImpl, (_supabase, householdId) => householdId);
export const cancelSchoolItem = invalidatesContext(cancelSchoolItemImpl, (_supabase, householdId) => householdId);
export const restoreSchoolItem = invalidatesContext(restoreSchoolItemImpl, (_supabase, householdId) => householdId);
export const applySchoolItemsSyncPlan = invalidatesContext(applySchoolItemsSyncPlanImpl, (_supabase, input) => input.householdId);
