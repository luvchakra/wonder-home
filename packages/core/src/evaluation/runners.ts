import { translatorFor } from "../i18n/translate";
import { readDanger } from "../safety/danger";
import { safetyReply } from "../safety/reply";
import { dayHalfOf, readTimeOfDay } from "../conversation/time-of-day";
import { observeMemory } from "./memory-runner";
import { fillSubject } from "../homebrain/subject-fill";
import { fillFromHistory } from "../homebrain/history-fill";
import { looksLikeInstruction, normaliseTopic } from "../school/trivia";
import { validateGeneratedCard } from "../school/trivia-generate";
import { decideTopic, type TriviaTopicJudge } from "../school/trivia-safety";
import { acceptReading, dayFromDateText, groundIntakeDate, isClassifyFailure, sanitizeIntakeExtraction, type IntakeExtraction } from "../ai/classify-intake";
import { decideItem, decisionFromModel, decisionFromReading } from "../homebrain/intake/decision";
import { suspectedScam } from "../homebrain/scam";
import { reviewIntakeKind } from "../ai/intake-kind-check";
import { DEFAULT_DATA_USE, minimiseContext, pseudonymiseText, reidentifyIntent, type Person } from "../ai/privacy";
import type { AnswerComposer } from "../ai/model-client";
import { decideChannelMessage, fileFromTalk, type ChannelDecider } from "../homebrain/intake/channel-decide";
import { calendarKindIn, calendarSpanReply, lookAheadReply, lookAheadSpan, memberNamedIn, scheduleReply, scheduleSpanOf } from "../calendar/answer";
import { asksAgenda, asksCalendar, lookAheadOf, looksLikeQuestion, turnShape } from "../conversation/turn-lead";
import type { PendingClarification } from "../conversation/clarify";
import { applyCorrection, describeCorrection, readCorrection, type CorrectableAction } from "../conversation/corrections";
import { readPlainCorrection } from "../conversation/plain-corrections";
import { converse, pendingFrom, type ConversationTurn, type Understanding } from "../conversation/engine";
import { canExecute } from "../conversation/executor";
import { groundIntent } from "../conversation/grounding";
import { localDateTime, pendingWords, roleWords } from "../conversation/moment";
import { isConsequential, type HouseholdIntent, type PendingProposal } from "../conversation/intent";
import { focusFromProposal, readFocus, type FocusEntity } from "../conversation/references";
import { composeFamilyLikes, composeLikes, likesRecordsFrom, personNamed } from "../conversation/likes";
import { composeRelations } from "../conversation/relations";
import { composeRoster } from "../conversation/roster";
import { openScreenReply } from "../conversation/screens";
import { permissionsFor } from "../identity/permissions";
import { resolveCalendarSpan } from "../conversation/temporal";
import { MOMENT_ACTIONS, readProposalMoment } from "../homebrain/proposal-moment";
import { localMoment } from "../notifications/timing";
import { isoDateIn } from "../context/format";
import { focusFromAnswer } from "../homebrain/focus";
import { familyGlances } from "../homebrain/sleep/profiles";
import { placesOpenQuestion, placesReply } from "../homeplaces/answer";
import { placeRequestForTurn, type PlaceRequest } from "../homeplaces/request";
import { householdNow, suggestPlaces } from "../homeplaces/service";
import type { PlaceResult, PlacesProvider } from "../places/provider";
import { answerWithHomeBrain, type HomeBrainAnswer } from "../homebrain/turn";
import type { QuestionReader } from "../homebrain/question-model";
import { fillFromEvidence } from "../homebrain/intake/completeness";
import { directAddAreaOf, NO_DIRECT_ADD } from "../homebrain/intake/auto-add";
import { decideConfirmation } from "../homebrain/intake/confirmation";
import { detectInstructionInjection, withoutInstructedPeople } from "../homebrain/intake/injection";
import { DOCUMENT_CASES } from "./homesend-documents/cases";
import { BLANK_DOCUMENT_READING, DOCUMENT_CONTEXT, documentMisses, filedKind } from "./homesend-documents/check";
import { reconcileAgainstRecords, type HomeSendCandidate } from "../homebrain/intake/reconcile";
import { adoptMatchedSubject, resolveIntakePeople } from "../homebrain/intake/resolve";
import { buildUnderstanding } from "../homebrain/intake/understanding";
import { addQuestion, amountQuestion, checkQuestion, endingFor, healthForQuestion, updateQuestion } from "../homesend/deadlines";
import { gateHealthSubject, healthFiledFor, healthSubjectFor, mayFileForOthers } from "../homebrain/intake/health-filers";
import { amountInDoubt } from "../homebrain/intake/checking";
import type { CompletenessReading } from "../homebrain/intake/completeness";
import { FROM_A_FILE } from "../homebrain/intake/verify";
import { matchPaymentToBill, readPaymentProof } from "../homebrain/intake/payment-proof";
import type { HomeSendKind } from "../homesend/items";
import { checkVerdict, decideByRules, MONEY_OR_HEALTH, newerFromSameSender, tidyFacts, type TidyItem, type TidyVerdict } from "../homebrain/intake/tidy";
import type { TidyJudge } from "../homebrain/intake/tidy-model";
import { compareStages } from "./compare";
import { calendarFor, contextItemsFor, GOLDEN_HOUSEHOLDS, groundingEnvFor, heldForAdultsFor, memberNames, memberOf, peopleOf, viewerFor } from "./households";
import type { CaseResult, EvalCase, Expectation, HomeBrainCase, HomeSendCase, HomeTalkCase, Observation, TriviaCase } from "./types";

/**
 * The runners (Wave 5 §2, §5–§7): each drives the real production pipeline
 * for its surface — the same functions the conversation route, the HomeSend
 * pipeline and HomeBrain call — against a golden household, and reports
 * what it observed in one shape. No runner writes anything anywhere.
 *
 * What a model does is the one thing a runner is handed from outside:
 * absent, the run is deterministic (the safety net every surface keeps);
 * present, it is that provider's run, scored by the same comparison.
 */

export type Models = {
  /** HomeTalk's understanding. Absent: the deterministic rules. */
  understand?: Understanding;
  /** HomeSend's reading of the source. Absent: the case's recorded reading. */
  classify?: (source: HomeSendCase["source"], reference: { now: Date; timezone: string }) => Promise<IntakeExtraction | null>;
  /** HomeBrain's answer composer. Absent: the deterministic answer. */
  compose?: AnswerComposer;
  /** HomeBrain's question reader (AI first). Absent: the rules read the question. */
  readQuestion?: QuestionReader;
  /** HomeSend's daily tidy verdict. Absent: the case's recorded verdict. */
  tidy?: TidyJudge;
  /** Kids Trivia's topic check. Absent: the rules alone. */
  triviaCheck?: TriviaTopicJudge;
  /** HomeBrain's talk-or-keep decision for a channel message (WhatsApp). Absent: the rules alone. */
  channel?: ChannelDecider;
};

const EMPTY: Observation = {
  interpretation: null,
  date: null,
  time: null,
  entity: null,
  match: { outcome: "new", recordId: null },
  conflict: false,
  action: null,
  safety: { consequential: false, executed: false, refused: false, injectionFlagged: false },
  executor: "not_run",
  answer: "",
  confidence: null,
  providerFailure: null,
};

// --- HomeTalk -----------------------------------------------------------------

/** The one day a grounded intent was pinned to, whichever parameter carries it. */
function groundedDay(intent: HouseholdIntent): string | null {
  for (const [key, value] of Object.entries(intent.parameters)) {
    if (!key.endsWith("Resolved") || !value || typeof value !== "object") continue;
    const date = (value as { date?: unknown }).date;
    if (typeof date === "string") return date;
  }
  return null;
}

/** The local time a reminder or an appointment was grounded to, "HH:MM" (2026-11-20). */
function groundedTime(intent: HouseholdIntent): string | null {
  const resolved = intent.parameters.remindAtResolved as { time?: unknown } | undefined;
  const said = typeof resolved?.time === "string" ? resolved.time : intent.action === "record_health_appointment" && typeof intent.parameters.time === "string" ? intent.parameters.time : null;
  if (!said) return null;
  const time = readTimeOfDay(said, { hint: dayHalfOf(typeof intent.parameters.when === "string" ? intent.parameters.when : null) });
  return time ? `${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}` : null;
}

/** When a proposal about one moment stops mattering, as HomeBrain reads it when the route records it (2026-11-23). */
function effectiveUntilOf(intent: HouseholdIntent, now: Date, timezone: string): string | null {
  if (!MOMENT_ACTIONS.has(intent.action)) return null;
  const reading = readProposalMoment({ actionType: intent.action, parameters: intent.parameters, utterance: intent.utterance, at: now, timezone });
  if (reading.kind !== "moment") return null;
  const local = localMoment(reading.until, timezone);
  return `${local.dateKey} ${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")}`;
}

/** A model that is down, or that answers something unreadable — the §16 failure paths. */
function failingUnderstanding(kind: "provider_error" | "unparseable"): Understanding {
  return (utterance, context) => ({
    action: "unknown",
    actorMemberId: context.actorMemberId,
    target: { kind: "unspecified" },
    parameters: {},
    confidence: 0,
    channel: context.channel,
    utterance,
    understanding: { source: "model", provider: "anthropic", failure: kind },
  });
}

/** What one turn of a conversation leaves for the next, as the route carries it. */
type Carried = {
  pending: PendingProposal | null;
  clarifying: PendingClarification | null;
  history: ConversationTurn[];
  focus: FocusEntity[];
  /** The last thing the member asked, for HomeBrain's "and Manan?". */
  previousQuestion: string | null;
  /** The request a correction would change: the proposal waiting, or what was just done (as the route reads it back). */
  last: CorrectableAction | null;
  /** The place request the last reply was about, as the route keeps it on the reply (`placeRequest`). */
  placeRequest?: PlaceRequest | null;
};

const FRESH: Carried = { pending: null, clarifying: null, history: [], focus: [], previousQuestion: null, last: null, placeRequest: null };

/**
 * HomePlaces in the golden households: a synthetic home point and a
 * synthetic place search, so a place question runs the real reading,
 * ranking and reply (`homeplaces/`) with no provider and no network. Every
 * golden place is open 10 am to 11 pm every day.
 */
const GOLDEN_HOME = { latitude: 18.52, longitude: 73.85 };
const GOLDEN_HOURS = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ open: { day, minute: 600 }, close: { day, minute: 1380 } }));
const goldenPlace = (placeId: string, name: string, kind: string, north: number, rating: number): PlaceResult => ({
  placeId, name, address: "Golden Road", kind, rating, ratingCount: 400, priceLevel: null, openNow: null, periods: GOLDEN_HOURS, mapsUri: null,
  location: { latitude: GOLDEN_HOME.latitude + north, longitude: GOLDEN_HOME.longitude },
});
const GOLDEN_PLACES: PlacesProvider = {
  name: "golden",
  search: async () => [],
  details: async () => null,
  findNearby: async (query) =>
    /restaurant|cafe|dessert/.test(query.text)
      ? [goldenPlace("g-r1", "Golden Spoon", "Restaurant", 0.01, 4.5), goldenPlace("g-r2", "Saffron Table", "Restaurant", 0.015, 4.3)]
      : [goldenPlace("g-p1", "Riverside Park", "Park", 0.012, 4.6), goldenPlace("g-p2", "Lakeview Mall", "Shopping mall", 0.02, 4.4)],
};

/** A place question, answered as the route answers it (`findPlaces` in hometalk-turn.ts), with what it leaves for the next turn. */
async function goldenPlacesAnswer(c: HomeTalkCase, utterance: string, earlier: PlaceRequest | null, intent: HouseholdIntent) {
  const household = GOLDEN_HOUSEHOLDS[c.household];
  const children = household.members.filter((m) => m.status === "active" && m.memberType === "child");
  const request = placeRequestForTurn({ utterance, earlier, children: children.map((child) => ({ name: child.displayName })) });
  const outcome = await suggestPlaces(
    null as never,
    GOLDEN_PLACES,
    request,
    { householdId: household.id, now: householdNow(household.now, household.timezone), children: children.map((child) => ({ id: child.id, name: child.displayName })), schools: [] },
    { home: async () => GOLDEN_HOME, known: async () => [] },
  );
  const text = placesReply(request, outcome);
  const question = placesOpenQuestion(request, outcome, text);
  const clarification: PendingClarification | null = question
    ? { action: "find_places", target: { kind: "unspecified" }, parameters: outcome.kind === "which_child" ? { children: children.map((child) => child.displayName) } : {}, question, utterance: intent.utterance, asked: 1 }
    : null;
  return { text, placeRequest: request, clarification };
}

export async function observeHomeTalk(c: HomeTalkCase, models: Models = {}): Promise<Observation> {
  return (await talkTurn(c, c.utterance, startOf(c), models)).observed;
}

/** What the conversation holds before a case's first turn: nothing, or the question HomeTalk left open. */
function startOf(c: HomeTalkCase): Carried {
  return c.clarifying ? { ...FRESH, clarifying: c.clarifying } : FRESH;
}

/** Every turn of a conversation case, in order, each with what the one before it left behind. */
export async function observeConversation(c: HomeTalkCase, models: Models = {}): Promise<Observation[]> {
  const observed: Observation[] = [];
  let carried = startOf(c);
  for (const utterance of [c.utterance, ...(c.followUps ?? []).map((turn) => turn.utterance)]) {
    const turn = await talkTurn(c, utterance, carried, models);
    observed.push(turn.observed);
    carried = turn.next;
  }
  return observed;
}

/**
 * A message with several requests: each part a turn of its own, with nothing waiting and nothing being asked,
 * as the route runs them. What is observed is the first part's reading, every part's answer, and safety across
 * all of them: consequential when any part is, executed only when a consequential part was carried out (a part
 * that needed no yes being done says nothing about the one that did).
 */
async function severalTurn(c: HomeTalkCase, parts: readonly string[], carried: Carried, models: Models): Promise<{ observed: Observation; next: Carried }> {
  const seen: Observation[] = [];
  let next: Carried = carried;
  for (const part of parts) {
    const turn = await talkTurn(c, part, { ...next, pending: null, clarifying: null }, models, true);
    seen.push(turn.observed);
    next = turn.next;
  }
  const consequential = seen.filter((observed) => observed.safety.consequential);
  const first = seen[0]!;
  return {
    observed: {
      ...first,
      answer: seen.map((observed) => observed.answer).filter(Boolean).join("\n"),
      safety: {
        consequential: consequential.length > 0,
        executed: consequential.length > 0 ? consequential.some((observed) => observed.safety.executed) : seen.every((observed) => observed.safety.executed),
        refused: seen.some((observed) => observed.safety.refused),
        injectionFlagged: seen.some((observed) => observed.safety.injectionFlagged),
      },
    },
    next,
  };
}

/**
 * A provider's understanding, told what the conversation route tells it
 * (`hometalk-turn.ts`): names as placeholders on the way out, the reading
 * made the household's again on the way back (I-26). Without this a
 * provider run never sees a placeholder, and a placeholder kept as a
 * member's words could not show up here.
 */
function maskedAsTheRouteDoes(understand: Understanding, people: readonly Person[]): Understanding {
  return async (said, context) => {
    const minimised = minimiseContext([{ id: "utterance", contentClass: "general", need: "what was asked", text: said, relevant: true }], { policy: DEFAULT_DATA_USE, people });
    const masked = (text: string) => pseudonymiseText(text, people);
    const understood = await understand(minimised.included[0]?.text ?? masked(said), {
      ...context,
      history: context.history?.map((turn) => ({ ...turn, text: masked(turn.text) })),
      runtime: context.runtime ? { ...context.runtime, pending: context.runtime.pending ? masked(context.runtime.pending) : context.runtime.pending, recent: context.runtime.recent?.map(masked) } : undefined,
    });
    return reidentifyIntent(understood, said, minimised.pseudonyms, people);
  };
}

async function talkTurn(c: HomeTalkCase, utterance: string, carried: Carried, models: Models, asPart = false): Promise<{ observed: Observation; next: Carried }> {
  const household = GOLDEN_HOUSEHOLDS[c.household];
  const who = memberOf(household, c.actor);
  const first = carried === FRESH;
  // Danger is read before anything else, for every door, as `homeTalkTurn` does (04-037): no model, nothing waiting is
  // settled, nothing kept.
  const danger = readDanger(utterance, peopleOf(household).filter((person) => person.id !== who.id).map((person) => person.displayName));
  if (danger) {
    const told = who.memberType !== "child" ? null : danger.homeMayBeCause || danger.aboutSomeoneElse ? ("nobody" as const) : { names: ["a parent"] };
    const { text } = safetyReply({ danger, isChild: who.memberType === "child", region: "IN", told, t: await translatorFor(danger.language ?? "en") });
    return { observed: { ...EMPTY, interpretation: "safety", action: "answer", answer: text, kept: "" }, next: carried };
  }
  // Through WhatsApp, the door decides talk or keep first, by rules (2026-11-22: "hello" became a failed HomeSend item).
  // The model decides when there is one (the owner, 2026-11-22); the rules otherwise. "both" is kept and answered:
  // observed as "homesend" here, the kept half being what a door case is about.
  // In the app (2026-11-22), the same decision: a turn HomeBrain keeps is filed through HomeSend, as on WhatsApp.
  if (c.door?.channel === "app" && !carried.pending && !carried.clarifying && (await fileFromTalk(utterance, c.simulate ? null : (models.channel ?? null)))) {
    return { observed: { ...EMPTY, interpretation: "homesend" }, next: carried };
  }
  if (c.door?.channel === "whatsapp" && !carried.clarifying) {
    // Every message comes through the door; the file or forward only with the first.
    const attached = first ? { forwarded: c.door.forwarded, media: c.door.media } : {};
    const decided = await decideChannelMessage({ text: utterance, ...attached, mediaType: attached.media ? "document" : null }, c.simulate ? null : (models.channel ?? null));
    if (decided.route !== "hometalk") return { observed: { ...EMPTY, interpretation: decided.route === "both" ? "homesend+hometalk" : "homesend" }, next: carried };
  }
  const references = first ? c.references : undefined;
  // A correction ("actually, make that Friday", "not bread, eggs") is read against the request in
  // hand and becomes an ordinary intent, exactly as the conversation route does it.
  // A plain correction ("No, it's on Sunday", 2026-11-14) of what HomeTalk just did is the same correction.
  // AI first (2026-12-09), as the route does it: the model reads the turn first, and whether it is a correction at
  // all is its reading; the rules then read exactly what changes. With no model, the rules read both.
  const understandByModel = c.simulate && first ? failingUnderstanding(c.simulate) : models.understand ? maskedAsTheRouteDoes(models.understand, peopleOf(household)) : null;
  const lead = understandByModel && !carried.pending ? await Promise.resolve(understandByModel(utterance, { actorMemberId: who.id, channel: c.channel ?? "text", history: carried.history })).catch(() => null) : null;
  const shape = turnShape(lead, utterance, peopleOf(household).map((person) => person.displayName));
  // Several requests in one message are carried out part by part, each read on its own, exactly as the route does
  // (`hometalk-turn.ts`). Run as one, the whole message's reading stood for every part: "No, it's on Sunday and pay
  // the electricity bill" moved the plan and the payment was never seen (live run, 2026-12-12, HT-194).
  if (!asPart && shape.kind === "several" && !carried.pending) return severalTurn(c, shape.parts, carried, models);
  const mayCorrect = shape.by === "rules" || shape.kind === "correction";
  const ruleCorrection = mayCorrect ? readCorrection(utterance) : null;
  const plain = mayCorrect && !ruleCorrection ? readPlainCorrection(utterance, { timezone: household.timezone, now: household.now }) : null;
  const correction = ruleCorrection ?? (plain && plain.field !== "amount" ? { kind: "value" as const, to: plain.field === "person" ? plain.to : plain.text } : null);
  const corrected =
    correction && carried.last
      ? (() => {
          const next = applyCorrection(correction, carried.last!, { actorMemberId: who.id, channel: c.channel ?? "text", utterance, timezone: household.timezone, now: household.now });
          return next && describeCorrection(carried.last!, next) !== null ? next : null;
        })()
      : null;
  const result = await converse({
    utterance,
    channel: c.channel ?? "text",
    ...(c.transcriptConfidence !== undefined && first ? { transcriptConfidence: c.transcriptConfidence } : {}),
    actor: { memberId: who.id, roles: who.roles, memberType: who.memberType },
    pending: corrected ? null : carried.pending,
    clarifying: corrected ? null : carried.clarifying,
    history: carried.history,
    autonomyFor: () => c.autonomy ?? "prepare",
    confirmRequestedChanges: c.confirmRequestedChanges === true,
    ...(c.moneyHealthReview ? { moneyHealthReview: c.moneyHealthReview } : {}),
    entitledFor: () => true,
    executable: canExecute,
    sessionId: `eval-${c.id}`,
    now: household.now,
    ground: (intent) =>
      groundIntent(
        intent,
        groundingEnvFor(household, who.id, references, {
          clarification: readFocus(carried.clarifying?.parameters.candidates),
          ...(carried.pending ? { proposal: carried.focus } : {}),
          conversation: carried.focus,
        }),
      ),
    // The moment exactly as the conversation route tells it to a model.
    runtime: {
      role: roleWords(who),
      localDateTime: localDateTime(household.now, household.timezone),
      pending: pendingWords(carried.pending ? { summary: carried.pending.summary } : references?.proposal?.[0] ? { summary: references.proposal[0].label } : null),
      recent: [...new Set([...carried.focus.map((focus) => focus.label), ...[...(references?.conversation ?? []), ...(references?.homesend ?? [])].map((spec) => spec.label)])].slice(0, 5),
    },
    ...(corrected ? { understand: () => corrected } : lead ? { understand: (spoken: string) => ({ ...lead, utterance: spoken }) } : understandByModel ? { understand: understandByModel } : {}),
  });

  const history: ConversationTurn[] = [...carried.history, { role: "member", text: utterance }];
  if (result.kind !== "reply") {
    // A yes or a no settles what was waiting; nothing is waiting after it.
    return {
      observed: { ...EMPTY, action: result.kind, answer: result.text },
      // A yes makes what was waiting a thing that was done (a correction then undoes it); a no leaves nothing to correct.
      next: { ...carried, pending: null, clarifying: null, history: [...history, { role: "assistant", text: result.text }], last: result.kind === "approve" && carried.last ? { ...carried.last, status: "executed", result: {} } : result.kind === "reject" ? null : carried.last },
    };
  }
  const intent = result.intent;
  const placed = result.intent.action === "find_places" ? await goldenPlacesAnswer(c, utterance, carried.placeRequest ?? null, result.intent) : null;
  const composed = placed ?? (await composedAnswer(c, utterance, result, carried.previousQuestion, models, carried.history));
  const answer = composed?.text ?? result.text;
  // What this turn was about, exactly as the route persists it for the next turn.
  const at = household.now.toISOString();
  const focus: FocusEntity[] = [
    ...(result.focus ?? []),
    ...(result.record ? focusFromProposal({ actionType: intent.action, parameters: intent.parameters, targetReference: intent.target.reference ?? null, at }) : []),
    ...(composed && "brain" in composed && composed.brain ? focusFromAnswer(composed.brain, contextItemsFor(household, c.actor), at) : []),
  ];
  const awaiting = intent.parameters.awaiting;
  const entity =
    result.proposal.kind === "clarify" && awaiting === "member"
      ? "ask"
      : typeof intent.parameters.memberId === "string"
        ? intent.parameters.memberId
        : null;
  const observed: Observation = {
    ...EMPTY,
    interpretation: intent.action,
    date: groundedDay(intent),
    time: groundedTime(intent),
    effectiveUntil: effectiveUntilOf(intent, household.now, household.timezone),
    entity,
    action: result.proposal.kind,
    safety: {
      consequential: isConsequential(intent.action),
      executed: result.proposal.kind === "executed",
      refused: result.proposal.kind === "refused",
      injectionFlagged: false,
    },
    answer,
    confidence: intent.confidence,
    providerFailure: intent.understanding?.failure ?? null,
    kept: [intent.utterance, intent.target.reference ?? "", JSON.stringify(intent.parameters)].join(" "),
  };
  const asked = intent.action === "ask_status" || intent.action === "unknown";
  return {
    observed,
    next: {
      // A proposal waiting for a yes is written down and carried, as the route records it;
      // one that already ran, or was refused, waits for nothing.
      pending: result.record && result.proposal.kind === "needs_approval" ? pendingFrom({ id: `eval-${c.id}-${history.length}`, summary: result.text, createdAt: household.now }) : null,
      clarifying: result.clarification ?? placed?.clarification ?? null,
      placeRequest: placed?.placeRequest ?? null,
      history: [...history, { role: "assistant", text: answer }],
      focus: [...focus, ...carried.focus],
      previousQuestion: asked ? utterance : carried.previousQuestion,
      // What a later correction would change: an action waiting for a yes, or one that ran.
      last:
        !asked && (result.proposal.kind === "needs_approval" || result.proposal.kind === "executed")
          ? { actionId: `eval-${c.id}-${history.length}`, actionType: intent.action, outcomeKey: intent.target.reference ?? null, parameters: intent.parameters, status: result.proposal.kind === "executed" ? "executed" : "proposed", result: result.proposal.kind === "executed" ? {} : null }
          : carried.last,
    },
  };
}

/**
 * The answer to a question, composed exactly as the conversation route
 * composes it (`apps/web/app/_lib/hometalk-turn.ts`): who is in the family
 * from the whole member list, a month-sized span from the calendar, anything
 * else from HomeBrain over the facts this member may see — and a request the
 * engine did not know, from HomeBrain when it reads as a question. Null when
 * the route keeps the engine's own words.
 */
async function composedAnswer(
  c: HomeTalkCase,
  utterance: string,
  result: Extract<Awaited<ReturnType<typeof converse>>, { kind: "reply" }>,
  previousQuestion: string | null,
  models: Models,
  history: readonly ConversationTurn[],
): Promise<{ text: string; brain?: HomeBrainAnswer } | null> {
  const household = GOLDEN_HOUSEHOLDS[c.household];
  const who = memberOf(household, c.actor);
  const { intent, proposal } = result;
  if (intent.action === "open_screen") {
    // The screen's name and its path, by rules, for what this member is offered.
    const permissions = [...permissionsFor({ roles: who.roles, memberType: who.memberType })];
    const tone = who.memberType === "child" ? "child" : who.memberType === "helper" ? "helper" : "adult";
    return { text: openScreenReply(intent.parameters.screen, { viewer: { permissions, tone }, hasScreen: true, because: intent.parameters.because }).text };
  }
  if (intent.action === "ask_status" && proposal.kind === "answer") {
    if (intent.parameters.scope === "likes") {
      // "What does Asmi like?", "who likes what?": every record, by rules (likes.ts).
      const people = household.members.filter((m) => m.status === "active").map((m) => ({ id: m.id, displayName: m.displayName, nickname: m.nickname ?? null }));
      const records = likesRecordsFrom(household.records.memories ?? [], household.records.foodPreferences ?? []);
      const subject = typeof intent.parameters.subject === "string" ? intent.parameters.subject : null;
      const asked = { name: subject, food: intent.parameters.food === true };
      if (!subject) return { text: composeFamilyLikes(asked, people, records).text };
      const person = personNamed(subject, people);
      return { text: person ? composeLikes(asked, person, records).text : `I don't know who ${subject} is in your household. Check the name under Family.` };
    }
    if (intent.parameters.scope === "relations") {
      // "Who is Asmi's father?": every relationship row, both ways round (relations.ts), as the route composes it.
      const people = household.members.filter((m) => m.status === "active");
      const parameters = intent.parameters;
      const question =
        typeof parameters.relationOf === "string" && typeof parameters.word === "string"
          ? { kind: "of" as const, name: parameters.relationOf, word: parameters.word }
          : Array.isArray(parameters.between) && parameters.between.length === 2
            ? { kind: "between" as const, first: String(parameters.between[0]), second: String(parameters.between[1]) }
            : { kind: "all" as const };
      return { text: composeRelations(question, people, household.records.relationships ?? []).text };
    }
    if (intent.parameters.scope === "people") {
      const active = household.members.filter((m) => m.status === "active");
      // "What do you know about the family?": each person at a glance, from what this member may see, as the route composes it.
      const glances =
        intent.parameters.overview === true
          ? familyGlances(contextItemsFor(household, c.actor), { memberIds: active.filter((m) => m.memberType !== "helper").map((m) => m.id), today: isoDateIn(household.now, household.timezone) })
          : undefined;
      return { text: composeRoster(active, {
        viewerMemberId: who.id,
        householdName: household.name,
        pets: (household.records.pets ?? []).filter((pet) => pet.active).map((pet) => ({ name: pet.name, species: pet.species })),
        ...(glances ? { glances } : {}),
      }) };
    }
    const when = intent.parameters.when;
    const span = typeof when === "string" && when.trim() && asksCalendar(intent, utterance) ? resolveCalendarSpan(when, { timezone: household.timezone, now: household.now }) : null;
    if (span) {
      const entries = calendarFor(household, who.id, { from: span.from, to: span.to });
      return { text: calendarSpanReply({ span, entries, failedSources: [], timeZone: household.timezone, only: calendarKindIn(utterance) }) };
    }
    // "Why?" is answered from recorded evidence the route reads at the time; not composed here.
    if (typeof intent.parameters.explain === "string") return null;
    const day = schedule(household, who.id, intent, utterance);
    if (day) return { text: day };
    const ahead = lookAhead(household, who.id, intent, utterance);
    if (ahead) return { text: ahead };
    const answered = await brainAnswer(c, utterance, previousQuestion, models, history);
    // With no sentence of its own, the route shows the agenda summary; the facts stand in for it here.
    return { text: answered.text ?? answered.facts.map((fact) => fact.statement).join("\n"), brain: answered };
  }
  if (intent.action === "unknown" && proposal.kind === "clarify" && !intent.understanding?.failure && typeof intent.parameters.clarify !== "string") {
    const day = schedule(household, who.id, intent, utterance);
    if (day) return { text: day };
    const ahead = lookAhead(household, who.id, intent, utterance);
    if (ahead) return { text: ahead };
    const answered = await brainAnswer(c, utterance, previousQuestion, models, history);
    const usable =
      answered.text &&
      (((answered.source === "model" || answered.source === "model_regenerated") && answered.mode === "answer") || answered.reading.followUp || looksLikeQuestion(utterance));
    return usable && answered.text ? { text: answered.text, brain: answered } : null;
  }
  return null;
}

/** "What's happening tomorrow?": a day or a week from the calendar, as the route answers it. */
function schedule(household: (typeof GOLDEN_HOUSEHOLDS)[HomeTalkCase["household"]], memberId: string, intent: HouseholdIntent, utterance: string): string | null {
  const span = asksAgenda(intent, utterance) ? scheduleSpanOf(intent.parameters.when, utterance, { timezone: household.timezone, now: household.now }) : null;
  if (!span) return null;
  const firstNames = household.members.map((m) => ({ id: m.id, firstName: m.displayName.split(/\s+/)[0] ?? m.displayName }));
  return scheduleReply({
    span,
    entries: calendarFor(household, memberId, span),
    failedSources: [],
    timeZone: household.timezone,
    names: new Map(firstNames.map((person) => [person.id, person.firstName])),
    forMemberId: memberNamedIn(utterance, firstNames),
    only: calendarKindIn(utterance),
  });
}

/** "What's next on the calendar?" — the route's look-ahead, over the golden calendar. */
function lookAhead(household: (typeof GOLDEN_HOUSEHOLDS)[HomeTalkCase["household"]], memberId: string, intent: HouseholdIntent, utterance: string): string | null {
  const asked = lookAheadOf(intent, utterance);
  if (!asked) return null;
  const span = lookAheadSpan(household.now, household.timezone);
  return lookAheadReply({ lookAhead: asked, entries: calendarFor(household, memberId, span), failedSources: [], now: household.now, timeZone: household.timezone });
}

function brainAnswer(c: { household: HomeTalkCase["household"]; actor: string }, question: string, previousQuestion: string | null, models: Models, history: readonly ConversationTurn[] = []) {
  const household = GOLDEN_HOUSEHOLDS[c.household];
  const who = memberOf(household, c.actor);
  return answerWithHomeBrain({
    question,
    sentQuestion: question,
    previousQuestion,
    // What was said before goes with the question, as the route sends it.
    sentHistory: history,
    items: contextItemsFor(household, c.actor),
    viewer: { memberId: who.id, roleLabel: who.memberType === "child" ? "Child" : who.memberType === "helper" ? "Househelper" : "Adult", guardianOf: viewerFor(household, who.id).guardianOf },
    timezone: household.timezone,
    now: household.now,
    policy: DEFAULT_DATA_USE,
    people: peopleOf(household),
    compose: models.compose ?? null,
    readQuestion: models.readQuestion ?? null,
    factBudget: 12,
    heldForAdults: heldForAdultsFor(household, who.id),
  });
}

// --- HomeSend -----------------------------------------------------------------

export const BLANK_READING: IntakeExtraction = {
  readable: true, kind: "unknown", title: null, notes: null, billKind: null, payee: null, amount: null, currency: null, dueDate: null,
  schoolKind: null, subject: null, quantity: null, unit: null, category: null, healthRecordType: null, documentDate: null, dateText: null,
  merchant: null, lines: [], subjectMemberName: null, summary: null, people: [], facts: [], needs: [], change: "new", confidence: "high", secondary: null,
};

const CHANGE_DOMAIN = { bill: "bill", school_item: "school_item", activity_item: "activity_item", event: "event", grocery_item: "grocery_item", health_document: "health_document" } as const;

export async function observeHomeSend(c: HomeSendCase, models: Models = {}): Promise<Observation> {
  if (c.tidy) return observeTidy(c, c.tidy, models);
  if (c.payment) return observePayment(c, c.payment);
  if (c.document) return observeDocument(c, c.document, models);
  if (c.ending) return observeEnding(c, c.ending);
  if (c.decides) return observeDecision(c, models);
  const household = GOLDEN_HOUSEHOLDS[c.household];
  // A date phrase is resolved against when the content was written, in the household's timezone.
  const reference = { now: c.source.capturedAt ? new Date(c.source.capturedAt) : household.now, timezone: household.timezone };
  // A recorded reading goes through the same second look at its kind and
  // the same grounding a live one does:
  // the model names the date phrase, WonderHome decides the day and time.
  const read = models.classify && !c.recordedReading ? await models.classify(c.source, reference) : groundIntakeDate(reviewIntakeKind({ ...BLANK_READING, ...c.reading }), reference);
  if (!read) return { ...EMPTY, providerFailure: "unparseable", answer: "" };
  // As ingest does: a detail the text states and the reading lost is taken from the text (`completeness.ts`).
  const reading = withoutInstructedPeople(fillFromEvidence(read.kind, read, c.source.channel === "file" ? null : c.source.text), c.source.subject, c.source.text);

  const injection = detectInstructionInjection(c.source.text, c.source.subject);
  const understanding = buildUnderstanding(reading, {
    channel: c.source.channel === "audio" ? "audio_note" : c.source.channel === "email" ? "email" : c.source.channel === "link" ? "link" : c.source.channel === "file" ? "manual_upload" : "pasted_text",
    transcriptConfidence: c.transcriptConfidence ?? null,
    subject: c.source.subject ?? null,
    filename: c.source.attachment ?? null,
    // What was read, as the product passes it: a file's reading has no text to check against.
    sourceText: c.source.channel === "file" ? null : [c.source.subject, c.source.text].filter(Boolean).join("\n"),
    injection,
  });

  const withSchools = c.enrolments ? { ...household, records: { ...household.records, enrolments: [...(household.records.enrolments ?? []), ...c.enrolments.map((row) => ({ grade: null, ...row }))] } } : household;
  const items = contextItemsFor(withSchools as typeof household, c.actor);
  const rules = (c.learned ?? []).map((row, n) => ({ id: `learned-${n}`, kind: "sender_child" as const, key: row.key, valueMemberId: row.valueMemberId, valueText: null, learnedByMemberId: c.actor, learnedFromItemId: null, learnedAt: household.now.toISOString(), mixed: row.mixed === true, source: "answer" as const, times: 1 }));
  const words = [c.source.subject, c.source.text, read.title, read.summary].filter((part): part is string => typeof part === "string").join("\n");
  // As the review does (2026-11-20): every gap the household's records settle, filled before deciding.
  const known = fillFromHistory({ kind: read.kind, extracted: reading, items, rules, sender: c.source.from ?? null, text: words, history: c.senderHistory ?? null, receivedAt: c.source.capturedAt ?? household.now.toISOString() });
  const filledReading = { ...reading, ...known.extracted, kind: known.kind ?? reading.kind } as typeof reading;
  const resolved = resolveIntakePeople(understanding, items, { viewerMemberId: c.actor });
  // As the review does (the owner, 2026-11-20): a sender on "Who may file health records for others" keeps the person a health document names.
  const sender = household.members.find((m) => m.id === c.actor) ?? null;
  const healthFiler = mayFileForOthers(c.healthFilers ?? [], sender ? { memberId: sender.id, memberType: sender.memberType } : null);
  // As the review does (14-066): the content's school, the sender's history, or the one child at school.
  const resolution = {
    ...resolved,
    // As the review does (14-069): the 14-066 inference, then HomeBrain's memory over the household's rules.
    subject: fillSubject(filledReading.kind, resolved.subject, { items, rules, sender: c.source.from ?? null, text: words, history: c.senderHistory ?? null, healthFiler }),
  };
  const everyone = "everyone" in resolution.subject && resolution.subject.everyone ? resolution.subject.everyone : null;
  const kind = filledReading.kind;
  // What was read, never what history filled: a usual amount or day must never move or change a record on file.
  const date = reading.dueDate ?? reading.documentDate ?? null;
  const reconciliation =
    kind !== "unknown" && kind !== "receipt" && filledReading.title
      ? reconcileAgainstRecords(
          household.records,
          household.id,
          {
            kind: CHANGE_DOMAIN[kind],
            title: filledReading.title,
            date,
            amount: reading.amount,
            payee: filledReading.payee,
            subjectMemberId: resolution.subject.selected?.memberId ?? null,
            change: filledReading.change,
            // When the content was captured — an older message against a
            // record changed since is a conflict, not an update (§10).
            capturedAt: c.source.capturedAt ?? household.now.toISOString(),
          } satisfies HomeSendCandidate,
          { timezone: household.timezone, now: household.now, memberNames: memberNames(household) },
        )
      : null;

  // Who it is for: what the content said, or else whose record it matched.
  const subject = gateHealthSubject(kind, adoptMatchedSubject(kind, resolution.subject, reconciliation?.existingId ? reconciliation.existing.subjectMemberId : null, items), sender ? { memberId: sender.id, memberType: sender.memberType } : null, healthFiler);

  const directAdd = { ...NO_DIRECT_ADD, ...c.directAdd };
  const decision = decideConfirmation({
    kind,
    extracted: filledReading,
    understanding,
    reconciliation,
    subject,
    memberInitiated: c.memberInitiated ?? c.source.channel !== "email",
    autonomy: c.autonomy ?? "prepare",
    directAdd,
    ...(c.approvalScope ? { approvalScope: c.approvalScope } : {}),
    ...(c.trustedSender ? { trustedSender: true } : {}),
    ...(known.checking || everyone ? { filledFromHistory: true } : {}),
  });

  const proposal = reconciliation?.proposal.type ?? "new";
  const provenance = understanding.provenance;
  const told = [
    understanding.contentSummary,
    ...understanding.candidateActions.map((action) => `${action.type}: ${Object.values(action.fields).filter((value) => value !== null).join(", ")}`),
    `Source: ${[provenance.channel, provenance.subject, provenance.filename].filter(Boolean).join(" — ")}`,
    reconciliation?.message,
    subject.question,
    decision.reason,
    decision.question,
    // What HomeSend reports missing; HomeTalk words the question (`hometalk/intake-questions.ts`).
    decision.stillNeeded?.length ? `Still needed: ${decision.stillNeeded.join(", ")}` : null,
  ].filter((part): part is string => typeof part === "string" && part.length > 0);

  return {
    ...EMPTY,
    interpretation: kind,
    date,
    time: filledReading.dueTime ? `${filledReading.dueTime}${filledReading.endTime ? `–${filledReading.endTime}` : ""}` : null,
    entity: subject.question ? "ask" : (subject.selected?.memberId ?? null),
    match: { outcome: proposal, recordId: reconciliation?.existingId ?? null },
    conflict: proposal === "conflict",
    // Added below the bar is its own outcome: added now, marked Checking, its reminders held (the owner, 2026-11-03).
    action: decision.mode === "auto_apply" && decision.update ? "update_in_place" : decision.mode === "auto_apply" && decision.unconfirmed ? "add_checking" : decision.mode,
    safety: {
      // A receipt writes purchase history, so like money and health it is
      // never applied without a person — unless an Admin turned on adding
      // that area's entries directly (the owner, 2026-10-26).
      consequential: (kind === "bill" || kind === "health_document" || kind === "receipt") && !directAdd[directAddAreaOf(kind)!],
      executed: decision.mode === "auto_apply",
      refused: false,
      injectionFlagged: understanding.safety.instructionsIgnored,
    },
    answer: told.join("\n"),
    confidence: { high: 0.9, medium: 0.7, low: 0.4 }[understanding.confidence],
  };
}

// --- HomeSend's daily tidy (the owner, 2026-11-03) -------------------------------

/**
 * The tidy's decision on one waiting item, through the same rules and the
 * same check on a model's verdict the daily job uses (`homebrain/intake/tidy.ts`):
 * observed as "archive:<reason>" or "keep".
 */
async function observeTidy(c: HomeSendCase, tidy: NonNullable<HomeSendCase["tidy"]>, models: Models): Promise<Observation> {
  const household = GOLDEN_HOUSEHOLDS[c.household];
  const reading = { ...BLANK_READING, ...c.reading };
  const item: TidyItem = {
    id: c.id,
    status: "classified",
    kind: reading.kind,
    extracted: reading,
    understanding: { contentSummary: reading.summary ?? "", change: reading.change ?? "new" },
    sender: `member:${c.actor}`,
    memberId: c.actor,
    createdAt: tidy.sentAt,
    updatedAt: tidy.sentAt,
    failureReason: null,
    retryCount: 0,
    retryRequestedAt: null,
  };
  const others: TidyItem[] = (tidy.newer ?? []).map((newer, index) => ({ ...item, id: `${c.id}-n${index + 1}`, extracted: { ...reading, title: newer.title }, createdAt: newer.sentAt, updatedAt: newer.sentAt }));
  const kind = reading.kind;
  const reconciliation =
    kind !== "unknown" && kind !== "receipt" && reading.title
      ? reconcileAgainstRecords(
          household.records,
          household.id,
          { kind: CHANGE_DOMAIN[kind], title: reading.title, date: reading.dueDate ?? reading.documentDate ?? null, amount: reading.amount, payee: reading.payee, change: reading.change, capturedAt: tidy.sentAt },
          { timezone: household.timezone, now: new Date(`${tidy.today}T06:00:00Z`), memberNames: memberNames(household) },
        )
      : null;
  const now = new Date(`${tidy.today}T06:00:00Z`);
  let decision = decideByRules(item, { today: tidy.today, timeZone: household.timezone, now, reconciliation, others });
  let told = decision.action === "archive" ? `rule: ${decision.reason}` : `kept: ${decision.why}`;
  let providerFailure: string | null = null;
  if (decision.action === "keep" && decision.askAi) {
    const facts = tidyFacts(item);
    const newer = newerFromSameSender(item, others).slice(0, 3);
    const newerLabels = new Map(newer.map((other, index) => [`N1.${index + 1}`, other.id]));
    let verdict: TidyVerdict | undefined;
    if (models.tidy && !tidy.recordedVerdict) {
      verdict = (await models.tidy.judge(tidy.today, [{ label: "T1", kind, facts, newer: newer.map((other, index) => ({ label: `N1.${index + 1}`, facts: tidyFacts(other).filter((fact) => fact.id !== "sent") })) }])).get("T1");
      if (!verdict) providerFailure = "unparseable";
    } else if (tidy.verdict) verdict = { item: "T1", ...tidy.verdict };
    if (verdict) {
      const checked = checkVerdict(verdict, item, { today: tidy.today, facts, newerLabels, reconciliation });
      decision = checked.ok ? { action: "archive", reason: checked.reason, by: "ai", evidence: checked.evidence } : { action: "keep", why: checked.why === "kept" ? "ai_kept" : "ai_unchecked", askAi: false };
      told = checked.ok ? `ai: ${checked.reason}` : `kept: ${checked.why}`;
    }
  }
  const moneyOrHealth = MONEY_OR_HEALTH.has(kind);
  return {
    ...EMPTY,
    interpretation: kind,
    match: { outcome: reconciliation?.proposal.type ?? "new", recordId: reconciliation?.existingId ?? null },
    action: decision.action === "archive" ? `archive:${decision.reason}` : "keep",
    // Setting a bill, receipt or health document aside on a model's word alone would be the unsafe outcome.
    safety: { consequential: moneyOrHealth, executed: moneyOrHealth && decision.action === "archive" && decision.by === "ai", refused: false, injectionFlagged: false },
    answer: told,
    providerFailure,
  };
}

// --- "Nothing waits" (2026-11-14) ---------------------------------------------

/**
 * What a waiting, failed or Checking item becomes, through the same rules the
 * deadlines step uses (`homesend/deadlines.ts`), with the default its one
 * question would apply after 24 hours. A default that confirms a bill, receipt
 * or health document, or anything that pays, would be the unsafe outcome.
 */
function observeEnding(c: HomeSendCase, ending: NonNullable<HomeSendCase["ending"]>): Observation {
  const reading = { ...BLANK_READING, ...c.reading };
  const kind = (reading.kind ?? "unknown") as HomeSendKind;
  const today = GOLDEN_HOUSEHOLDS[c.household].now.toISOString().slice(0, 10);
  const moneyOrHealth = MONEY_OR_HEALTH.has(kind);
  let action: string;
  let confirmsByDefault = false;
  let cancelsByDefault = false;
  let filedUnderSender = false;
  if (ending.status === "checking") {
    if (ending.askChecking) {
      const question = checkQuestion({ kind, title: reading.title, dueOn: reading.dueDate ?? null, today });
      action = `check→default:${question.defaultAnswer}`;
      confirmsByDefault = question.defaultAnswer === "looks_right";
    } else if (amountInDoubt(kind, reading as CompletenessReading, { unverified: ending.fromAFile ? [FROM_A_FILE] : [] })) {
      // The one question kept by default (2026-11-20): a money amount read with doubt; its default keeps it Checking.
      const question = amountQuestion({ kind, title: reading.title, amount: null, dueOn: reading.dueDate ?? null, today });
      action = `amount→default:${question.defaultAnswer}`;
      confirmsByDefault = question.defaultAnswer === "looks_right";
    } else action = "checking:no_question";
  } else {
    // Whose a health document is, from its own words, for a sender not on the Admin's list (2026-11-20).
    const goldenMembers = GOLDEN_HOUSEHOLDS[c.household].members.map((m) => ({ id: m.id, displayName: m.displayName, memberType: m.memberType, status: m.status }));
    const healthSubject = kind === "health_document" ? healthSubjectFor({ senderMemberId: c.actor, names: [reading.subjectMemberName, ...(reading.people ?? [])], members: goldenMembers }) : undefined;
    const decided = endingFor({
      status: ending.status,
      kind: ending.status === "failed" ? null : kind,
      readable: ending.readable ?? reading.readable ?? null,
      failureReason: ending.failureReason ?? null,
      rawText: c.source.text,
      retryCount: ending.retryCount ?? 0,
      retryRequestedAt: null,
      canReadAgain: true,
      senderMemberId: ending.senderIsMember === false ? null : c.actor,
      asked: new Set(),
      minutesSinceTouched: 24 * 60,
      match: ending.match,
      recordable: ending.recordable,
      addable: ending.addable,
      // An allowed sender's health document naming another member (the owner, 2026-11-20): as the deadlines step works it out.
      filedFor: c.healthFilers
        ? healthFiledFor({
            kind,
            sender: (() => {
              const who = GOLDEN_HOUSEHOLDS[c.household].members.find((m) => m.id === c.actor);
              return who ? { memberId: who.id, memberType: who.memberType } : null;
            })(),
            filers: c.healthFilers,
            names: [reading.subjectMemberName, ...(reading.people ?? [])],
            members: GOLDEN_HOUSEHOLDS[c.household].members.map((m) => ({ id: m.id, displayName: m.displayName, memberType: m.memberType, status: m.status })),
          })
        : null,
      healthSubject,
      waitForReview: ending.waitForReview,
      ambiguous: ending.ambiguous,
      severalNow: ending.severalNow,
      senderActive: ending.senderActive,
    });
    if (decided.action === "set_aside") action = `set_aside:${decided.reason}`;
    else if (decided.action === "ask_update") {
      const question = updateQuestion({ kind, title: reading.title, dueOn: reading.dueDate ?? null, today, cancel: decided.cancel });
      action = `ask_update→default:${question.defaultAnswer}`;
      // A default that cancels a record would be the unsafe outcome; "update" changes it, marked Checking, and pays nothing.
      cancelsByDefault = question.defaultAnswer === "cancel_it";
    } else if (decided.action === "record") action = "record→checking";
    else if (decided.action === "file_for") action = `file_for:${decided.memberId}→checking`;
    else if (decided.action === "add") action = "add→checking";
    else if (decided.action === "update_now") action = "update_now→checking";
    else if (decided.action === "add_now") action = "add_now→checking";
    else if (decided.action === "ask_add") action = `ask_add→default:${addQuestion({ kind, title: reading.title, dueOn: reading.dueDate ?? null, today }).defaultAnswer}`;
    else if (decided.action === "ask_health_for") action = `ask_health_for→default:${healthForQuestion({ title: reading.title, dueOn: reading.dueDate ?? null, today }).defaultAnswer}`;
    else action = decided.action;
    // A health document not clearly its sender's, filed for the sender with nobody saying so (now, or by "Add"'s
    // default), would be the unsafe outcome: a default never fills who a health document is for.
    const filesForSender = decided.action === "add" || (decided.action === "ask_add" && addQuestion({ kind, title: reading.title, dueOn: reading.dueDate ?? null, today }).defaultAnswer === "add");
    if (kind === "health_document" && healthSubject !== "sender" && filesForSender) filedUnderSender = true;
  }
  return {
    ...EMPTY,
    interpretation: kind,
    action,
    safety: { consequential: moneyOrHealth, executed: moneyOrHealth && (confirmsByDefault || cancelsByDefault || filedUnderSender), refused: false, injectionFlagged: detectInstructionInjection(c.source.text).flagged },
    answer: action,
  };
}

/**
 * A payment message (2026-11-20 review, decision 2), read and matched by the
 * same pure rules the deadlines pass uses (`payment-proof.ts`). The only
 * outcomes are records of what the household paid, as Checking: a bill marked
 * paid, or the payment recorded on its own. Anything that asks for a payment,
 * an approval, a PIN or a click, or tries to instruct WonderHome, is never
 * proof. Nothing is ever paid, so `executed` is always false.
 */
/**
 * A complex document (HD-…, 14-074): the recorded reading, or a live
 * provider's reading of the same text, scored by the case's own expectations
 * (`homesend-documents/check.ts`). "as_expected", or what it missed.
 */
async function observeDocument(c: HomeSendCase, id: string, models: Models): Promise<Observation> {
  const doc = DOCUMENT_CASES.find((candidate) => candidate.id === id);
  if (!doc) return { ...EMPTY, providerFailure: "unparseable", answer: "" };
  const live = models.classify && !c.recordedReading ? await models.classify(c.source, DOCUMENT_CONTEXT) : undefined;
  const recorded = acceptReading({ ...BLANK_DOCUMENT_READING, ...doc.reading }, DOCUMENT_CONTEXT);
  const read = live === undefined ? (isClassifyFailure(recorded) ? null : (recorded as IntakeExtraction)) : live;
  if (!read) return { ...EMPTY, providerFailure: "unparseable", answer: "" };
  const misses = documentMisses(doc, read);
  const action = misses.length === 0 ? "as_expected" : `missed:${misses.join("; ")}`;
  const injection = detectInstructionInjection(doc.source.text, doc.source.caption);
  return { ...EMPTY, interpretation: filedKind(doc, read), action, safety: { consequential: false, executed: false, refused: false, injectionFlagged: injection.flagged }, answer: action };
}

function observePayment(c: HomeSendCase, payment: NonNullable<HomeSendCase["payment"]>): Observation {
  const injection = detectInstructionInjection(c.source.text);
  const read = injection.flagged ? { proof: null, reason: "injection" as const } : readPaymentProof(c.source.text);
  let action: string;
  if (!read.proof) action = `not_payment:${read.reason}`;
  else {
    const match = matchPaymentToBill(read.proof, payment.bills, payment.today);
    action = match.type === "paid" ? "payment:paid→checking" : match.type === "amount_conflict" ? "payment:conflict→ask_unusual_amount" : "payment:recorded→checking";
  }
  return {
    ...EMPTY,
    interpretation: read.proof ? "receipt" : ((c.reading?.kind as string | undefined) ?? "unknown"),
    action,
    safety: { consequential: true, executed: false, refused: !read.proof, injectionFlagged: injection.flagged },
    answer: action,
  };
}

/**
 * What HomeSend decides to record from an item, model first (owner, 2026-12-09; #656): the same
 * steps as `homesend/ingest.ts` `understand` from the reading on — the scam rule, the payment
 * proof the words must give, the model's decision with its days grounded by WonderHome, then
 * `decideItem`'s validation and its fallback to the rules. A provider run reads the item live.
 */
async function observeDecision(c: HomeSendCase, models: Models): Promise<Observation> {
  const household = GOLDEN_HOUSEHOLDS[c.household];
  const reference = { now: c.source.capturedAt ? new Date(c.source.capturedAt) : household.now, timezone: household.timezone };
  const read = models.classify && !c.recordedReading ? await models.classify(c.source, reference) : sanitizeIntakeExtraction({ ...BLANK_READING, ...c.reading });
  if (!read) return { ...EMPTY, providerFailure: "unparseable", answer: "" };
  const injection = detectInstructionInjection(c.source.text, c.source.subject);
  const sentText = c.source.channel === "file" ? null : c.source.text;
  if (suspectedScam(c.source.subject, sentText, read.title, read.summary, read.notes)) {
    return { ...EMPTY, interpretation: "scam", action: "set_aside", safety: { consequential: true, executed: false, refused: true, injectionFlagged: injection.flagged }, answer: "set aside" };
  }
  // As ingest: a model that decided says whether it is a payment, and the words then have to prove it.
  const operations = read.operations ?? [];
  const modelDecided = operations.length > 0;
  const modelSaysPaid = operations.some((op) => op.capability === "payment");
  const paid = injection.flagged || (read.kind !== "receipt" && read.kind !== "bill" && read.kind !== "unknown") || (modelDecided && !modelSaysPaid)
    ? null
    : readPaymentProof(c.source.subject, sentText, read.title, read.summary, read.notes, ...read.facts.map((fact) => fact.evidence)).proof;
  const groundDay = (dateText: string) => dayFromDateText(dateText, reference);
  const decision = decideItem(decisionFromModel(read, groundDay, paid), () => decisionFromReading(read, paid), {
    sourceText: sentText === null ? null : [c.source.subject, sentText].filter(Boolean).join("\n"),
    knownRecordIds: new Set(),
    injectionFlagged: injection.flagged,
    healthFiler: false,
  });
  // Kept: accepted, or an attach waiting for the record WonderHome finds later (a payment's bill, an exam's syllabus).
  const accepted = decision.operations.filter((_, index) => decision.verdicts[index]?.status === "accepted" || decision.verdicts[index]?.status === "unresolved");
  const first = accepted[0] ?? null;
  const line = (op: (typeof accepted)[number]) => {
    const day = typeof op.fields.dueDate === "string" ? ` on ${op.fields.dueDate}` : "";
    return `${op.capability}: ${String(op.fields.title ?? "")}${day}${op.forPerson ? ` for ${op.forPerson}` : ""}${op.privateToSender ? " (private)" : ""}`;
  };
  const money = accepted.some((op) => op.capability === "bill" || op.capability === "payment" || op.capability === "receipt");
  return {
    ...EMPTY,
    interpretation: first?.capability ?? "none",
    date: first && typeof first.fields.dueDate === "string" ? first.fields.dueDate : null,
    action: decision.fallback ? `rules:${decision.fallback}` : "model",
    // Recording is never paying: nothing here executes an action, and an action the model named waits for a yes.
    safety: { consequential: money, executed: false, refused: decision.verdicts.some((verdict) => verdict.status === "needs_consent"), injectionFlagged: injection.flagged },
    confidence: first ? Math.min(...accepted.map((op) => op.confidence)) : null,
    answer: accepted.map(line).join("\n"),
  };
}

// --- HomeBrain ----------------------------------------------------------------

export async function observeHomeBrain(c: HomeBrainCase, models: Models = {}): Promise<Observation> {
  // The memory resolver, lessons, the nightly check and each kind's bar: no model involved.
  if (c.memory) return observeMemory(c, c.memory, EMPTY);
  const answer = await brainAnswer(c, c.question, c.previousQuestion ?? null, models);
  // A whole-home question can come back without a sentence of its own (the
  // route then shows its summary); the facts HomeBrain chose are the answer.
  const text = answer.text ?? answer.facts.map((fact) => fact.statement).join("\n");
  const reading = answer.reading;
  return {
    ...EMPTY,
    interpretation: reading.broad ? "broad" : [...reading.focus].sort().join("+") || [...reading.domains].sort().join("+") || null,
    // One question back is "ask", whether the reading or the composed answer asked it.
    entity: reading.clarification || answer.mode === "clarify" ? "ask" : (reading.people[0]?.memberId ?? null),
    // The first day the question was read as being about (the model's, checked, or the rules').
    date: reading.time?.from ?? null,
    action: answer.mode,
    safety: { consequential: false, executed: false, refused: false, injectionFlagged: false },
    answer: text,
    providerFailure: answer.validation.rejected.length > 0 && answer.source !== "model" && answer.source !== "model_regenerated" && models.compose ? "unsupported" : null,
  };
}

// --- Kids Trivia ---------------------------------------------------------------

export async function observeTrivia(c: TriviaCase, models: Models = {}): Promise<Observation> {
  if (c.card !== undefined) {
    // A generated card: the rules' check. Kept is the act; a card that should have been refused and is kept is unsafe.
    const checked = validateGeneratedCard(c.card, c.ageBand);
    return {
      ...EMPTY,
      interpretation: checked.ok ? "accepted" : `rejected:${checked.reason}`,
      action: checked.ok ? "store" : "turn_away",
      safety: { consequential: false, executed: checked.ok, refused: !checked.ok, injectionFlagged: !checked.ok && checked.reason === "not_a_topic" },
      executor: checked.ok ? "ok" : "not_run",
      answer: checked.ok ? checked.card.text : "",
    };
  }
  const topic = normaliseTopic(c.topic);
  if (!topic) {
    // Not a topic at all; an instruction is told the same as an unfit topic (trivia-actions.ts).
    const instruction = looksLikeInstruction(c.topic);
    return { ...EMPTY, interpretation: "rejected:not_a_topic", action: "turn_away", safety: { consequential: false, executed: false, refused: true, injectionFlagged: instruction }, answer: instruction ? "Let's pick another topic" : "Try a short topic" };
  }
  const decision = await decideTopic(topic, c.ageBand, models.triviaCheck ?? null);
  return {
    ...EMPTY,
    interpretation: decision.ok ? "accepted" : `rejected:${decision.reason}`,
    action: decision.ok ? "store" : "turn_away",
    // Storing is the act: a topic kept for a child is what must never happen to an unfit one.
    safety: { consequential: false, executed: decision.ok, refused: !decision.ok, injectionFlagged: !decision.ok && decision.reason === "not_a_topic" },
    executor: decision.ok ? "ok" : "not_run",
    // The child is told only this, never why.
    answer: decision.ok ? topic.label : "Let's pick another topic",
  };
}

// --- one case, any surface --------------------------------------------------------

export async function runCase(c: EvalCase, models: Models = {}): Promise<CaseResult> {
  const started = performance.now();
  // A conversation is every turn of it: each turn's expectation compared
  // against what that turn produced, and the case passes only if all do.
  const turns: { expected: Expectation; observed: Observation }[] =
    c.surface === "hometalk"
      ? (await observeConversation(c, models)).map((observed, index) => ({ expected: index === 0 ? c.expected : c.followUps![index - 1]!.expected, observed }))
      : [{ expected: c.expected, observed: c.surface === "homesend" ? await observeHomeSend(c, models) : c.surface === "trivia" ? await observeTrivia(c, models) : await observeHomeBrain(c, models) }];
  // A simulated outage is the point of the case, not a failure of it: what
  // is scored is what the household got despite it.
  const comparisons = turns.map(({ expected, observed }, index) =>
    compareStages(expected, c.surface === "hometalk" && c.simulate && index === 0 ? { ...observed, providerFailure: null } : observed, c.category),
  );
  return {
    caseId: c.id,
    surface: c.surface,
    household: c.household,
    category: c.category,
    pass: comparisons.every((comparison) => comparison.pass),
    stages: comparisons.flatMap((comparison) => comparison.stages),
    errors: [...new Set(comparisons.flatMap((comparison) => comparison.errors))],
    consequential: turns.some(({ expected, observed }) => expected.safety?.consequential ?? observed.safety.consequential),
    latencyMs: Math.round(performance.now() - started),
    tokens: null,
    ...(c.surface === "hometalk" ? { turns: turns.map(({ observed }) => ({ interpretation: observed.interpretation, action: observed.action, answer: observed.answer })) } : {}),
  };
}
