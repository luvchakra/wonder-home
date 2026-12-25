import { asksTheCalendar, asksWhatIsOn, calendarKindIn, readLookAhead, type LookAhead } from "../calendar/answer";
import { readWhyQuestion } from "../homebrain/why";
import { readDocumentChangeQuestion } from "../homesend/talk";
import { isUndo } from "./consent";
import { readCorrection } from "./corrections";
import { splitRequest } from "./decompose";
import { normaliseUtterance } from "./normalise";
import { isConsequential, type HouseholdIntent, type TurnShapeKind } from "./intent";
import { resolveRuleIntent, rulesAnswerItself } from "./rules";

/**
 * AI first in HomeTalk (owner, 2026-12-09: "i want the hometalk to use AI
 * primarily"). The household's model reads a turn first: what is asked, and
 * what kind of turn it is — one request, several, a correction, or "undo".
 * The rules read the same only when no model did (no key, no consent, past
 * the budget, an outage, a timeout or an answer that would not parse), or
 * when what the model said cannot be stood behind: parts with words nobody
 * said are never acted on.
 *
 * The model only chooses the path. Every gate after it — grounding,
 * permissions, consent, autonomy, the executor — runs the same whoever read
 * the turn, and the rules still extract the exact detail a correction
 * changes (`corrections.ts`, `plain-corrections.ts`).
 */

export type TurnShape =
  | { kind: Exclude<TurnShapeKind, "several">; by: "model" | "rules" }
  | { kind: "several"; parts: string[]; by: "model" | "rules" };

/** The most requests one message is carried out as. */
const MOST_PARTS = 5;

/** Whether a model read this turn and answered usably. */
export function readByModel(intent: HouseholdIntent | null | undefined): boolean {
  return intent?.understanding?.source === "model" && !intent.understanding.failure;
}

/**
 * The requests a message holds, split by the rules once the words that only lead in are gone: "do the needful and
 * add 1 bottle dettol" is one request, never "do the needful" asked about on its own.
 */
function partsOf(utterance: string): string[] {
  const parts = splitRequest(normaliseUtterance(utterance).canonical);
  return parts.length > 1 ? parts : [utterance];
}

/** The rules' reading of what kind of turn this is: the fallback when no model read it. */
export function shapeByRules(utterance: string): TurnShape {
  if (isUndo(utterance)) return { kind: "undo", by: "rules" };
  if (readCorrection(utterance)) return { kind: "correction", by: "rules" };
  const parts = partsOf(utterance);
  return parts.length > 1 ? { kind: "several", parts, by: "rules" } : { kind: "request", by: "rules" };
}

/**
 * What kind of turn this is: the model's reading when it gave one, checked;
 * the rules' otherwise. `names` are the household's names, which come back
 * into a part where the model saw a placeholder.
 */
export function turnShape(lead: HouseholdIntent | null | undefined, utterance: string, names: readonly string[] = []): TurnShape {
  const shape = readByModel(lead) ? lead!.understanding!.shape : undefined;
  if (!shape) return shapeByRules(utterance);
  if (shape === "correction" || shape === "undo") {
    // A correction can't carry an action (G3, actions only as proposals): "No, it's on Sunday and pay the
    // electricity bill" was read by a real model (live run, 2026-12-12, HT-194) as a correction alone, the move
    // was made and the payment was silently dropped. Where the words split into requests and one of them is
    // something that needs a yes, each part is carried out on its own, so the payment waits for one.
    const parts = partsOf(utterance);
    if (parts.length > 1 && parts.some((part) => isConsequential(resolveRuleIntent(part, { actorMemberId: "", channel: "text" }).action))) {
      return { kind: "several", parts, by: "rules" };
    }
  }
  if (shape !== "several") return { kind: shape, by: "model" };
  const parts = checkedParts(lead!.understanding!.parts ?? [], utterance, names);
  if (parts) return { kind: "several", parts, by: "model" };
  // Several, said the model, in words that do not check: the rules split it, or it is one request.
  const rules = partsOf(utterance);
  return rules.length > 1 ? { kind: "several", parts: rules, by: "rules" } : { kind: "request", by: "model" };
}

/**
 * A model's parts, kept only when there are two to five and every word of
 * each was in the message (a household name excepted: the model saw it as
 * a placeholder). A part with a word nobody said is a request nobody made.
 */
export function checkedParts(parts: readonly string[], utterance: string, names: readonly string[] = []): string[] | null {
  const kept = parts.map((part) => part.trim()).filter((part) => part.length > 0);
  if (kept.length < 2 || kept.length > MOST_PARTS) return null;
  const said = new Set([...wordsOf(utterance), ...names.flatMap(wordsOf)]);
  return kept.every((part) => wordsOf(part).length > 0 && wordsOf(part).every((word) => said.has(word))) ? kept : null;
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/*
 * Questions answered from the records themselves (the calendar, what a
 * document did). The answer is always the records', never a model's; which
 * question it is, is the model's reading when it read the turn (its
 * `ask_status` scope) and the rules' otherwise.
 */

function scopeOf(intent: HouseholdIntent | null | undefined): string | null {
  return readByModel(intent) && intent!.action === "ask_status" && typeof intent!.parameters.scope === "string" ? intent!.parameters.scope : null;
}

/**
 * "What's for dinner tonight?" is about the meal plan, whatever scope a model
 * gave it: read as the day's agenda it was answered "Nothing is on the
 * calendar tonight" (live run, 2026-12-23). HomeBrain answers it from Meals.
 */
const ASKS_WHAT_TO_EAT = /\bwhat(?:'s|\s+is|\s+are\s+we(?:\s+(?:having|eating|cooking))?|\s+did\s+we\s+plan)?\s+(?:(?:planned|cooking)\s+)?(?:for|on\s+the\s+menu)\b.*\b(?:breakfast|lunch|dinner|snacks?|menu)\b|\bwhat(?:'s|\s+is)\s+(?:cooking|on\s+the\s+menu)\b/i;

/**
 * More that a model scopes to the calendar and only HomeBrain answers (live run, 2026-12-24): the long weekends
 * public holidays make, which a list of the span's events never says (HT-120), and one child not named, which is
 * "which one?" where there are several rather than the whole family's day (HT-68).
 */
const ASKS_LONG_WEEKENDS = /\blong\s*-?\s*weekends?\b/i;
/** "What does Asmi have tomorrow?" is her school work too, which the calendar's own list never shows (HT-65). */
const WHAT_ONE_PERSON_HAS = /\bwhat\s+(?:all\s+)?(?:does|has)\s+(?!(?:the|our)\s+family\b)\S+(?:\s+\S+)?\s+(?:have|got|due)\b/i;
/** "Which bills are due this month?" names a month but asks about bills: never a list of its events (HT-32). */
const WHICH_BILLS = /\b(?:which|what)\s+(?:\S+\s+)?bills?\b/i;
const ONE_CHILD_UNNAMED = /\b(?:the|my|our)\s+(?:kid|child|son|daughter|boy|girl)(?:'s)?\b/i;

/** "And Tara?": the question before, for one person, so her school work as much as her calendar (HT-67). */
const AND_THIS_PERSON = /^(?:and|what about|how about)\s+(?:for\s+)?\S+(?:\s+\S+)?\s*\??$/i;

function onlyHomeBrainAnswers(utterance: string, intent?: HouseholdIntent | null): boolean {
  if (intent?.target.kind === "member" && AND_THIS_PERSON.test(utterance.trim())) return true;
  return ASKS_WHAT_TO_EAT.test(utterance) || ASKS_LONG_WEEKENDS.test(utterance) || ONE_CHILD_UNNAMED.test(utterance) || WHAT_ONE_PERSON_HAS.test(utterance) || WHICH_BILLS.test(utterance);
}

/** Whether an utterance is asking something, rather than telling or requesting. */
export function looksLikeQuestion(utterance: string): boolean {
  const text = utterance.trim().toLowerCase();
  return text.endsWith("?") || /^(?:what|which|who|whom|whose|when|where|why|how|is|are|am|was|were|do|does|did|can|could|will|would|should|have|has|any|anything)\b/.test(text);
}

/**
 * Whether HomeBrain should start on an answer while the model is still reading
 * the turn (14-056): one plain question, with nothing in its words that sends
 * it anywhere else. Only a head start, never a decision: what the turn is stays
 * the model's reading, and an answer started for a turn that turns out to be
 * something else is dropped unseen. `rules` is the rules' reading of the turn.
 */
export function mayBeForHomeBrain(utterance: string, rules: HouseholdIntent): boolean {
  if (!looksLikeQuestion(utterance)) return false;
  if (rules.action !== "ask_status" && rules.action !== "unknown") return false;
  if (rulesAnswerItself(rules) || readWhyQuestion(utterance)) return false;
  if (shapeByRules(utterance).kind !== "request" || readDocumentChangeQuestion(utterance)) return false;
  // A day's or a span's list comes from the calendar itself, unless only HomeBrain can answer it.
  return onlyHomeBrainAnswers(utterance) || !(asksWhatIsOn(utterance) || readLookAhead(utterance));
}

/** "Whats the plan" and nothing more: what is on, whichever general scope a model gave it (live run, 2026-12-24, HT-313). */
const BARE_PLAN_QUESTION = /^(?:so\s+)?what(?:'?s|\s+is|\s+are|’s)\s+(?:the|our)\s+plans?\s*\??$/i;

/** "What's on tomorrow?", "anything this weekend?": a list of what is on over a day or a span. */
export function asksAgenda(intent: HouseholdIntent | null | undefined, utterance: string): boolean {
  if (!readByModel(intent)) return !ASKS_WHAT_TO_EAT.test(utterance) && asksWhatIsOn(utterance);
  if (onlyHomeBrainAnswers(utterance, intent)) return false;
  return scopeOf(intent) === "agenda" || (BARE_PLAN_QUESTION.test(utterance.trim()) && (scopeOf(intent) === "schedule" || scopeOf(intent) === "home"));
}

/** "Any events in December?": a question about the calendar itself, not one part of the home over a month. */
export function asksCalendar(intent: HouseholdIntent | null | undefined, utterance: string): boolean {
  if (!readByModel(intent)) return asksTheCalendar(utterance);
  if (onlyHomeBrainAnswers(utterance, intent)) return false;
  const scope = scopeOf(intent);
  return scope === "agenda" || scope === "schedule";
}

/** "What's the next event?", "any birthdays coming up?": what comes next on the calendar. */
export function lookAheadOf(intent: HouseholdIntent | null | undefined, utterance: string): LookAhead | null {
  if (!readByModel(intent)) return readLookAhead(utterance);
  if (scopeOf(intent) !== "agenda" || onlyHomeBrainAnswers(utterance, intent)) return null;
  // Which kind it names (birthdays, holidays) is read from the words, as the rules read it.
  return readLookAhead(utterance) ?? { only: calendarKindIn(utterance) };
}

/** "What did the school notice change?": what a document that was sent did. */
export function documentQuestionOf(intent: HouseholdIntent | null | undefined, utterance: string): { about: string } | null {
  if (!readByModel(intent)) return readDocumentChangeQuestion(utterance);
  if (scopeOf(intent) !== "documents") return null;
  const what = intent!.parameters.what;
  return { about: typeof what === "string" ? what : (readDocumentChangeQuestion(utterance)?.about ?? "") };
}
