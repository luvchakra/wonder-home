import type { SupabaseClient } from "@supabase/supabase-js";

import { invalidateHouseholdContext } from "../context/invalidation";
import { createAdminClient } from "../db/admin";
import { redact } from "../security/redact";
import { log } from "../observability/logger";

/**
 * Audit hooks (story 18-006).
 *
 * The audit trail answers "who changed what, and when" — never "what was said
 * at dinner". Metadata is redacted before it is written, so an audit row cannot
 * become a side channel for the household content the privacy rules keep out of
 * logs.
 *
 * Writes go through the service-role client, because audit_events has no INSERT
 * policy: it is append-only from the client's point of view, and a member must
 * not be able to forge or suppress their own trail.
 */

export const AUDIT_EVENTS = [
  "hometalk.executed",
  "household.created",
  "household.updated",
  "household.reset",
  "household.reset.files",
  "household.exported",
  "household.ownership_transferred",
  "member.added",
  "member.removed",
  "member.role_granted",
  "member.role_revoked",
  "member.profile_updated",
  "member.locale_updated",
  "member.email_set",
  "member.email_cleared",
  "member.signed_in_by_email",
  "member.phone_set",
  "member.phone_cleared",
  "member.signed_in_by_phone",
  "household.locale_updated",
  "invitation.created",
  "invitation.revoked",
  "invitation.accepted",
  "child.created",
  "child.updated",
  "playbook.updated",
  "responsibility.updated",
  "policy.updated",
  "integration.connected",
  "integration.disconnected",
  "school.portal_connected",
  "school.portal_disconnected",
  "ai.key_set",
  "ai.key_removed",
  "ai.voice_key_set",
  "ai.voice_key_removed",
  "voice.key_set",
  "voice.key_removed",
  "voice.settings_changed",
  "voice.live_engine_changed",
  "privacy.export_requested",
  "privacy.deletion_requested",
  "privacy.deletion_cancelled",
  "privacy.deletion_fulfilled",
  "privacy.request_refused",
  "subscription.changed",
  "payment.refund_requested",
  "developer_key.created",
  "developer_key.revoked",
  "support.access_granted",
  "platform.plan_updated",
  "platform.price_linked",
  "platform.whatsapp_tested",
  "platform.email_tested",
  "platform.saved_secrets_sealed",
  "platform_admin.granted",
  "platform_admin.role_changed",
  "platform_admin.suspended",
  "feature_flag.changed",
  "homesend.intake_received",
  "homesend.security_rejected",
  "homesend.applied",
  "homesend.auto_added",
  "homesend.confirmed",
  "homesend.dismissed",
  "homesend.undone",
  "homesend.archived",
  "homesend.auto_archived",
  "homesend.kept_checking",
  "homesend.matched_update",
  "homesend.payment_recorded",
  "homesend.added_checking",
  "homesend.health_filed_for",
  "needs_you.answered",
  "needs_you.defaulted",
  "homesend.restored",
  "homesend.archived_all",
  "homesend.restored_all",
  "homesend.removed",
  "finance.bill_removed",
  "finance.bill_added",
  "finance.bill_changed",
  "finance.bill_marked_paid",
  "finance.bill_marked_unpaid",
  "finance.autopay_recorded",
  "finance.autopay_undone",
  "finance.bill_file_added",
  "finance.bill_file_removed",
  "homesend.deleted",
  "homesend.added_all_anyway",
  "homesend.added_anyway",
  "homesend.learned_forgotten",
  "homesend.retry_requested",
  "homesend.address_created",
  "homesend.address_rotated",
  "homesend.address_revoked",
  "homesend.allowlist_added",
  "homesend.allowlist_removed",
  "homesend.sender_held",
  "homesend.sender_trusted",
  "homesend.sender_pre_trusted",
  "homesend.sender_blocked",
  "webhook.subscription_created",
  "webhook.secret_rotated",
  "voice_link.created",
  "voice_link.revoked",
  "whatsapp.connect_requested",
  "whatsapp.linked",
  "whatsapp.disconnected",
  "webhook.subscription_disabled",
  "webhook.subscription_enabled",
  "health.profile_updated",
  "health.consent_granted",
  "health.consent_revoked",
  "health.appointment_created",
  "health.appointment_updated",
  "health.appointment_status_changed",
  "health.issue_created",
  "health.issue_updated",
  "health.issue_status_changed",
  "health.checkup_created",
  "health.checkup_updated",
  "health.checkup_rescheduled",
  "health.checkup_completed",
  "health.checkup_dismissed",
  "health.checkup_reactivated",
  "health.record_created",
  "health.record_updated",
  "health.record_archived",
  "health.record_reactivated",
  "health.vital_recorded",
  "health.vital_updated",
  "health.vital_archived",
  "health.vital_reactivated",
  "health.routine_created",
  "health.routine_updated",
  "health.routine_completed",
  "health.routine_dismissed",
  "health.routine_reactivated",
  "health.fitness_goal_created",
  "health.fitness_goal_updated",
  "health.fitness_goal_dismissed",
  "health.fitness_goal_reactivated",
  "health.fitness_session_logged",
  "health.fitness_session_updated",
  "health.fitness_session_archived",
  "health.fitness_session_reactivated",
] as const;

export type AuditEventType = (typeof AUDIT_EVENTS)[number];

export type AuditEntry = {
  /** Null for platform-level actions that belong to no household (a plan's price, say). */
  householdId: string | null;
  eventType: AuditEventType;
  actorMemberId?: string | null;
  actorProfileId?: string | null;
  targetTable?: string | null;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
  requestId?: string;
};

/**
 * Records a sensitive action.
 *
 * Deliberately never throws. An audit write failing should not turn a completed
 * action into an error the caller retries — that would be worse than a gap in
 * the trail — so the failure is reported and the request stands.
 */
export async function recordAuditEvent(
  adminClient: SupabaseClient,
  entry: AuditEntry,
): Promise<void> {
  const metadata = redact(entry.metadata ?? {}) as Record<string, unknown>;

  const { error } = await adminClient.from("audit_events").insert({
    household_id: entry.householdId,
    actor_member_id: entry.actorMemberId ?? null,
    actor_profile_id: entry.actorProfileId ?? null,
    event_type: entry.eventType,
    target_table: entry.targetTable ?? null,
    target_id: entry.targetId ?? null,
    metadata: { ...metadata, requestId: entry.requestId },
  });

  if (error) {
    log.error("audit write failed", {
      requestId: entry.requestId,
      eventType: entry.eventType,
      reason: error.code ?? "unknown",
      allow: ["eventType", "requestId", "reason"],
    });
  }
}

export type AuditRow = {
  id: string;
  eventType: string;
  actorMemberId: string | null;
  targetTable: string | null;
  targetId: string | null;
  /** Already redacted on the way in; safe to render. */
  metadata: Record<string, unknown>;
  createdAt: string;
};

/**
 * Reads the household's trail. Restricted to administrators by RLS.
 *
 * Metadata comes back because the screen phrases each entry from it, and it
 * is safe to: `recordAuditEvent` redacts before writing, so nothing here ever
 * held a secret or raw private content to begin with.
 */
export async function listAuditEvents(
  supabase: SupabaseClient,
  householdId: string,
  limit = 50,
): Promise<AuditRow[]> {
  const { data, error } = await supabase
    .from("audit_events")
    .select("id, event_type, actor_member_id, target_table, target_id, metadata, created_at")
    .eq("household_id", householdId)
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 200));

  if (error) throw new Error(`listAuditEvents failed: ${error.code ?? "unknown"}`);

  return (data ?? []).map((row) => ({
    id: row.id as string,
    eventType: row.event_type as string,
    actorMemberId: (row.actor_member_id as string | null) ?? null,
    targetTable: (row.target_table as string | null) ?? null,
    targetId: (row.target_id as string | null) ?? null,
    metadata: (row.metadata as Record<string, unknown> | null) ?? {},
    createdAt: row.created_at as string,
  }));
}

/**
 * One record's trail (11-021: a bill's changes and by whom), newest first.
 * By target id alone, because the same bill is audited as "obligations" by
 * Bills and as "bill" by HomeSend. Administrators only, by RLS.
 */
export async function listAuditEventsFor(supabase: SupabaseClient, householdId: string, targetId: string, limit = 40): Promise<AuditRow[]> {
  const { data, error } = await supabase
    .from("audit_events")
    .select("id, event_type, actor_member_id, target_table, target_id, metadata, created_at")
    .eq("household_id", householdId)
    .eq("target_id", targetId)
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 100));
  if (error) throw new Error(`listAuditEventsFor failed: ${error.code ?? "unknown"}`);
  return (data ?? []).map((row) => ({
    id: row.id as string,
    eventType: row.event_type as string,
    actorMemberId: (row.actor_member_id as string | null) ?? null,
    targetTable: (row.target_table as string | null) ?? null,
    targetId: (row.target_id as string | null) ?? null,
    metadata: (row.metadata as Record<string, unknown> | null) ?? {},
    createdAt: row.created_at as string,
  }));
}

/**
 * Records a sensitive change from a domain function (story 15-006).
 *
 * Two things every caller would otherwise have to remember, and one of them
 * eventually would not.
 *
 * It uses the service-role client, because `audit_events` has no INSERT
 * policy: a member must not be able to forge or suppress their own trail, so
 * the household's own client cannot write one.
 *
 * It swallows its own failure. A change that completed must not be reported
 * as an error because the note about it did not save — a caller that retried
 * on that would make the real change twice. The failure is logged by
 * `recordAuditEvent`, and `sensitive-actions.test.ts` is what keeps the gaps
 * from being silent ones.
 */
export async function auditChange(entry: AuditEntry): Promise<void> {
  // Every audited change is a successful write to this household, so what
  // HomeTalk last read about it is out of date from this moment (Wave 1 §14).
  if (entry.householdId) invalidateHouseholdContext(entry.householdId);
  try {
    await recordAuditEvent(createAdminClient(), entry);
  } catch {
    // Already logged. A trail gap must not fail the change it describes.
  }
}
