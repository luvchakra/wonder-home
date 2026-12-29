"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";

import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { createClient, getVerifiedUser } from "@wonderhome/core/db/server";
import { FEEDBACK_AREAS, FEEDBACK_KINDS, feedbackMessage, type FeedbackArea } from "@wonderhome/core/feedback/feedback";
import { editFeedback, removeFeedback, sendFeedback, type FeedbackRefusal } from "@wonderhome/core/feedback/repository";
import { handOverTickets } from "@wonderhome/core/feedback/tickets";
import { requireMembership } from "@wonderhome/core/identity/households";
import { feedbackOpen, feedbackTicketsOn } from "@wonderhome/core/platform/settings";
import { settledSettingsEnv } from "@wonderhome/core/platform/settings/runtime-env";

/**
 * Send feedback (story 16-015): a member's own words to the WonderHome team.
 * Every write runs on the person's session, so the database's rules decide
 * whose row it is and whether it may still change. The browser gets a reason
 * code back, never a database error.
 */
export type FeedbackResult = { ok: true } | { ok: false; reason: FeedbackRefusal | "kind" | "message" | "locked" | "closed" };

const wordsSchema = z.object({
  kind: z.enum(FEEDBACK_KINDS),
  area: z.enum(FEEDBACK_AREAS as [FeedbackArea, ...FeedbackArea[]]),
  // Read by `feedbackMessage`; the ceiling here only bounds what is looked at.
  message: z.string().max(10_000),
});
export type FeedbackInput = { kind: string | null; area: string; message: string };

function readWords(input: FeedbackInput): { ok: true; words: z.infer<typeof wordsSchema> } | { ok: false; reason: "kind" | "message" | "failed" } {
  const parsed = wordsSchema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return { ok: false, reason: field === "kind" || field === "message" ? field : "failed" };
  }
  const message = feedbackMessage(parsed.data.message);
  return message ? { ok: true, words: { ...parsed.data, message } } : { ok: false, reason: "message" };
}

/** The customer ticket, once the person has been thanked; the hourly job does what this can't (story 16-023). */
async function handOver(): Promise<void> {
  await handOverTickets(adminClientFor(adminGrant.worker("feedback-tickets", "hand new messages to the WonderApps portal")), await settledSettingsEnv());
}

export async function sendFeedbackAction(householdId: string, input: FeedbackInput): Promise<FeedbackResult> {
  const household = z.uuid().safeParse(householdId);
  if (!household.success) return { ok: false, reason: "failed" };
  const read = readWords(input);
  if (!read.ok) return read;
  try {
    const [supabase, user] = await Promise.all([createClient(), getVerifiedUser()]);
    if (!user) return { ok: false, reason: "failed" };
    // Off in Platform admin means nothing new is taken, whatever an open page still shows.
    const [open] = await Promise.all([feedbackOpen(supabase), requireMembership(supabase, household.data)]);
    if (!open) return { ok: false, reason: "closed" };
    const sent = await sendFeedback(supabase, { ...read.words, householdId: household.data, profileId: user.id });
    if (!sent.ok) return sent;
    if (await feedbackTicketsOn(supabase)) after(handOver);
  } catch {
    return { ok: false, reason: "failed" };
  }
  revalidatePath("/feedback");
  return { ok: true };
}

export async function editFeedbackAction(id: string, input: FeedbackInput): Promise<FeedbackResult> {
  if (!z.uuid().safeParse(id).success) return { ok: false, reason: "failed" };
  const read = readWords(input);
  if (!read.ok) return read;
  try {
    const supabase = await createClient();
    if (!(await feedbackOpen(supabase))) return { ok: false, reason: "closed" };
    const changed = await editFeedback(supabase, id, read.words);
    if (!changed) return { ok: false, reason: "locked" };
  } catch {
    return { ok: false, reason: "failed" };
  }
  revalidatePath("/feedback");
  return { ok: true };
}

export async function removeFeedbackAction(id: string): Promise<FeedbackResult> {
  if (!z.uuid().safeParse(id).success) return { ok: false, reason: "failed" };
  try {
    await removeFeedback(await createClient(), id);
  } catch {
    return { ok: false, reason: "failed" };
  }
  revalidatePath("/feedback");
  return { ok: true };
}
