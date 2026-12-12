import type { AnswerComposer } from "../ai/model-client";
import { placeholdersFor, pseudonymiseText, restoreNames, type Person } from "../ai/privacy";
import { describeLocalNow } from "../context/format";
import { isoDay } from "../context/normalize";
import type { ConversationTurn } from "../conversation/engine";
import { composeGrounded } from "./answer";
import { isoDaysInWords } from "./say";
import type { ViolationKind } from "./validate";

/**
 * HomeTalk's answers in the model's own words (owner, 2026-12-10: "Yes, use AI for all these activities").
 *
 * The rules still find what is true: a calendar span, the family, its relationships and likes, places near
 * home, what an action just did. Each line of that answer becomes one fact; the household's model says it
 * again in its own words, the validator (`validate.ts`) refuses anything the lines do not support, and a
 * check here refuses a draft that dropped an amount, a time or a link. Anything short of that, a slow model
 * included, leaves the rules' answer as it was: the person always gets one of the two.
 *
 * Names leave as placeholders and come back here; the caller decides whether the turn's content may leave
 * at all (`mayTranslate`, the same gate a translated reply passes).
 */

export type RewordPurpose = "reword" | "confirm";

export type RewordOutcome = {
  text: string;
  by: "model" | "rules";
  attempts: number;
  rejected: ViolationKind[];
  /** Why the rules' answer stood, when it did. */
  kept?: "empty" | "short" | "too_long" | "no_answer" | "rejected" | "dropped_detail" | "too_slow";
};

/**
 * A person is waiting: past this, the rules' answer is said (owner, 2026-12-10: "make the performance fast").
 * A reword on the fast tier takes 1 to 2 s; one that has not come back in 3 s is not worth the wait.
 */
export const REWORD_BUDGET_MS = 3_000;
/**
 * The balance (owner, 2026-12-10: "a balanced use of AI and rule based replies"): a short reply ("Kunal is Asmi's
 * father", one event) is as clear in the rules' words and comes about 2 s sooner, so only a longer one, a summary or
 * a busy day where the model's wording helps, is said again by the model.
 */
export const REWORD_MIN_LINES = 4;
/** With "Every reply in the AI's words" on (phase 4), the household chose the model's words over speed: a longer wait. */
export const REWORD_FULL_BUDGET_MS = 6_000;

/** Whether the rules' reply is long enough for the model's wording to be worth the wait. */
export function worthRewording(text: string): boolean {
  return text.split(/\n+/).filter((line) => line.trim()).length >= REWORD_MIN_LINES;
}
/** Lines past this are a list better said as it is. */
export const REWORD_MAX_LINES = 40;

/** Amounts, clock times and links: what a reworded answer must still carry, every one. */
const KEPT_DETAIL = /₹\s?[\d,]+(?:\.\d+)?|\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b|\b\d{1,2}:\d{2}\b|\]\(\/[^)\s]*\)/gi;

export function keptDetails(original: string, reworded: string): string[] {
  const squash = (value: string) => value.toLowerCase().replace(/\s+/g, "").replace(/,/g, "");
  const said = squash(reworded);
  return [...new Set((original.match(KEPT_DETAIL) ?? []).map((detail) => detail.trim()))].filter((detail) => !said.includes(squash(detail)));
}

export async function rewordWithModel(input: {
  text: string;
  purpose: RewordPurpose;
  /** What the person said, in their own words (names are replaced here). */
  question: string;
  history: readonly ConversationTurn[];
  people: readonly Person[];
  compose: AnswerComposer;
  viewer: string;
  now: Date;
  timezone: string;
  budgetMs?: number;
}): Promise<RewordOutcome> {
  const rules = (kept: NonNullable<RewordOutcome["kept"]>, attempts = 0, rejected: ViolationKind[] = []): RewordOutcome => ({ text: input.text, by: "rules", attempts, rejected, kept });
  const lines = input.text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return rules("empty");
  if (lines.length > REWORD_MAX_LINES) return rules("too_long");

  const facts = lines.map((line, index) => ({ id: `F${index + 1}`, text: pseudonymiseText(line, input.people) }));
  const question = pseudonymiseText(input.question, input.people);
  const history = input.history.map((turn) => ({ ...turn, text: pseudonymiseText(turn.text, input.people) }));
  const localNow = describeLocalNow(input.now, input.timezone);

  const composing = composeGrounded({
    facts,
    compose: async (request) => {
      try {
        return await input.compose({ question, facts: request.facts, history, viewer: input.viewer, localNow, problems: request.problems, purpose: input.purpose });
      } catch {
        return null;
      }
    },
    validation: { question, history: history.map((turn) => turn.text), localNow, today: isoDay(input.now, input.timezone) },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const outcome = await Promise.race([
    composing,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), input.budgetMs ?? REWORD_BUDGET_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  if (!outcome) return rules("too_slow");

  const rejected = [...new Set(outcome.rejected.map((violation) => violation.kind))];
  if (outcome.status === "no_answer") return rules("no_answer", outcome.attempts, rejected);
  if (outcome.status !== "accepted" || outcome.draft.mode !== "answer") return rules("rejected", outcome.attempts, rejected);

  const text = isoDaysInWords(restoreNames(outcome.draft.text, placeholdersFor(input.people), input.people)).trim();
  if (!text || keptDetails(input.text, text).length > 0) return rules("dropped_detail", outcome.attempts, rejected);
  return { text, by: "model", attempts: outcome.attempts, rejected };
}
