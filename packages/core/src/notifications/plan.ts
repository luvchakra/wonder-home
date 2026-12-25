import { backupStepMinutes, channelStepMinutes } from "./backup-wait";
import { REMINDER_POLICIES, planStages, placeOutsideQuiet, presetFor, storedPriority, withLearnedTime, type ReminderPriority } from "./policies";
import { formatterFor } from "../i18n/format";
import { en } from "../i18n/messages/en";
import { DEFAULT_PREFERENCES } from "../i18n/preferences";
import { translator } from "../i18n/translate";
import { msg, plain, renderMessage, type NotificationCopy } from "./message";
import type { ReminderSubject } from "./sources";
import type { QuietHours } from "./timing";

/**
 * Who hears about a subject, and when (stories 23-003 and 23-004). Pure: the
 * reconcile pass loads the household and hands it here.
 */

export type DirectoryMember = {
  id: string;
  /** Only a member who can sign in can be reminded of anything. */
  hasAccount: boolean;
  active: boolean;
  memberType: "adult" | "child" | "helper";
  isAdmin: boolean;
  isHead: boolean;
};

export type Directory = {
  members: ReadonlyMap<string, DirectoryMember>;
  responsibilities: ReadonlyMap<string, { primary: string | null; backup: string | null }>;
  guardians: ReadonlyMap<string, readonly string[]>;
};

export type ChosenRecipient = { memberId: string; role: "primary" | "backup" | "administrator" };

/**
 * One person, never a broadcast (rule: "do not send every household
 * notification to every person"). The record's own owner first; then whoever
 * holds the responsibility, that child's or pet's own before the shared one; for a child's school work, their guardians; then
 * the backup; and only when nobody is named, the household's Admin.
 */
export function chooseReminderRecipient(subject: ReminderSubject, directory: Directory): ChosenRecipient | null {
  const reachable = (id: string | null | undefined, allowChild = false): id is string => {
    if (!id || id === subject.notFor) return false;
    const member = directory.members.get(id);
    return Boolean(member && member.active && member.hasAccount && (allowChild || member.memberType !== "child"));
  };

  for (const owner of subject.owners) if (reachable(owner, true)) return { memberId: owner, role: "primary" };
  for (const key of subject.outcomeKeys) {
    const { primary, backup } = directory.responsibilities.get(key) ?? { primary: null, backup: null };
    const childsOwn = primary !== null && primary === subject.childMemberId;
    if (reachable(primary)) return { memberId: primary, role: "primary" };
    // The child's own to do: the reminder is for the adult keeping an eye on it, never the child.
    if (childsOwn && reachable(backup)) return { memberId: backup, role: "primary" };
  }
  if (subject.childMemberId) {
    for (const guardian of directory.guardians.get(subject.childMemberId) ?? []) {
      if (reachable(guardian)) return { memberId: guardian, role: "primary" };
    }
  }
  for (const key of subject.outcomeKeys) {
    const backup = directory.responsibilities.get(key)?.backup;
    if (reachable(backup)) return { memberId: backup, role: "backup" };
  }
  const admins = [...directory.members.values()]
    .filter((member) => member.isAdmin && reachable(member.id))
    .sort((a, b) => Number(b.isHead) - Number(a.isHead));
  if (admins[0]) return { memberId: admins[0].id, role: "administrator" };
  // The only Admin is the person it is not for (their own birthday): another adult here.
  const other = subject.notFor ? [...directory.members.values()].find((member) => member.memberType === "adult" && reachable(member.id)) : undefined;
  return other ? { memberId: other.id, role: "primary" } : null;
}

/**
 * Everyone a reminder goes to: the one person above, and for a family event
 * also each person invited who has not declined (HOME-30). The Admin who would
 * stand in for an event with no owner is left out once somebody invited hears.
 */
export function chooseReminderRecipients(subject: ReminderSubject, directory: Directory): ChosenRecipient[] {
  const first = chooseReminderRecipient(subject, directory);
  const invited = [...new Set(subject.invited ?? [])].filter((id) => {
    const member = directory.members.get(id);
    return id !== subject.notFor && Boolean(member?.active && member.hasAccount);
  });
  const lead = first && !(first.role === "administrator" && invited.length > 0) ? [first] : [];
  return [...lead, ...invited.filter((id) => id !== lead[0]?.memberId).map((memberId) => ({ memberId, role: "primary" as const }))];
}

export type RecipientSettings = {
  /** The person's chosen preset for this category, if any. */
  preset: string | null;
  /** False when they turned this category's reminders off. */
  enabled: boolean;
  quiet: QuietHours | null;
  /**
   * When this person usually acts on this kind of reminder, in minutes after
   * local midnight — only when they asked WonderHome to learn it, chose no
   * timing of their own, and there is enough evidence (story 23-012).
   */
  learnedMinute?: number | null;
};

export type DesiredReminder = {
  recipientMemberId: string;
  recipientRole: ChosenRecipient["role"];
  threadKey: string;
  category: ReminderSubject["category"];
  sourceType: ReminderSubject["sourceType"];
  sourceId: string | null;
  reminderSeq: number;
  stageKey: string;
  reminderPolicy: string;
  scheduledFor: Date;
  earliestAt: Date;
  latestAt: Date;
  expiresAt: Date;
  title: string;
  body: string;
  /** The same words as a key and typed values, for each recipient's language (story 22-006). */
  copy: NotificationCopy;
  priority: ReminderPriority;
  storedPriority: "high" | "normal" | "low";
  action: { action: string; target?: string };
  /** Kept in `decision_factors` so the timing can be explained later. */
  placement: string;
  /** Whether this is the policy's last reminder for the thing. */
  finalStage: boolean;
  /** "learned" only when a learned time actually moved this reminder. */
  timing: "policy" | "learned";
  /** The records a grouped reminder stands for. */
  items?: readonly string[];
  /** The household's own wait before the backup is told, where the playbook sets one (`backup-wait.ts`). */
  backupAfterMinutes?: number;
  /** Who the backup is standing in for, when this is an escalation. */
  escalatedFrom?: string;
};

/**
 * The one reminder a subject should have right now for this person, or none.
 *
 * `closedSeq` is the highest stage the person already dealt with (acted on or
 * dismissed): those stages never come back, but a later stage still can —
 * dismissing "due in 3 days" does not silence "due today".
 */
export function planReminder(
  subject: ReminderSubject,
  recipient: ChosenRecipient,
  settings: RecipientSettings,
  closedSeq: number,
  timeZone: string,
  now: Date,
): DesiredReminder | null {
  if (!settings.enabled || now >= subject.expiresAt) return null;

  const policyPreset = presetFor(subject.category, settings.preset);
  const learnedPreset =
    settings.learnedMinute != null && REMINDER_POLICIES[subject.category].learnsTiming
      ? withLearnedTime(policyPreset, settings.learnedMinute)
      : null;
  const preset = learnedPreset ?? policyPreset;
  const { followUp } = REMINDER_POLICIES[subject.category];
  const allStages = planStages(followUp ? { ...preset, stages: [...preset.stages, followUp] } : preset, subject.anchor, timeZone);
  // Dismissing the preset's last reminder is an answer: the follow-up is only for one nobody answered.
  const stages = closedSeq >= preset.stages.length ? [] : allStages.filter((stage) => stage.seq > closedSeq);
  if (stages.length === 0) return null;

  const due = stages.filter((stage) => stage.idealAt <= now);
  const chosen = due[due.length - 1] ?? stages[0]!;
  const next = stages.find((stage) => stage.seq > chosen.seq);
  const latestAt = next && next.idealAt < subject.expiresAt ? next.idealAt : subject.expiresAt;
  const earliestAt = new Date(chosen.idealAt.getTime() - 60 * 60_000);

  // A stage already due is shown now — unless now is quiet, when it waits.
  const from = chosen.idealAt < now ? now : chosen.idealAt;
  const draft = subject.text(chosen.key, from);
  const placement = placeOutsideQuiet(
    from,
    { earliestAt: from === now ? null : earliestAt, latestAt },
    settings.quiet,
    timeZone,
    draft.priority === "high",
  );
  const scheduledFor = placement.moved === "none" ? chosen.idealAt : placement.at;
  if (scheduledFor >= subject.expiresAt) return null;

  const text = subject.text(chosen.key, scheduledFor > now ? scheduledFor : now);
  return {
    recipientMemberId: recipient.memberId,
    recipientRole: recipient.role,
    threadKey: subject.threadKey,
    category: subject.category,
    sourceType: subject.sourceType,
    sourceId: subject.sourceId,
    reminderSeq: chosen.seq,
    stageKey: chosen.key,
    reminderPolicy: `${subject.category}.${preset.key}`,
    scheduledFor,
    earliestAt: earliestAt < scheduledFor ? earliestAt : scheduledFor,
    latestAt: latestAt > scheduledFor ? latestAt : scheduledFor,
    expiresAt: subject.expiresAt,
    title: text.title,
    body: text.body,
    copy: text.copy,
    priority: text.priority,
    storedPriority: storedPriority(text.priority),
    action: subject.action,
    placement: placement.moved,
    // The preset's last, whether or not the policy follows up later: that is the one that escalates.
    finalStage: chosen.seq === preset.stages.length,
    // Only claim the learned time when it is the stage that moved (spec §23).
    timing: learnedPreset && chosen.key === preset.stages[0]?.key && chosen.seq === 1 ? "learned" : "policy",
    ...(subject.items ? { items: subject.items } : {}),
  };
}

/**
 * The responsibility's backup, when there is one who is not already the
 * person being reminded (spec §20).
 */
export function backupFor(subject: ReminderSubject, directory: Directory, primaryId: string): string | null {
  for (const key of subject.outcomeKeys) {
    const backup = directory.responsibilities.get(key)?.backup;
    if (!backup || backup === primaryId) continue;
    const member = directory.members.get(backup);
    if (member && member.active && member.hasAccount && member.memberType !== "child") return backup;
  }
  return null;
}

/**
 * The one reminder a backup gets when the responsible person has not dealt
 * with the last reminder (story 23-010).
 *
 * Only for a policy that escalates, only once the primary's final reminder
 * has been out for the policy's wait, and only ever one: a backup who has
 * dismissed it (`closedSeq`) is not asked again. The backup's own quiet hours
 * and settings still apply.
 */
export function planEscalation(
  primary: DesiredReminder,
  backupId: string,
  primaryName: string | null,
  settings: RecipientSettings,
  closedSeq: number,
  timeZone: string,
  now: Date,
): DesiredReminder | null {
  if (!settings.enabled || closedSeq >= primary.reminderSeq || now >= primary.expiresAt) return null;
  const placement = placeOutsideQuiet(now, { earliestAt: null, latestAt: primary.expiresAt }, settings.quiet, timeZone, primary.priority === "high");
  const scheduledFor = placement.moved === "none" ? now : placement.at;
  if (scheduledFor >= primary.expiresAt) return null;
  return {
    ...primary,
    recipientMemberId: backupId,
    recipientRole: "backup",
    scheduledFor,
    earliestAt: scheduledFor,
    latestAt: primary.expiresAt,
    ...escalatedWords(primary, primaryName),
    placement: placement.moved,
    timing: "policy",
    escalatedFrom: primary.recipientMemberId,
  };
}

/**
 * Whether the primary's reminder has gone unanswered long enough for the
 * backup to hear about it: it is the policy's last reminder, it reached them,
 * and nobody has acted, dismissed or snoozed it since.
 */
export function isUnanswered(
  primary: DesiredReminder,
  open: { reminder_seq: number; status: string; delivered_at: string | null; snooze_count: number } | undefined,
  now: Date,
): boolean {
  const wait = backupStepMinutes(primary);
  if (wait === null || !primary.finalStage || !open) return false;
  if (open.reminder_seq !== primary.reminderSeq || (open.status !== "delivered" && open.status !== "seen")) return false;
  if (!open.delivered_at) return false;
  return now.getTime() - new Date(open.delivered_at).getTime() >= wait * 60_000;
}

/**
 * The same question for the channel step (story 27-007): the person's own last
 * reminder reached them, has stayed unanswered for the policy's wait, and has
 * not been snoozed or acted on since.
 */
export function isUnansweredForChannel(
  primary: DesiredReminder,
  open: { reminder_seq: number; status: string; delivered_at: string | null; snooze_count: number } | undefined,
  now: Date,
): boolean {
  const wait = channelStepMinutes(primary);
  if (wait === null || !primary.finalStage || !open || open.snooze_count > 0) return false;
  if (open.reminder_seq !== primary.reminderSeq || (open.status !== "delivered" && open.status !== "seen")) return false;
  if (!open.delivered_at) return false;
  return now.getTime() - new Date(open.delivered_at).getTime() >= wait * 60_000;
}

/** The longest a household goes without a reminder pass, so a record coming into view is never missed for long. */
export const NEXT_CHECK_CAP_MINUTES = 6 * 60;

type OpenForCheck = { reminder_seq: number; status: string; delivered_at: string | null; snooze_count: number; expires_at: string | null };

/**
 * The earliest moment a reminder pass over this household could change
 * anything (the owner's review, 2026-10-22: the clock should go where a stage
 * is due, not walk every household): a reminder still to land, its next
 * stage, its expiry, an open reminder's expiry, and the moment an unanswered
 * last reminder earns its channel step or its backup. A write to the records
 * in between marks the household due at once (a database trigger), so this is
 * only ever the time nothing else happens. Never later than the cap.
 */
export function nextReminderCheck(
  desired: Iterable<DesiredReminder>,
  open: ReadonlyMap<string, OpenForCheck>,
  now: Date,
): Date {
  let next = now.getTime() + NEXT_CHECK_CAP_MINUTES * 60_000;
  const consider = (at: number) => {
    if (at > now.getTime() && at < next) next = at;
  };
  for (const row of open.values()) if (row.expires_at) consider(Date.parse(row.expires_at));
  for (const want of desired) {
    consider(want.scheduledFor.getTime());
    consider(want.latestAt.getTime());
    consider(want.expiresAt.getTime());
    if (want.recipientRole !== "primary" || !want.finalStage) continue;
    const row = open.get(`${want.recipientMemberId}|${want.threadKey}`);
    const out = row?.delivered_at && row.reminder_seq === want.reminderSeq && (row.status === "delivered" || row.status === "seen");
    // Not out yet, or going out in this very pass: the wait counts from when it lands.
    const delivered = out ? Date.parse(row.delivered_at!) : Math.max(want.scheduledFor.getTime(), now.getTime());
    const backupStep = backupStepMinutes(want);
    const channelStep = channelStepMinutes(want);
    if (backupStep !== null) consider(delivered + backupStep * 60_000);
    if (channelStep !== null && (row?.snooze_count ?? 0) === 0) consider(delivered + channelStep * 60_000);
  }
  return new Date(next);
}

const ENGLISH = translator("en", en);
const PLAIN_FORMAT = formatterFor(DEFAULT_PREFERENCES);

/**
 * The backup's version of the reminder: the same words, then who has not
 * dealt with it yet. The stored English is the primary's English plus that
 * line, so it reads exactly as it always has.
 */
function escalatedWords(primary: DesiredReminder, primaryName: string | null): { body: string; copy: NotificationCopy } {
  const name = primaryName ? plain(primaryName) : msg("reminder.personResponsible");
  const copy: NotificationCopy = { ...primary.copy, body: msg("reminder.escalated", { body: { msg: primary.copy.body }, name: { msg: name } }) };
  // The primary's English is already rendered, so nothing here needs formatting.
  const body = renderMessage(msg("reminder.escalated", { body: primary.body, name: { msg: name } }), ENGLISH, PLAIN_FORMAT);
  return { body: body.slice(0, 500), copy };
}

export function buildDirectory(
  members: readonly { id: string; profile_id: string | null; member_type: DirectoryMember["memberType"]; status: string }[],
  roles: readonly { member_id: string; role: string }[],
  responsibilities: readonly { outcome_key: string; primary_member_id: string | null; backup_member_id: string | null }[],
  guardians: readonly { child_member_id: string; guardian_member_id: string }[],
): Directory {
  const rolesOf = new Map<string, Set<string>>();
  for (const row of roles) rolesOf.set(row.member_id, (rolesOf.get(row.member_id) ?? new Set()).add(row.role));
  const guardianMap = new Map<string, string[]>();
  for (const row of guardians) guardianMap.set(row.child_member_id, [...(guardianMap.get(row.child_member_id) ?? []), row.guardian_member_id]);
  return {
    members: new Map(
      members.map((row) => {
        const held = rolesOf.get(row.id) ?? new Set<string>();
        return [
          row.id,
          {
            id: row.id,
            hasAccount: row.profile_id !== null,
            active: row.status === "active",
            memberType: row.member_type,
            isAdmin: held.has("head") || held.has("administrator"),
            isHead: held.has("head"),
          },
        ];
      }),
    ),
    responsibilities: new Map(responsibilities.map((row) => [row.outcome_key, { primary: row.primary_member_id, backup: row.backup_member_id }])),
    guardians: guardianMap,
  };
}

