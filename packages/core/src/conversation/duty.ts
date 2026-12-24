import type { AutonomyMode } from "../household/autonomy";

/**
 * "Make Upasana responsible for groceries" — which of the household's
 * responsibilities is meant (2026-12-24: HomeTalk offered the change, then
 * said it could not do it). Pure; the change itself is `saveResponsibility`,
 * the same write the Responsibilities screen makes, after an Admin's yes.
 */

export type DutyRef = {
  outcomeKey: string;
  /** What the household calls it, as Responsibilities shows it. */
  name: string;
  primaryMemberId: string | null;
  backupMemberId: string | null;
  aiMode: AutonomyMode;
  priority: number;
};

/** What a responsibility nobody has set up yet starts with. */
export const NEW_DUTY = { aiMode: "prepare" as const, priority: 3 };

const FILLER = new Set(["the", "a", "an", "our", "my", "of", "for", "and", "is", "are", "everything", "all"]);

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length > 1 && !FILLER.has(word));
}

/** "bills" and "bill", "walking" and "walk": one is the start of the other, and long enough to mean it. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.length > 2 && long.startsWith(short) && long.length - short.length <= 3;
}

/** The responsibilities the words name: the key itself, the exact name, else every word found in its name or key. */
export function dutiesNamed(said: string, duties: readonly DutyRef[]): DutyRef[] {
  const key = said.trim().toLowerCase();
  const byKey = duties.filter((duty) => duty.outcomeKey.toLowerCase() === key);
  if (byKey.length > 0) return byKey;
  const words = wordsOf(said);
  if (words.length === 0) return [];
  const byName = duties.filter((duty) => wordsOf(duty.name).join(" ") === words.join(" "));
  if (byName.length > 0) return byName;
  return duties.filter((duty) => {
    const have = [...wordsOf(duty.name), ...wordsOf(duty.outcomeKey)];
    return words.every((word) => have.some((own) => sameWord(own, word)));
  });
}

/**
 * The row to save when somebody new takes a responsibility on. When its backup
 * takes over, the person who had it becomes the backup — nobody covers for
 * themselves, and the household keeps two people who know it.
 */
export function handOver(duty: DutyRef, toMemberId: string): Omit<DutyRef, "name"> {
  const { name: _name, ...row } = duty;
  return { ...row, primaryMemberId: toMemberId, backupMemberId: duty.backupMemberId === toMemberId ? duty.primaryMemberId : duty.backupMemberId };
}
