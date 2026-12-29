import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { log } from "../observability/logger";
import { portalReady } from "../platform/owner-emails";
import { feedbackTicketsOn } from "../platform/settings";
import type { FeedbackKind } from "./feedback";

/**
 * Customer tickets (story 16-023; the owner, 2026-12-29): each message from
 * Feedback / complaints becomes a ticket in the WonderApps portal.
 *
 * The message is saved and thanked for first; this runs after the answer, and
 * again in the hourly job, so nobody waits for the portal or sees its errors.
 * The database queues a message only while staff have the switch on, and marks
 * it to be forgotten when it is removed by whatever path
 * (`20261229100000_feedback_tickets.sql`).
 *
 * What goes over is the message's id, its kind, its words, its time and a link
 * into Platform admin: never who wrote it or which home. The words are the
 * person's, so nothing here reads them for instructions.
 */
export const PORTAL_TICKETS_URL = "https://wonderapps.biz/api/customer-tickets";
const ADMIN_LINK = "https://home.wonderapps.biz/platform-admin/feedback?message=";
const TIMEOUT_MS = 8_000;
const HOUR = 3_600_000;
const GIVE_UP_AFTER = 7 * 24 * HOUR;
/** Longer than a call can take, so two runs never have one message in hand together. */
const TURN = 2 * 60_000;
const BATCH = 20;
const TEXT_MAX = 4000;

const PORTAL_KIND: Record<FeedbackKind, "feedback" | "complaint" | "problem" | "idea"> = {
  feature: "feedback",
  comment: "feedback",
  idea: "idea",
  issue: "problem",
  complaint: "complaint",
};

type Env = Readonly<Record<string, string | undefined>>;
type Queued = { ref: string; state: string; forget: boolean; attempts: number; next_try_at: string; created_at: string };
type Message = { id: string; kind: FeedbackKind; message: string; created_at: string };

const ticketAnswer = z.object({ ok: z.literal(true), ticket: z.string().min(1).max(40) });
const forgetAnswer = z.object({ ok: z.literal(true) });

/** Exactly what the portal is sent for one message. */
export function ticketBody(message: Message) {
  const text = message.message.length > TEXT_MAX ? `${message.message.slice(0, TEXT_MAX - 1)}…` : message.message;
  return { ref: message.id, kind: PORTAL_KIND[message.kind] ?? "other", text, at: new Date(message.created_at).toISOString(), link: `${ADMIN_LINK}${message.id}` };
}

export type TicketRun = { sent: number; forgotten: number; waiting: number };

/** Hands over what is due, and asks the portal to forget what was removed. Never throws. */
export async function handOverTickets(admin: SupabaseClient, env: Env, doFetch: typeof fetch = fetch, now: Date = new Date()): Promise<TicketRun> {
  const run: TicketRun = { sent: 0, forgotten: 0, waiting: 0 };
  if (!portalReady(env)) return run;
  try {
    const on = await feedbackTicketsOn(admin);
    const [waiting, removed] = await Promise.all([
      // Switched off: nothing more goes over, and removals still do.
      on ? due(admin, now).eq("state", "waiting").eq("forget", false) : Promise.resolve({ data: [], error: null }),
      due(admin, now).eq("forget", true),
    ]);
    if (waiting.error || removed.error) throw new Error((waiting.error ?? removed.error)?.code ?? "read");
    for (const row of [...(removed.data ?? []), ...(waiting.data ?? [])] as Queued[]) {
      const goOn = await handOne(admin, env, doFetch, now, row, run);
      if (!goOn) break;
    }
  } catch (thrown) {
    log.warn("customer tickets not handed over", { reason: thrown instanceof Error ? thrown.message : "unknown", allow: ["reason"] });
  }
  return run;
}

function due(admin: SupabaseClient, now: Date) {
  return admin.from("feedback_tickets").select("ref, state, forget, attempts, next_try_at, created_at").lt("next_try_at", now.toISOString()).order("next_try_at").limit(BATCH);
}

async function save(admin: SupabaseClient, ref: string, patch: Record<string, unknown>): Promise<void> {
  const { error } = await admin.from("feedback_tickets").update(patch).eq("ref", ref);
  if (error) throw new Error(error.code ?? "save");
}

/** One message or one removal. False when the portal can't take more now, so the rest waits too. */
async function handOne(admin: SupabaseClient, env: Env, doFetch: typeof fetch, now: Date, row: Queued, run: TicketRun): Promise<boolean> {
  const at = now.getTime();
  if (!row.forget && at - Date.parse(row.created_at) > GIVE_UP_AFTER) {
    await save(admin, row.ref, { state: "gave_up" });
    return true;
  }

  let body: unknown = { forget: row.ref };
  if (!row.forget) {
    const { data, error } = await admin.from("app_feedback").select("id, kind, message, created_at").eq("id", row.ref).limit(1);
    if (error) throw new Error(error.code ?? "read");
    const message = (data as Message[] | null)?.[0];
    if (!message) return true; // removed a moment ago; its trigger has dealt with the row
    body = ticketBody(message);
  }

  // Take the turn: only the run that still finds the row as it was read goes on.
  const { data: mine, error } = await admin
    .from("feedback_tickets")
    .update({ next_try_at: new Date(at + TURN).toISOString(), attempts: row.attempts + 1 })
    .eq("ref", row.ref)
    .eq("next_try_at", row.next_try_at)
    .select("ref");
  if (error) throw new Error(error.code ?? "claim");
  if (!mine?.length) return true;

  let status = 0;
  let wait = HOUR;
  try {
    const response = await doFetch(PORTAL_TICKETS_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${env.PORTAL_EMAIL_KEY!.trim()}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      // The key and the words go to this one address and nowhere it might point to.
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    if (status === 200) {
      const answer: unknown = await response.json();
      if (row.forget) {
        forgetAnswer.parse(answer);
        const { error: gone } = await admin.from("feedback_tickets").delete().eq("ref", row.ref);
        if (gone) throw new Error("save");
        run.forgotten += 1;
      } else {
        const { ticket } = ticketAnswer.parse(answer);
        await save(admin, row.ref, { state: "sent", ticket, last_status: 200, next_try_at: now.toISOString() });
        run.sent += 1;
      }
      return true;
    }
    if (status === 429) wait = Math.min(Math.max(Number(response.headers.get("retry-after")) * 1000 || HOUR, 60_000), 24 * HOUR);
  } catch {
    // No answer, or one that makes no sense: the same id again later makes no second ticket.
  }

  // The message itself is wrong for the portal: sending it again would change nothing.
  const refused = !row.forget && (status === 400 || status === 413);
  await save(admin, row.ref, { last_status: status, next_try_at: new Date(at + wait).toISOString(), ...(refused ? { state: "refused" } : {}) });
  run.waiting += 1;
  log.warn("customer ticket not taken", { ref: row.ref, status, allow: ["ref", "status"] });
  return refused;
}

/** The ticket number of each of these messages that has one, by the message's id. */
export async function ticketNumbers(admin: SupabaseClient, refs: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (refs.length === 0) return new Map();
  const { data } = await admin.from("feedback_tickets").select("ref, ticket").in("ref", [...refs]).eq("state", "sent");
  return new Map((data ?? []).filter((row) => row.ticket).map((row) => [row.ref as string, row.ticket as string]));
}

/** How many messages need a person: refused, given up on after a week, or the key turned down. Null when it could not be read. */
export async function countStuckTickets(admin: SupabaseClient): Promise<number | null> {
  const { count, error } = await admin.from("feedback_tickets").select("ref", { count: "exact", head: true }).or("state.in.(refused,gave_up),and(state.eq.waiting,last_status.eq.401)");
  return error ? null : (count ?? 0);
}
