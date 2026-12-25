import type { SupabaseClient } from "@supabase/supabase-js";

import type { ChannelAdapter, DeliveryChannel } from "./channels";
import type { NotificationDecision } from "./decide";
import { deliverNotification } from "./deliver";
import type { NotificationCopy } from "./message";
import type { NotificationCategory } from "./policies";
import type { PushReason } from "./push-gate";

/**
 * Turning a decision into a row (stories 06-001 through 06-007).
 *
 * `decideNotification` has always been pure — whether, whom, when, what
 * they can do — and nothing ever carried its answer into `notifications`.
 * This is that bridge, and the only one: a household member can never
 * insert their own notification (there is no INSERT policy for
 * `authenticated`), so this takes a service-role client and does the one
 * household-boundary check RLS would otherwise have done.
 *
 * One open thread per recipient is a real constraint on the table
 * (`notifications_one_open_per_thread`), and Postgres cannot target a
 * partial unique index through PostgREST's upsert, so this reads first and
 * updates the existing open row when `decision.updatesExistingThread` says
 * there is one, rather than trying to insert a duplicate.
 */

export type NotifyInput = {
  householdId: string;
  decision: Extract<NotificationDecision, { kind: "notify" }>;
  title: string;
  body: string;
  /** What it is about (module 23), so the feed can file and filter it. */
  category?: NotificationCategory;
  source?: { type: NotificationSourceType; id: string | null };
  /** The words as a message, so each recipient reads them in their own language (story 22-006). */
  copy?: NotificationCopy;
  /** Whether it is something timed for this person or an alert about something that happened; decides if it may buzz a phone. */
  reason?: PushReason;
  /** A change to a thread already open brings it back as unread, without sending anything again (stories 27-005, 27-012). */
  refreshUnread?: boolean;
  /** Past this the notification stops being shown (the reconcile pass expires it). */
  expiresAt?: Date;
};

/** What a notification created here can be about; each is a source type the table accepts. */
export type NotificationSourceType =
  | "health_appointment"
  | "health_routine"
  | "health_checkup"
  | "approval"
  | "payment"
  | "payment_refund"
  | "homesend_item"
  | "event_replies"
  | "helper_absence"
  | "grocery_order"
  | "event_change"
  | "weather_plan"
  | "goal_checkin"
  | "chat_thread"
  | "ai_key"
  | "autopay";

export async function createNotification(
  admin: SupabaseClient,
  input: NotifyInput,
  options: { now?: Date; adapters?: Record<DeliveryChannel, ChannelAdapter> } = {},
): Promise<{ id: string } | null> {
  const { householdId, decision, title, body } = input;

  const { data: existing } = await admin
    .from("notifications")
    .select("id, title, body, status")
    .eq("household_id", householdId)
    .eq("recipient_member_id", decision.recipientMemberId)
    .eq("thread_key", decision.threadKey)
    .in("status", ["generated", "delivered", "seen"])
    .maybeSingle();

  const row = {
    household_id: householdId,
    recipient_member_id: decision.recipientMemberId,
    type: decision.type,
    thread_key: decision.threadKey,
    title: title.slice(0, 160),
    body: body.slice(0, 500),
    action: decision.action,
    decision_factors: decision.factors,
    scheduled_for: decision.deliverAt.toISOString(),
    // A high risk is marked as one; everything else stays ordinary (§35: High is rare).
    priority: decision.factors.riskLevel === "critical" ? "critical" : decision.factors.riskLevel === "high" ? "high" : "normal",
    category: input.category ?? "system",
    source_type: input.source?.type ?? null,
    source_id: input.source?.id ?? null,
    ...(input.copy ? { message: input.copy } : {}),
    ...(input.expiresAt ? { expires_at: input.expiresAt.toISOString() } : {}),
  };

  if (existing) {
    const changed = existing.title !== row.title || existing.body !== row.body;
    // A notice that already says this is left alone: several sweeps can run for one chat message at once
    // (the send, the page it refreshes, the page load's pass), and rewriting it only moved its time.
    if (input.refreshUnread && !changed) return { id: existing.id as string };
    // Newly changed words are news again: a thread the person had read comes back unread.
    const reopen = input.refreshUnread && changed && (existing.status === "seen" || existing.status === "delivered") ? { status: "delivered", seen_at: null } : {};
    // Only over the words this writer read: a concurrent writer that got there first wins, and this one changes nothing.
    const { data: written, error } = await admin
      .from("notifications")
      .update({ ...row, ...reopen })
      .eq("id", existing.id)
      .eq("title", existing.title)
      .eq("body", existing.body)
      .select("id");
    if (error || !written || written.length === 0) return null;
    return { id: existing.id as string };
  }

  const { data, error } = await admin.from("notifications").insert(row).select("id").single();
  if (error) return null;
  const id = (data as { id: string }).id;

  // A new notification that is due now also goes out on the member's other
  // channels (story 17-006). A later one waits for its time; an update to an
  // open thread never pings again — threads are grouped, not repeated.
  const now = options.now ?? new Date();
  if (decision.deliverAt.getTime() <= now.getTime()) {
    const riskLevel = decision.factors.riskLevel;
    await deliverNotification(
      admin,
      {
        householdId,
        notificationId: id,
        recipientMemberId: decision.recipientMemberId,
        notification: { title, body, priority: riskLevel === "critical" ? "critical" : riskLevel === "high" ? "high" : "normal" },
        category: input.category ?? "system",
        ...(input.copy ? { copy: input.copy } : {}),
        ...(input.reason ? { reason: input.reason } : {}),
        // Something that cannot wait was already judged so by whoever decided it; the rest waits for the person's quiet hours to end.
        holdForQuiet: riskLevel !== "critical" && riskLevel !== "high" && decision.factors.urgent !== true,
        now,
      },
      options.adapters,
    );
  }
  return { id };
}
