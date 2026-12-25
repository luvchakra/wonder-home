import { REMINDER_POLICIES, type ReminderPolicy } from "./policies";

/**
 * How long the responsible person has before the backup is told (02-011):
 * the household's own "Tell the backup after" on the playbook entry, else the
 * reminder policy's wait. Pure, and free of anything server-only, because the
 * playbook form asks it which entries the setting means something for.
 */

/** The playbook entries whose reminders reach a backup; for any other the setting would change nothing, so it is not offered. */
const REACHES_BACKUP = {
  household: ["finance.bills_paid", "bills.paid"],
  child: ["school.homework_done", "kids.school_bag"],
  pet: ["pets.fed", "pets.litter", "pets.vet", "pets.walked"],
} as const;

/** True for a shared entry, and for one about a child or pet who is here now, by the slugs reminders look them up with. */
export function reachesBackup(outcomeKey: string, slugs: { children: Iterable<string>; pets: Iterable<string> }): boolean {
  const own = (bases: readonly string[], mine: Iterable<string>) => bases.some((base) => outcomeKey === base || [...mine].some((slug) => outcomeKey === `${base}.${slug}`));
  return own(REACHES_BACKUP.household, []) || own(REACHES_BACKUP.child, slugs.children) || own(REACHES_BACKUP.pet, slugs.pets);
}

/** Longer than a day would outlast most of these reminders. */
export const MAX_BACKUP_WAIT_HOURS = 24;

/** Each entry's saved wait in minutes. Anything that is not whole hours within a day is passed over. */
export function backupWaits(rows: readonly { outcome_key: string; escalation: unknown }[]): ReadonlyMap<string, number> {
  const waits = new Map<string, number>();
  for (const row of rows) {
    const hours = (row.escalation as { afterHours?: unknown } | null)?.afterHours;
    if (typeof hours === "number" && Number.isInteger(hours) && hours >= 1 && hours <= MAX_BACKUP_WAIT_HOURS) waits.set(row.outcome_key, hours * 60);
  }
  return waits;
}

/** The wait saved for the first of a reminder's outcomes that has one. */
export function backupWaitFor(outcomeKeys: readonly string[], waits: ReadonlyMap<string, number>): number | undefined {
  for (const key of outcomeKeys) if (waits.has(key)) return waits.get(key);
  return undefined;
}

type Waiting = { category: ReminderPolicy["category"]; backupAfterMinutes?: number };

/** Minutes an unanswered last reminder waits before the backup hears; null where this kind never tells one. */
export function backupStepMinutes(want: Waiting): number | null {
  const step = REMINDER_POLICIES[want.category].escalation;
  return step ? (want.backupAfterMinutes ?? step.afterMinutes) : null;
}

/** The same for the person's own second channel, which always comes before the backup: halfway there when the household's wait is short. */
export function channelStepMinutes(want: Waiting): number | null {
  const step = REMINDER_POLICIES[want.category].channelEscalation;
  if (!step) return null;
  return want.backupAfterMinutes === undefined ? step.afterMinutes : Math.min(step.afterMinutes, want.backupAfterMinutes / 2);
}
