import type { AnswerComposer, AnswerUsage } from "../ai/model-client";
import { minimiseContext, placeholdersFor, pseudonymiseText, restoreNames, type DataUsePolicy, type Person } from "../ai/privacy";
import { describeLocalNow } from "../context/format";
import { isoDay } from "../context/normalize";
import type { ContextDomain, HouseholdContextItem } from "../context/types";
import type { ConversationTurn } from "../conversation/engine";
import { answeredByArithmetic, answeringFacts, composeFromFacts, composeGrounded, factsForModel, heldForAdultsAnswer, unknownAnswer } from "./answer";
import { gateCandidates, groundFacts, type GroundedFact } from "./grounding";
import { deepReadTargets, mergeLiveItems, withinDeepReadBudget, type DeepReadRecord } from "./deep-read";
import { readBrainQuestion, type BrainReading } from "./question";
import { readingFromModel, saysNothing, withinReadBudget, type QuestionModelReading, type QuestionReader, type ReadingRefusal } from "./question-model";
import { checkedWords } from "./reply-stream";
import { isoDaysInWords } from "./say";
import type { ViolationKind } from "./validate";

/**
 * One HomeBrain answer, end to end (Wave 2 §5's pipeline):
 *
 *   question → intent, entity, time and domain hints (`question.ts`)
 *            → Wave 1 retrieval, ranking, cross-domain connection (`grounding.ts`)
 *            → privacy filtering: the viewer's own snapshot, then the consent gate
 *            → evidence selection: only relevant, permitted facts, pseudonymised
 *            → grounded model prompt → model draft
 *            → grounding validation, one tighter regeneration (`answer.ts`, `validate.ts`)
 *            → response: the validated draft, else a deterministic answer from
 *              the same facts, else an honest "not on record"
 *
 * Pure apart from the `compose` call, and every failure of that call — no
 * provider, no consent, an outage, a refusal, an answer that would not
 * validate — lands on the deterministic path. Nothing here writes: a
 * question never changes the household (§11, §12).
 */

export type HomeBrainTurn = {
  /** What the member asked, in their own words. */
  question: string;
  /** The same question as it may leave the household — minimised and pseudonymised by the caller's gate. */
  sentQuestion: string;
  /** The member's previous question in this conversation, for a follow-up. */
  previousQuestion: string | null;
  /** Earlier turns as they may leave the household. */
  sentHistory: readonly ConversationTurn[];
  /** Every fact this viewer may see — the context engine's viewer-filtered snapshot. */
  items: readonly HouseholdContextItem[];
  viewer: { memberId: string; roleLabel: string; guardianOf?: readonly string[] };
  timezone: string;
  now: Date;
  /** The household's data-use policy and people, for the consent gate. */
  policy: DataUsePolicy;
  people: readonly Person[];
  /** The model, when the household has one and has agreed to use it. Null answers deterministically. */
  compose: AnswerComposer | null;
  /**
   * The household's model for reading the question (owner, 2026-12-09: AI
   * first). Absent or null — no key, or the data-use policy says no — the
   * rules read it, as they do when the model fails or is slow.
   */
  readQuestion?: QuestionReader | null;
  /** Most facts that may go in one answer. */
  factBudget: number;
  /** The asker's own upcoming appointments they may not read (a child's): a count, never a detail. */
  heldForAdults?: number;
  /**
   * A live read of these domains through the asker's own session (HomeBrain
   * 4.0 §3.7): run once, before "nothing on record", when the question
   * named something. Absent, HomeBrain answers from `items` alone, as before.
   */
  deepRead?: (domains: ContextDomain[]) => Promise<readonly HouseholdContextItem[]>;
  /** The person asked HomeBrain to look again ("can you check the database?"). */
  deeper?: boolean;
  /**
   * Records close in meaning to the question (HomeBrain Sleep), started by the
   * caller alongside its other reads and awaited only here; it must already
   * be bounded by a short timeout. Absent or empty, retrieval is by words.
   */
  semantic?: Promise<ReadonlyMap<string, number>>;
  /**
   * The answer as it is written (14-057): the whole reply so far, finished
   * sentences only, each already validated (`reply-stream.ts`), names in place.
   * What this function returns is still the answer, and replaces it.
   */
  onWords?: (text: string) => void;
  /** The question's reading, when the caller started it before the household's records were in hand (`startReading`). */
  reading?: Promise<StartedReading>;
};

export type StartedReading = { model: QuestionModelReading | null; ms: number };

/**
 * Has the model read the question. It needs the words and who lives in the
 * home, never the records, so a caller still waiting for those starts it
 * first (14-057): one after the other, the wait for the records was added to
 * every answer.
 */
export async function startReading(turn: Pick<HomeBrainTurn, "readQuestion" | "people" | "sentQuestion" | "sentHistory" | "now" | "timezone" | "viewer">): Promise<StartedReading> {
  const started = Date.now();
  const model = turn.readQuestion ? await withinReadBudget(readWithModel(turn, turn.readQuestion)) : null;
  return { model, ms: Date.now() - started };
}

export type HomeBrainAnswer = {
  /** Null when the question was about the whole home and nothing specific answers it: the caller's own summary is better. */
  text: string | null;
  mode: "answer" | "clarify" | "unknown";
  source: "model" | "model_regenerated" | "deterministic" | "not_on_record" | "clarify" | "none";
  /** How many facts left the household in the last draft request. */
  factsSent: number;
  /** Model drafts attempted, and what validation refused. Codes only — never content. */
  validation: { attempts: number; rejected: ViolationKind[] };
  reading: BrainReading;
  /** Who read the question, how long the model took and what of its reading was refused. Codes and numbers only. */
  questionRead?: { by: "model" | "rules"; ms: number; refused: ReadingRefusal[] };
  facts: GroundedFact[];
  /** The deeper look, when one ran (§3.7): for `homebrain_misses` and the store repair. */
  deepRead?: DeepReadRecord;
  /**
   * Where this answer's time went (HomeBrain 4.0 §3.6): choosing the facts,
   * and when the model's first token arrived (epoch ms; null without a
   * streamed model call). Usage is tokens, cached and not, summed over the
   * drafts. Numbers only.
   */
  timings?: { retrieveMs: number; firstTokenAt: number | null; usage?: AnswerUsage };
};

/**
 * One answer, and — when it would be "nothing on record" about something the
 * question named, or the person asked to look again — one deeper look first
 * (HomeBrain 4.0 §3.7): the named parts of the home read again live, merged
 * over the stored facts, and the question answered once more.
 */
export async function answerWithHomeBrain(turn: HomeBrainTurn): Promise<HomeBrainAnswer> {
  // The model reads the question once; a deeper look answers again from the same reading.
  const read = await (turn.reading ?? startReading(turn));
  // Asked to look again, the first answer is not the last word, so it is not shown as it comes.
  const first = await answerOnce(turn.deeper ? { ...turn, onWords: undefined } : turn, read);
  const missed = first.mode === "unknown" || first.source === "not_on_record";
  if (!turn.deepRead || !(missed || turn.deeper) || first.mode === "clarify") return first;

  const domains = deepReadTargets(first.reading, turn.items);
  if (domains.length === 0) return first;
  const started = Date.now();
  const live = await withinDeepReadBudget(turn.deepRead(domains));
  const latencyMs = Date.now() - started;
  const trigger: DeepReadRecord["trigger"] = turn.deeper ? "asked_to_look" : first.mode === "unknown" ? "unknown" : "not_on_record";
  if (!live || live.length === 0) return { ...first, deepRead: { domains, trigger, found: false, latencyMs } };

  const merged = mergeLiveItems(turn.items, live);
  const found = merged.added + merged.changed > 0;
  if (!found && !turn.deeper) return { ...first, deepRead: { domains, trigger, found, latencyMs } };
  const second = await answerOnce({ ...turn, items: merged.items, onWords: undefined }, read);
  // The second answer stands when it found something to say; otherwise the
  // honest first one does — and says it looked.
  const answer = second.mode === "answer" && second.text ? second : { ...first, text: first.text ? lookedEverywhere(first.text) : first.text };
  return { ...answer, deepRead: { domains, trigger, found, latencyMs } };
}

/** "Not on record", said after a deeper look: it looked, rather than guessed. */
function lookedEverywhere(text: string): string {
  return text.replace(/^WonderHome does not have anything on record about that/, "I looked through everything WonderHome has, and there is nothing on record about that");
}

/** A fact an answer to this question may rest on: an insight, a profile, or one from the part of the home it asks about (or one connected to it). */
function founding(fact: GroundedFact, reading: { focus: ReadonlySet<string>; connected: ReadonlySet<string> }): boolean {
  return fact.domain === "insight" || fact.domain === "profile" || (fact.domain !== "conflict" && (reading.focus.has(fact.domain) || reading.connected.has(fact.domain)));
}

/**
 * Whether a fact is about what the question asks. Once a model has found no answer in the facts, being from the same
 * part of the home is not enough: "is there anything else he can't eat?" had the week's groceries read out (paid run,
 * 2026-12-25). Only what the question names is, or the family itself when it asks about the family.
 */
function onThePoint(fact: GroundedFact, reading: Pick<BrainReading, "aboutFamily">): boolean {
  return reading.aboutFamily || fact.reasons.includes("named in the question");
}

/** A helper or a child sees part of the home: "not on record" would tell them the home has no bills, when it is that they can't see them. */
function onlySomeSee(turn: Pick<HomeBrainTurn, "viewer" | "people">): boolean {
  const type = turn.people.find((person) => person.id === turn.viewer.memberId)?.memberType;
  return type === "helper" || type === "child";
}

/** "What's going on?", "anything I should know?": asked for the whole home, so its list is the answer. */
const ASKS_FOR_A_ROUND_UP = /\b(?:going on|happening|what(?:'|’)?s (?:up|new|pending|left)|anything (?:else|important|urgent|i should|for me|pending)|needs? (?:me|us|attention|doing)|should (?:i|we) (?:know|do|worry)|catch me up|summar(?:y|ise|ize)|overview|round[- ]?up|to[- ]?dos?)\b/i;

/** What the household's model makes of the question, sent as the answer will be: minimised, names as placeholders. */
function readWithModel(turn: Parameters<typeof startReading>[0], reader: QuestionReader): Promise<QuestionModelReading | null> {
  const pseudonyms = placeholdersFor(turn.people);
  return reader({
    question: pseudonymiseText(turn.sentQuestion, turn.people),
    history: turn.sentHistory.map((entry) => ({ ...entry, text: pseudonymiseText(entry.text, turn.people) })),
    localNow: describeLocalNow(turn.now, turn.timezone),
    today: isoDay(turn.now, turn.timezone),
    viewer: turn.viewer.roleLabel,
    people: turn.people.map((person) => `${pseudonyms[person.id]} (${person.memberType})`),
  });
}

/** The question's reading: the model's, checked, when it gave one; otherwise the rules'. */
function readQuestionFor(turn: HomeBrainTurn, model: QuestionModelReading | null): { reading: BrainReading; refused: ReadingRefusal[] } {
  const options = {
    viewerMemberId: turn.viewer.memberId,
    timezone: turn.timezone,
    now: turn.now,
    previousQuestion: turn.previousQuestion,
    guardianOf: turn.viewer.guardianOf ?? [],
  };
  if (!model || saysNothing(model)) return { reading: readBrainQuestion(turn.question, turn.items, options), refused: [] };
  const shownText = [turn.sentQuestion, ...turn.sentHistory.map((entry) => entry.text)].map((text) => pseudonymiseText(text, turn.people)).join(" ");
  return readingFromModel(turn.question, turn.items, model, { ...options, people: turn.people, pseudonyms: placeholdersFor(turn.people), shownText });
}

async function answerOnce(turn: HomeBrainTurn, read: { model: QuestionModelReading | null; ms: number } = { model: null, ms: 0 }): Promise<HomeBrainAnswer> {
  const { reading, refused } = readQuestionFor(turn, read.model);
  const questionRead = { by: reading.readBy ?? "rules", ms: read.ms, refused };
  const base = { reading, questionRead, facts: [] as GroundedFact[], factsSent: 0, validation: { attempts: 0, rejected: [] as ViolationKind[] } };

  // A person who cannot be resolved is asked about, never guessed (§17: ambiguity creates focused clarification).
  if (reading.clarification) return { ...base, text: reading.clarification, mode: "clarify", source: "clarify" };

  // A child asking about their own appointment is told it is there and that
  // the adults can see it — no model, no detail, nothing else to ground.
  const held = heldForAdultsAnswer(reading, turn.viewer.memberId, turn.heldForAdults ?? 0);
  if (held) return { ...base, text: held, mode: "answer", source: "deterministic" };

  const semantic = turn.semantic ? await turn.semantic.catch(() => undefined) : undefined;
  const groundingStarted = performance.now();
  const facts = groundFacts(turn.items, reading, { timezone: turn.timezone, today: isoDay(turn.now, turn.timezone), semantic });
  const timings: NonNullable<HomeBrainAnswer["timings"]> = { retrieveMs: Math.round(performance.now() - groundingStarted), firstTokenAt: null };
  const validation = { attempts: 0, rejected: [] as ViolationKind[] };
  let factsSent = 0;
  let saidUnknown = false;
  let noReply = false;

  if (turn.compose) {
    const minimised = minimiseContext(gateCandidates(factsForModel(facts, reading)), { policy: { ...turn.policy, maxItems: Math.max(turn.policy.maxItems, turn.factBudget) }, people: turn.people });
    const sent = minimised.included.map((entry) => ({ id: entry.id, text: entry.text }));
    // A fact that answers the question but may not leave (a child's, a
    // bill's, under the household's data-use policy) means a model can only
    // give part of the answer — or, as a real one did, say "I do not have any
    // information about Asmi" while WonderHome has it. A specific question
    // whose answer was withheld is answered from the facts themselves.
    const sentIds = new Set(sent.map((fact) => fact.id));
    const answering = answeringFacts(facts, reading);
    // A broad question about a day counts too: "what is happening on
    // Saturday?" whose only answer is a child's Sports Day was answered
    // "nothing is scheduled" by a real model never shown it (live E2E-001,
    // 23 Sep 2026). A broad question with no day ("what time is the
    // meeting?") keeps the model, which answers from what it may see.
    const withheld = (!reading.broad || reading.time !== null) && answering.some((fact) => !sentIds.has(fact.contextId));
    // A specific question nothing the model may see could answer is
    // WonderHome's own "nothing on record": every answer a model gave would be
    // unfounded (below) and every "unknown" is replaced anyway, so it is not
    // asked. Asked anyway, a real one (Anthropic, live eval 2026-10-25, HB-03:
    // a helper asking about an adult's withheld appointment) invented an
    // action or a name in 4 runs of 8, each refused by the validator.
    const nothingToGoOn = !reading.broad && reading.focus.size > 0 && answering.length === 0 && !facts.some((fact) => sentIds.has(fact.contextId) && founding(fact, reading));
    if (sent.length > 0 && !withheld && !nothingToGoOn && !answeredByArithmetic(answering)) {
      const compose = turn.compose;
      const localNow = describeLocalNow(turn.now, turn.timezone);
      // The question goes out with the same placeholders as the facts, whoever
      // the caller is. Asked "what does Asmi have tomorrow?" beside facts about
      // "Child A", a real model (Anthropic, 21 Oct 2026) said it had nobody
      // called Asmi — and the name had left the household besides.
      const question = pseudonymiseText(turn.sentQuestion, turn.people);
      const history = turn.sentHistory.map((entry) => ({ ...entry, text: pseudonymiseText(entry.text, turn.people) }));
      let lastRequestSize = sent.length;
      const checks = {
        question,
        history: history.map((entry) => entry.text),
        localNow,
        today: isoDay(turn.now, turn.timezone),
        inferences: facts.filter((fact) => fact.domain === "insight").map((fact) => fact.contextId),
      };
      // An answer to a question about one part of the home (dinner, a bill)
      // that rests on no fact from that part — only the household's name, its
      // people — is an answer nothing on record supports, however plainly it
      // is worded.
      const isUnfounded = (usedFacts: readonly string[]) =>
        !reading.broad && reading.focus.size > 0 && answering.length === 0 && !facts.some((fact) => usedFacts.includes(fact.contextId) && founding(fact, reading));
      // A day is said as a day ("Sat 10 Oct"), never as the ISO the facts carry for the model (say.ts).
      const inTheirWords = (text: string) => isoDaysInWords(restoreNames(text, minimised.pseudonyms, turn.people));
      const onWords = turn.onWords;
      const listen = onWords
        ? checkedWords({ validation: { ...checks, facts: sent }, mayAnswer: (usedFacts) => !isUnfounded(usedFacts), show: (text) => onWords(inTheirWords(text)) })
        : undefined;
      const outcome = await composeGrounded({
        facts: sent,
        compose: async (request) => {
          lastRequestSize = request.facts.length;
          // A composer that throws — a timeout, an outage it did not catch
          // itself — is a model with no answer, never an error the person sees.
          try {
            return await compose({
              question,
              facts: request.facts,
              history,
              viewer: turn.viewer.roleLabel,
              localNow,
              problems: request.problems,
              goal: reading.goal,
              // Only the first draft is shown as it comes: a second is written because the first was refused.
              ...(listen && request.problems.length === 0 ? { onDraft: listen } : {}),
              onFirstToken: () => {
                timings.firstTokenAt ??= Date.now();
              },
              onUsage: (usage) => {
                const sum = timings.usage ?? { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
                timings.usage = { input: sum.input + usage.input, cacheRead: sum.cacheRead + usage.cacheRead, cacheWrite: sum.cacheWrite + usage.cacheWrite, output: sum.output + usage.output };
              },
            });
          } catch {
            return null;
          }
        },
        validation: checks,
      });
      validation.attempts = outcome.attempts;
      validation.rejected = [...new Set(outcome.rejected.map((violation) => violation.kind))];
      factsSent = lastRequestSize;

      // "Not on record" from a model is not the last word when the record
      // plainly has the answer, and neither is an unfounded answer.
      const unfounded = outcome.status === "accepted" && outcome.draft.mode === "answer" && isUnfounded(outcome.draft.usedFacts);
      if (unfounded) validation.rejected = [...new Set([...validation.rejected, "unfounded_answer" as const])];
      // "Nothing on record" is WonderHome's to say, in its own words. A real
      // model (Anthropic, 21 Oct 2026), asked by a helper about school fees she
      // may not see, wrote "**School fees** — nothing recorded" with links to
      // Bills: the question's own words, dressed as a record, pointing at a
      // screen she cannot open. A model's "unknown" is never shown as written.
      noReply = outcome.status === "no_answer";
      saidUnknown = outcome.status === "accepted" && outcome.draft.mode === "unknown";
      if (outcome.status === "accepted" && !unfounded && outcome.draft.mode !== "unknown") {
        return {
          reading,
          questionRead,
          facts,
          factsSent,
          validation,
          timings,
          text: inTheirWords(outcome.draft.text),
          mode: outcome.draft.mode,
          source: outcome.attempts > 1 ? "model_regenerated" : "model",
        };
      }
    }
  }

  // No model, or none whose answer could be stood behind: the facts themselves.
  // Where the model found nothing and all there is only touches what was asked, "nothing on record" is the truth:
  // "And Paati?" after Thatha's appointment was answered with her temple visit (live eval 2026-12-24, HT-66). A question
  // about a day keeps what falls on it.
  // A question about no part of the home it knows ("by when is the consent form due?") had the week's bills and the milk
  // read out (paid run, 2026-12-25): there, only a fact the question names is on the point. "What's going on?" keeps its list.
  // Two drafts that could not be stood behind leave the same thing: nothing here answers it.
  const noAnswerFound = saidUnknown || (validation.attempts > 1 && validation.rejected.length > 0);
  const besideThePoint = noAnswerFound && reading.time === null && !ASKS_FOR_A_ROUND_UP.test(turn.question) && !answeringFacts(facts, reading).some((fact) => onThePoint(fact, reading));
  const deterministic = besideThePoint ? null : composeFromFacts(facts, reading);
  // The model gave nothing back, and no rule knows what the question is about: asked again is better than a list of something else.
  if (noReply && reading.focus.size === 0 && reading.time === null && !reading.broad && !reading.aboutFamily && !ASKS_FOR_A_ROUND_UP.test(turn.question) && !answeringFacts(facts, reading).some((fact) => onThePoint(fact, reading))) {
    return { reading, questionRead, facts, factsSent, validation, timings, text: "I couldn't work that out just now. Please ask me again in a moment.", mode: "unknown", source: "none" };
  }
  if (deterministic) return { reading, questionRead, facts, factsSent, validation, timings, text: deterministic, mode: "answer", source: "deterministic" };
  if ((reading.broad && !besideThePoint) || (ASKS_FOR_A_ROUND_UP.test(turn.question) && reading.focus.size === 0 && reading.people.length === 0 && reading.time === null)) return { reading, questionRead, facts, factsSent, validation, timings, text: null, mode: "answer", source: "none" };
  return { reading, questionRead, facts, factsSent, validation, timings, text: unknownAnswer(reading, onlySomeSee(turn)), mode: "unknown", source: "not_on_record" };
}
