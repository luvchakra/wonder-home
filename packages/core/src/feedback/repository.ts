import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "../api/errors";
import { platformCan, type PlatformAdmin } from "../platform/admin";
import { PAGE_SIZE } from "../platform/directory";
import { FEEDBACK_AREAS, type FeedbackArea, type FeedbackKind, type FeedbackStatus } from "./feedback";

/**
 * Reading and writing feedback about WonderHome (story 16-015).
 *
 * The member's half runs on their own session, and the database decides: their
 * own rows only, edits only while the team has not picked it up, twenty a day.
 * The team's half runs on the service role and asks for `feedback.manage` first.
 */
export type Feedback = {
  id: string;
  kind: FeedbackKind;
  area: FeedbackArea;
  message: string;
  status: FeedbackStatus;
  reply: string | null;
  createdAt: string;
};
export type StaffFeedback = Feedback & { from: string | null; handledAt: string | null };

export type FeedbackWords = { kind: FeedbackKind; area: FeedbackArea; message: string };
export type FeedbackRefusal = "limit" | "unavailable" | "failed";

type Row = Record<string, unknown>;

/** The table is not on this database yet: feedback says so instead of failing the page. */
const isMissing = (code: string | undefined) => code === "PGRST205" || code === "42P01";

function toFeedback(row: Row): Feedback {
  const area = row.area as FeedbackArea;
  return {
    id: row.id as string,
    kind: row.kind as FeedbackKind,
    // A part of the app that has since gone reads as the whole app.
    area: FEEDBACK_AREAS.includes(area) ? area : "app",
    message: row.message as string,
    status: row.status as FeedbackStatus,
    reply: (row.reply as string | null) ?? null,
    createdAt: row.created_at as string,
  };
}

const COLUMNS = "id, kind, area, message, status, reply, created_at";

/** What this person has sent, newest first; null when it could not be read. */
export async function listOwnFeedback(supabase: SupabaseClient, profileId: string): Promise<Feedback[] | null> {
  const { data, error } = await supabase
    .from("app_feedback")
    .select(COLUMNS)
    .eq("profile_id", profileId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) return null;
  return ((data ?? []) as Row[]).map(toFeedback);
}

export async function sendFeedback(
  supabase: SupabaseClient,
  input: FeedbackWords & { householdId: string; profileId: string },
): Promise<{ ok: true } | { ok: false; reason: FeedbackRefusal }> {
  const { error } = await supabase.from("app_feedback").insert({
    household_id: input.householdId,
    profile_id: input.profileId,
    kind: input.kind,
    area: input.area,
    message: input.message,
  });
  if (!error) return { ok: true };
  return { ok: false, reason: error.code === "WH429" ? "limit" : isMissing(error.code) ? "unavailable" : "failed" };
}

/** Rewords one of this person's own; false when the team already has it in hand (or it is not theirs). */
export async function editFeedback(supabase: SupabaseClient, id: string, words: FeedbackWords): Promise<boolean> {
  const { data, error } = await supabase
    .from("app_feedback")
    .update({ kind: words.kind, area: words.area, message: words.message })
    .eq("id", id)
    .select("id");
  if (error) throw new Error(`editFeedback failed: ${error.code ?? "unknown"}`);
  return (data ?? []).length === 1;
}

export async function removeFeedback(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase.from("app_feedback").delete().eq("id", id);
  if (error) throw new Error(`removeFeedback failed: ${error.code ?? "unknown"}`);
}

/* ------------------------------------------------------------------ the team */

/** How staff sort what is in: not looked at yet, in hand, finished with. */
export const FEEDBACK_VIEWS = {
  new: ["new"],
  open: ["reviewing", "planned"],
  closed: ["done", "declined"],
} as const satisfies Record<string, readonly FeedbackStatus[]>;
export type FeedbackView = keyof typeof FEEDBACK_VIEWS;

function requireFeedbackAccess(actor: PlatformAdmin): void {
  if (!platformCan(actor, "feedback.manage")) throw ApiError.forbidden("Your platform role cannot read feedback.");
}

/** One page of one view, with that view's total; null when the table is not on this database yet. */
export async function listFeedbackForStaff(
  admin: SupabaseClient,
  actor: PlatformAdmin,
  input: { view: FeedbackView; page: number; only?: string },
): Promise<{ total: number; rows: StaffFeedback[] } | null> {
  requireFeedbackAccess(actor);
  const from = (input.page - 1) * PAGE_SIZE;
  const all = admin.from("app_feedback").select(`${COLUMNS}, handled_at, sender:profiles!app_feedback_profile_id_fkey(display_name)`, { count: "exact" });
  // `only`: the one message a ticket's link opens, wherever it stands.
  const { data, error, count } = await (input.only ? all.eq("id", input.only) : all.in("status", [...FEEDBACK_VIEWS[input.view]]))
    .order("created_at", { ascending: false })
    .range(from, from + PAGE_SIZE - 1);
  // A page past the end (its last row was just moved on) is an empty page, not a failure.
  if (error?.code === "PGRST103") return { total: 0, rows: [] };
  if (error) {
    if (isMissing(error.code)) return null;
    throw new Error(`listFeedbackForStaff failed: ${error.code ?? "unknown"}`);
  }
  const rows = ((data ?? []) as unknown as Row[]).map((row) => ({
    ...toFeedback(row),
    from: ((row.sender as { display_name?: string | null } | null)?.display_name ?? null) || null,
    handledAt: (row.handled_at as string | null) ?? null,
  }));
  return { total: count ?? rows.length, rows };
}

/** How many nobody has looked at yet; null when it could not be counted. */
export async function countNewFeedback(admin: SupabaseClient, actor: PlatformAdmin): Promise<number | null> {
  requireFeedbackAccess(actor);
  const { count, error } = await admin.from("app_feedback").select("id", { count: "exact", head: true }).eq("status", "new");
  return error ? null : (count ?? 0);
}

/** Where it stands and what the team says back; the writer sees both. False when they have removed it meanwhile. */
export async function answerFeedback(
  admin: SupabaseClient,
  actor: PlatformAdmin,
  input: { id: string; status: FeedbackStatus; reply: string | null },
  now: Date = new Date(),
): Promise<boolean> {
  requireFeedbackAccess(actor);
  const { data, error } = await admin
    .from("app_feedback")
    .update({ status: input.status, reply: input.reply, handled_by: actor.profileId, handled_at: now.toISOString() })
    .eq("id", input.id)
    .select("id");
  if (error) throw new Error(`answerFeedback failed: ${error.code ?? "unknown"}`);
  return (data ?? []).length === 1;
}
