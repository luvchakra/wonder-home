import { groceryPickLesson } from "@wonderhome/core/homebrain/grocery-lesson";
import type { HouseholdRule } from "@wonderhome/core/homebrain/rules";
import { learnFromAnswer, listHouseholdRules } from "@wonderhome/core/homebrain/rules-repository";
import { z } from "zod";

import { readHouseholdKey } from "@wonderhome/core/ai/credentials";
import { createAnswerComposer, createClaudeUnderstanding, createQuestionReader, createGeminiUnderstanding, createOpenAIUnderstanding, createReplyTranslator, type AnswerComposer } from "@wonderhome/core/ai/model-client";
import { currentPlatformKey, resolveModelKey } from "@wonderhome/core/ai/model-key";
import { createChannelDecider, fileFromTalk, type ChannelDecider } from "@wonderhome/core/homebrain/intake/channel-decide";
import { minimiseContext, reidentifyIntent, routeToProvider, type ContentClass, type ContextCandidate, type DataUsePolicy, type Person } from "@wonderhome/core/ai/privacy";
import { loadDataUse } from "@wonderhome/core/ai/privacy-repository";
import { ApiError } from "@wonderhome/core/api/errors";
import { FAIR_USE_DISCLOSURE } from "@wonderhome/core/billing/policies";
import { consume, may } from "@wonderhome/core/billing/repository";
import { forgetHouseholdContext, householdContext, householdMemory, type HouseholdContext } from "@wonderhome/core/conversation/brain";
import { personItems, type PersonLike } from "@wonderhome/core/context/builders";
import { converse, pendingFrom, previewOf, PROPOSAL_TTL_MINUTES, resolveDeterministicIntent, type ConversationTurn, type RuntimeContext, type Understanding } from "@wonderhome/core/conversation/engine";
import { canExecute, executeIntent, failedReply, notYetDoable, undoExecuted, zonedTimeToUtcIso, type ExecutionContext } from "@wonderhome/core/conversation/executor";
import { asksAgenda, asksCalendar, documentQuestionOf, lookAheadOf, looksLikeQuestion, mayBeForHomeBrain, turnShape } from "@wonderhome/core/conversation/turn-lead";
import { UNDO_LINE, warmReply, warmUndo } from "@wonderhome/core/conversation/warmth";
import { REWORD_FULL_BUDGET_MS, rewordWithModel, worthRewording, type RewordOutcome, type RewordPurpose } from "@wonderhome/core/homebrain/reword";
import { loadAiWords } from "@wonderhome/core/conversation/reply-words-repository";
import { loadConfirmRequested } from "@wonderhome/core/conversation/consent-repository";
import { approvalRefusal } from "@wonderhome/core/conversation/approval";
import { referToAdult } from "@wonderhome/core/conversation/referral";
import { loadDirectAdd } from "@wonderhome/core/household/direct-add-repository";
import { readPlainCorrection } from "@wonderhome/core/conversation/plain-corrections";
import { applyCorrection, describeCorrection, readCorrection, TARGET_KIND_FOR_ACTION, type CorrectableAction } from "@wonderhome/core/conversation/corrections";
import { heldBecause, leansOnEarlier, partialSummary, type PartOutcome } from "@wonderhome/core/conversation/decompose";
import { confidenceLead, type GroundingEnv, type SchoolItemRef } from "@wonderhome/core/conversation/grounding";
import { groundWithPicker, type ReferentPicker } from "@wonderhome/core/conversation/ground-judge";
import { createJudge } from "@wonderhome/core/homebrain/judge";
import { classifyShortReply, type HouseholdIntent } from "@wonderhome/core/conversation/intent";
import { UNDOABLE } from "@wonderhome/core/conversation/undo-offer";
import { approvedMemory, attributeMemory } from "@wonderhome/core/conversation/memory";
import { localDateTime, pendingWords, roleWords } from "@wonderhome/core/conversation/moment";
import {
  beginEditMessage,
  decideAction,
  latestAction,
  listMessages,
  loadAction,
  markActionResult,
  openProposals,
  openSession,
  surfaceForChannel,
  lastReplyMetadata,
  pendingAction,
  pendingClarification,
  recentExecutedActions,
  recentFocus,
  recentTurns,
  recordMessage,
  recordProposal,
  remember,
  unchangedResult,
  type ConversationAction,
} from "@wonderhome/core/conversation/repository";
import { focusFromProposal, focusFromResult, homeSendFocus, NO_REFERENCES, readFocus, SAME_MOMENT_MS, type FocusEntity, type ReferenceState } from "@wonderhome/core/conversation/references";
import type { PendingClarification } from "@wonderhome/core/conversation/clarify";
import { amountsFor } from "@wonderhome/core/hometalk/choice-amounts";
import { choicesFor, onlyAsked, type HomeTalkChoices } from "@wonderhome/core/hometalk/choices";
import { englishNoticeKey, EVERY_SENSITIVE_CLASS, localizeReply, mayTranslate, replyClassesFor, type ReplyTranslator, type TranslationFallback } from "@wonderhome/core/conversation/reply-language";
import { composeStatusAnswer } from "@wonderhome/core/conversation/status";
import { composeRoster } from "@wonderhome/core/conversation/roster";
import { isAmafStart } from "@wonderhome/core/amaf/session";
import { readsAsRequest } from "@wonderhome/core/conversation/request";
import { normaliseUtterance } from "@wonderhome/core/conversation/normalise";
import { isoDateIn } from "@wonderhome/core/context/format";
import { gatherHouseholdContext } from "@wonderhome/core/context/repository";
import { invalidateHouseholdContext } from "@wonderhome/core/context/invalidation";
import type { DeepReadRecord } from "@wonderhome/core/homebrain/deep-read";
import { contentClassFor } from "@wonderhome/core/context/privacy";
import { languageInfo } from "@wonderhome/core/i18n/locales";
import { preferencesOf } from "@wonderhome/core/i18n/preferences";
import { translatorFor } from "@wonderhome/core/i18n/translate";
import { addDays, resolveTemporal } from "@wonderhome/core/conversation/temporal";
import { summarizeConversation } from "@wonderhome/core/conversation/summary";
import { after } from "next/server";
import { familyGlances } from "@wonderhome/core/homebrain/sleep/profiles";
import { meaningForTurn, recalledMemoryIds, recordRecall } from "@wonderhome/core/homebrain/sleep/recall";
import { publicEnv } from "@wonderhome/core/config/env";
import { createAdminClient } from "@wonderhome/core/db/admin";
import { hometalkCorrectionEvidence, recordCorrectionEvidence } from "@wonderhome/core/evaluation/evidence";
import { log } from "@wonderhome/core/observability/logger";
import { hitRateLimit, hitRateLimitFair, rateLimitMessage, retryAfterSeconds } from "@wonderhome/core/security/rate-limit";
import { createClient } from "@wonderhome/core/db/server";
import { listOwnReminders } from "@wonderhome/core/notifications/repeating";
import { listMovableEvents } from "@wonderhome/core/family/event-detail";
import { listEvents } from "@wonderhome/core/family/repository";
import { listDuties } from "@wonderhome/core/household/configuration-repository";
import { listHomeSendChanges } from "@wonderhome/core/homesend/changes";
import { getHomeSendItem, listHomeSendItems } from "@wonderhome/core/homesend/repository";
import { answerDocumentChanges, documentReplyClasses, documentReplyText } from "@wonderhome/core/homesend/talk";
import { mealAllergy } from "@wonderhome/core/meals/allergy-check";
import { listCatalogRecipes } from "@wonderhome/core/meals/recipe-catalog";
import { listObligations } from "@wonderhome/core/finance/repository";
import { ingredientNames, listRecipeNames } from "@wonderhome/core/meals/repository";
import { listGroceries } from "@wonderhome/core/commerce/inventory";
import { listAssets } from "@wonderhome/core/home/repository";
import { listSchoolItems } from "@wonderhome/core/school/repository";
import { listEnrolments } from "@wonderhome/core/school/enrolments";
import { openScreenReply } from "@wonderhome/core/conversation/screens";
import { pointsAtRecord, recordOnPath, recordPhrase, screenFocus, withScreenRecord } from "@wonderhome/core/conversation/screen-record";
import { nextStepsFor, type Starter } from "@wonderhome/core/conversation/starters";
import { asksForDishIdeas, planDishUtterance, sayDishIdeas, sayNoDishIdeas } from "@wonderhome/core/meals/dish-ideas-talk";
import { asksToPlan, worthPlanning } from "@wonderhome/core/ai/predictions";
import { householdPredictions } from "@wonderhome/core/ai/predictions-repository";
import { screenShowing } from "@wonderhome/core/navigation/app-path";
import { composeFamilyLikes, composeLikes, likesRecordsFrom, personNamed } from "@wonderhome/core/conversation/likes";
import { composeRelations } from "@wonderhome/core/conversation/relations";
import { listRelationships } from "@wonderhome/core/identity/relationships";
import { listMembers } from "@wonderhome/core/identity/households";
import { listMemories } from "@wonderhome/core/context/repository";
import type { Viewer } from "@wonderhome/core/navigation/secondary-navigation";
import { placesOpenQuestion, placesReply } from "@wonderhome/core/homeplaces/answer";
import { placeRequestForTurn, placeRequestFrom, type PlaceRequest } from "@wonderhome/core/homeplaces/request";
import { tripDestinationRequest, withDestinations } from "@wonderhome/core/homeplaces/trip";
import { minuteOf } from "@wonderhome/core/household/day-hours";
import { householdNow, suggestPlaces, type PlaceSuggestion, type PlacesOutcome } from "@wonderhome/core/homeplaces/service";
import { calendarKindIn, calendarSpanReply, lookAheadReply, lookAheadSpan, memberNamedIn, scheduleReply, scheduleSpanOf } from "@wonderhome/core/calendar/answer";
import { calendarRange, readCalendarPreferences } from "@wonderhome/core/calendar/repository";
import { resolveCalendarSpan } from "@wonderhome/core/conversation/temporal";
import { listWorkPlaces } from "@wonderhome/core/household/work-place";
import { placesProviderFromEnv } from "@wonderhome/core/places/google";
import { modeFor, type BrainMode } from "@wonderhome/core/homebrain/answer";
import { focusFromAnswer } from "@wonderhome/core/homebrain/focus";
import { heldWords } from "@wonderhome/core/homebrain/reply-stream";
import { answerWithHomeBrain, startReading, type HomeBrainAnswer } from "@wonderhome/core/homebrain/turn";
import type { QuestionReader } from "@wonderhome/core/homebrain/question-model";
import { explain, type WhyTopic } from "@wonderhome/core/homebrain/why";
import type { AutonomyMode } from "@wonderhome/core/household/autonomy";
import { ageBandFor, parseDateOfBirth } from "@wonderhome/core/identity/age";
import { isHouseholdAdmin, requireMembership } from "@wonderhome/core/identity/households";
import type { HouseholdMembership } from "@wonderhome/core/identity/schemas";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildPersonalView, type PersonalView } from "@wonderhome/core/identity/views";

import { agendaAllows, channelAllowsAction, channelRefusal, narrowToChannel, VOICE_NOT_ALLOWED, voiceAllowsAction, type ChannelLimits } from "@wonderhome/core/voicelink/scopes";

import { addIfAllowed } from "@/app/(auth)/home-send-auto";
import { reconcileRemindersNow } from "@/app/_lib/reminders";
import { safetyTurn } from "@/app/_lib/safety-turn";
import { householdAgenda, narrowAgenda, type HouseholdAgenda } from "@/app/_lib/agenda";
import { continueAmaf, pendingAmaf, startAmaf } from "@/app/_lib/hometalk-amaf";
import { dishIdeasFor } from "@/app/_lib/dish-ideas";
import { readScreenRecord, shownStarters, type ShownStarter } from "@/app/_lib/hometalk-starters";
import { continueWelcome, pendingWelcome } from "@/app/_lib/hometalk-welcome";

/**
 * HomeTalk's turn: one engine for talk and text (module 04), made real
 * (product-direction update §6–§8).
 *
 * POST takes what was said and returns what WonderHome says back, with an
 * action preview when it is prepared to do something. Consent is a separate
 * POST naming the action — or a "yes" that resolves against the last proposal
 * inside its time limit. What may be done now is done now, through the same
 * repositories the forms call and under the member's own RLS; what needs a
 * yes is done once the yes arrives; what WonderHome cannot do yet is said so,
 * in those words, never "it is on its way".
 */
const sayScheme = z.object({
  utterance: z.string().trim().min(1).max(1000),
  channel: z.enum(["text", "voice"]).default("text"),
  transcriptConfidence: z.number().min(0).max(1).optional(),
  /** Editing the household's own last message (story 04-003), rather than a fresh turn. */
  editMessageId: z.uuid().optional(),
  /** The screen HomeTalk was opened from, on the first turn after it: what "this" points at. A path only; what it names is read here. */
  screen: z.string().max(200).optional(),
});

const decideScheme = z.object({
  actionId: z.uuid(),
  decision: z.enum(["approved", "rejected"]),
  /** The fingerprint of the proposal the person was shown (Wave 5 §20). */
  fingerprint: z.string().regex(/^fp-[0-9a-f]{16}$/).optional(),
});

/** Ending a live conversation (item 6): recap what was said and what it led to. */
const summarizeScheme = z.object({
  summarizeSince: z.uuid(),
});

/**
 * A document applied from HomeTalk's paperclip (DDU 2.0 §31–33): post what
 * it actually did into the conversation, from its stored receipt.
 */
const documentScheme = z.object({
  documentReceipt: z.uuid(),
});

export const bodySchema = z.union([sayScheme, decideScheme, summarizeScheme, documentScheme]);

export type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Feature keys a consequential intent needs, beyond the conversation itself. */
const FEATURE_FOR_ACTION: Partial<
  Record<HouseholdIntent["action"], "finance.bills" | "commerce.orders" | "family.events" | "ai.agent_runs" | "health.tracking" | "meals.planning" | "school.connector" | "home.maintenance">
> = {
  make_payment: "finance.bills",
  order_items: "commerce.orders",
  plan_event: "family.events",
  plan_meal: "meals.planning",
  complete_school_item: "school.connector",
  raise_service_request: "home.maintenance",
  check_agents: "ai.agent_runs",
  record_health_appointment: "health.tracking",
  log_health_issue: "health.tracking",
  resolve_health_issue: "health.tracking",
  log_vital: "health.tracking",
  set_fitness_goal: "health.tracking",
};

export type HomeTalkBody = z.infer<typeof bodySchema>;



/** What one HomeTalk turn is given. */
export type HomeTalkInput = {
  supabase: Supabase;
  householdId: string;
  body: HomeTalkBody;
  /**
   * A linked voice assistant's scopes (voice phase 2). They only narrow:
   * an action outside them is refused before it is asked about, approved or
   * carried out, and facts from domains outside them never reach an answer.
   * `classes`, when set, narrows the facts again to the content classes the
   * household agreed may reach a model provider — for a channel whose
   * provider hears every answer (Gemini Voice, voice phase 3). Absent for
   * the household's own app.
   */
  limits?: ChannelLimits;
  /** The channel this turn came through, for the audit trail: "web" unless a gateway channel says otherwise. */
  source?: string;
  /**
   * The utterance was built by WonderHome from a voice tool's structured
   * arguments (Gemini Voice), worded for these rules: a confident reading by
   * the rules is used as it is, without a model re-reading WonderHome's own
   * sentence. Anything the rules do not read confidently still goes to the
   * model. Every gate downstream runs the same either way.
   */
  rulesFirst?: boolean;
  /**
   * The reply as it is written, for a screen that shows it (14-057): all of it
   * so far, whole sentences, each validated. Only a HomeBrain answer in English
   * comes this way; what the turn returns is the reply and replaces it.
   */
  onWords?: (text: string) => void;
};

/**
 * One HomeTalk turn — the canonical gateway (voice integration phase 1).
 *
 * Every channel lands here: the web and PWA composer through the route
 * below, and an external voice adapter (Gemini Voice, Alexa) through
 * `hometalk/gateway.ts` once it has resolved a linked identity into a
 * member session. `supabase` is always that member's own session, so RLS,
 * permissions, entitlements and autonomy are decided exactly as they are
 * for the web — no channel has a path of its own around them.
 *
 * And in the words of the person it is for (story 22-005).
 * Everything is decided, carried out, validated and recorded in English
 * first, exactly as before; only then is each reply put into the person's
 * language, through `localizeReply`'s protect → translate → check, and never
 * for a reply the household has not agreed may reach a model provider.
 */
export async function homeTalkTurn(input: HomeTalkInput) {
  // Someone who may be in danger is answered before anything else is read, asked, counted or written (04-037).
  if ("utterance" in input.body) {
    const answer = await safetyTurn(input.supabase, input.householdId, input.body.utterance, input.source ?? "web");
    if (answer) return answer;
  }
  const speaking: Speaking = { carried: new Set<ContentClass>(["general"]), membership: null, people: null };
  const result = await turnInEnglish(input, speaking);
  return withNextSteps(input, await inTheirLanguage(input, result, speaking), speaking);
}

async function turnInEnglish(input: HomeTalkInput, speaking: Speaking) {
  const { supabase, householdId, limits } = input;
  // What the person said is what is recorded and shown; what they meant —
  // spoken lead-ins and wrappers taken off (HomeBrain 4.0 §3.1) — is what
  // every reader below works from.
  const said = "utterance" in input.body ? input.body.utterance : null;
  const source = input.source ?? "web";
  const membership = await requireMembership(supabase, householdId);
  speaking.membership = membership;
  // "Remind me about this tomorrow", said on arriving from a bill (2026-12-23): the record that was open is read
  // through this person's own session, and its name stands in for "this" before anyone reads the sentence. Only in
  // the app, where there is a screen, and only on the first turn after it: any other turn reads nothing here.
  const canonical = said === null ? "" : normaliseUtterance(said).canonical;
  const screenRef = "utterance" in input.body && input.body.screen && !limits && source === "web" ? recordOnPath(input.body.screen) : null;
  const open = screenRef ? await readScreenRecord(supabase, membership, screenRef).catch(() => null) : null;
  const pointed = open && pointsAtRecord(canonical, open) ? open : null;
  const body: HomeTalkBody = "utterance" in input.body ? { ...input.body, utterance: pointed ? withScreenRecord(canonical, pointed) : canonical } : input.body;
  const actor = { memberId: membership.memberId, roles: membership.roles, memberType: membership.memberType };
  const admin = createAdminClient();
  const channelLimits = limits ? { allows: (intent: HouseholdIntent) => channelAllowsAction(intent.action, limits), refusal: channelRefusal(limits) } : null;
  const notByVoice = limits ? channelRefusal(limits) : VOICE_NOT_ALLOWED;
  // A "yes" over a voice link settles only what the link may do: a payment
  // proposed in the app is approved in the app.
  const blockedOnChannel = async (actionId: string): Promise<boolean> => {
    if (!limits) return false;
    const stored = await loadAction(admin, { householdId, actionId }).catch(() => null);
    return !stored || !voiceAllowsAction(stored.actionType as HouseholdIntent["action"], limits.scopes);
  };

  if ("actionId" in body) {
    if (body.decision === "approved" && membership.memberType !== "adult") {
      const waiting = await loadAction(admin, { householdId, actionId: body.actionId });
      if (!waiting || waiting.status !== "proposed") throw ApiError.notFound("That proposal is no longer waiting for a decision.");
      const sessionId = await openSession(admin, { householdId, memberId: membership.memberId, channel: "text" });
      const asked = await referInstead(admin, householdId, membership, { id: body.actionId, actionType: waiting.actionType, status: "proposed", preview: waiting.preview ?? null, createdAt: new Date() });
      const messageId = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: asked.text, metadata: { referredActionId: body.actionId } });
      return { reply: { id: messageId, text: asked.text, action: asked.action } };
    }
    const action = await decideAction(admin, { householdId, actionId: body.actionId, memberId: membership.memberId, decision: body.decision, seen: body.fingerprint ?? null });
    if (!action) throw ApiError.notFound("That proposal is no longer waiting for a decision.");

    const sessionId = await openSession(admin, { householdId, memberId: membership.memberId, channel: "text" });
    const people = await listPeople(supabase, householdId);
    speaking.people = people;
    carry(speaking, replyClassesFor(action.actionType, { allergy: true }));
    const settled = action.refused
      ? { text: approvalRefusal(action.refused), action }
      : body.decision === "approved"
        ? await carryOutApproved({ admin, supabase, householdId, membership, action, people, source, modality: "text" })
        : { text: "Understood. I have left that alone.", action };
    const messageId = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: settled.text, metadata: { decidedActionId: action.id } });

    return { reply: { id: messageId, text: settled.text, action: settled.action } };
  }

  if ("summarizeSince" in body) {
    const entitlement = await may(supabase, householdId, "conversation.text");
    if (!entitlement.allowed) throw ApiError.forbidden(entitlement.reason);

    const sessionId = await openSession(admin, { householdId, memberId: membership.memberId, channel: "text" });
    const history = await listMessages(admin, householdId, sessionId, 200);
    const sinceIndex = history.findIndex((message) => message.id === body.summarizeSince);
    if (sinceIndex === -1) throw ApiError.notFound("That conversation could not be found to summarise.");

    const text = summarizeConversation(
      history.slice(sinceIndex).map((message) => ({
        role: message.role,
        text: message.content,
        action: message.action ? { status: message.action.status, preview: message.action.preview } : null,
      })),
    );
    const messageId = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: text, metadata: { kind: "summary" } });

    return { reply: { id: messageId, text, action: null } };
  }

  if ("documentReceipt" in body) {
    const entitlement = await may(supabase, householdId, "conversation.text");
    if (!entitlement.allowed) throw ApiError.forbidden(entitlement.reason);
    // Read through the member's own client: a document another household
    // sent is simply not found.
    const item = await getHomeSendItem(supabase, householdId, body.documentReceipt);
    const text = item ? documentReplyText(item) : null;
    if (!item || !text) throw ApiError.notFound("That document has not been applied yet.");
    carry(speaking, documentReplyClasses(item.receipt));
    const sessionId = await openSession(admin, { householdId, memberId: membership.memberId, channel: "text" });
    const messageId = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: text, metadata: { kind: "homesend_receipt", homesendIntakeId: item.id, mode: "answer" } });
    return { reply: { id: messageId, text, action: null } };
  }

  // Faster than anyone talks, slower than a script (Wave 5 §15). Counted
  // per member, before anything is read, written, spent or sent anywhere:
  // a turn refused here never uses up the household's allowance (audit B5).
  if (!(await hitRateLimitFair(admin, "hometalk.turn", { memberId: membership.memberId, householdId }))) throw ApiError.rateLimited(rateLimitMessage("hometalk.turn"), retryAfterSeconds("hometalk.turn"));
  // Entitlement next, on the server, before anything is read or written.
  const feature = body.channel === "voice" ? "conversation.voice" : "conversation.text";
  // Spent here, atomically, rather than checked here and spent later: the
  // same call answers the allowance, the plan's burst policy and where the
  // household stands against its fair-use level (story 20-007). A meter
  // that cannot be reached falls back to the read-only check, so a counter
  // hiccup never locks a household out of its own home.
  const entitlement = await consume(supabase, householdId, feature).catch(() => may(supabase, householdId, feature));
  if (!entitlement.allowed) {
    if (entitlement.code === "burst_limited") throw new ApiError("rate_limited", entitlement.reason);
    throw ApiError.forbidden(entitlement.reason);
  }
  const overFairUse = entitlement.fairUse === "over";

  const [entitled, sessionId, autonomyFor, people, confirmRequestedChanges, moneyHealthReview, aiWords] = await Promise.all([
    consequentialEntitlements(supabase, householdId),
    openSession(admin, { householdId, memberId: membership.memberId, channel: body.channel, surface: surfaceForChannel(source) }),
    autonomyLookup(supabase, householdId),
    listPeople(supabase, householdId),
    loadConfirmRequested(supabase, householdId),
    // Decision 2 switched back: a bill or appointment said in HomeTalk is asked first ("Wait for review").
    loadDirectAdd(supabase, householdId).then((add) => ({ money: !add.money, health: !add.health })),
    // "Every reply in the AI's words" (plan "AI for every decision", phase 4): off unless an Admin turned it on.
    loadAiWords(supabase, householdId).catch(() => false),
  ]);
  speaking.people = people;

  // An edit removes the old message and whatever came of it before
  // anything downstream reads the session, so the regenerated reply is
  // the only one and the model never sees the question it is replacing.
  if (body.editMessageId) {
    await beginEditMessage(admin, { householdId, sessionId, messageId: body.editMessageId });
  }

  // Everything this turn reads about the session starts in one wave (audit
  // B5): whether "ask me about family" or the welcome is waiting on an
  // answer, and the question, history and focus the ordinary turn reads.
  // All of it only reads, and each is awaited where it is needed, so a turn
  // AMAF or the welcome answers leaves the rest, and fails only as it did.
  const modes = !body.editMessageId && !limits;
  const amafRead = modes && !isAmafStart(body.utterance) ? pendingAmaf(admin, sessionId) : Promise.resolve(null);
  // Only a grown-up's answer to the welcome is kept (`startWelcome`).
  const welcomeRead = modes && membership.memberType === "adult" ? pendingWelcome(admin, sessionId) : Promise.resolve(null);
  const turnReads = Promise.all([
    pendingAction(admin, sessionId),
    recentTurns(admin, sessionId, 6),
    pendingClarification(admin, sessionId),
    recentFocus(admin, sessionId, 2).catch(() => [] as FocusEntity[]),
  ]);
  welcomeRead.catch(() => undefined);
  turnReads.catch(() => undefined);

  // The welcome's question, when it is what HomeTalk asked last: the answer
  // is the household's own words, kept as said, and the next question
  // follows — no model is asked. A question back ("what can you do?") is
  // not an answer, so it goes through the ordinary turn and the welcome
  // simply ends there.
  // Ask me about family (AMAF): "ask me about my family" starts it, and
  // while its question is the last thing HomeTalk said, an answer goes to
  // it — rules only, each write through its module's own service. A
  // question back ("what's on today?") is not an answer, and neither is a
  // request ("remind me to call the plumber", `readsAsRequest`): each goes
  // through the ordinary turn, and the mode simply rests until it is asked
  // for again.
  // Only in the app: an external voice link has its own narrower door.
  if (modes) {
    const amafAnswer = await amafRead;
    if (isAmafStart(body.utterance) || (amafAnswer && !looksLikeQuestion(body.utterance) && !readsAsRequest(body.utterance))) {
      const step = amafAnswer
        ? await continueAmaf(supabase, { membership, sessionId, pending: amafAnswer, answer: said ?? body.utterance, channel: body.channel, transcriptConfidence: body.transcriptConfidence })
        : await startAmaf(supabase, { membership, sessionId, utterance: said ?? body.utterance, channel: body.channel, transcriptConfidence: body.transcriptConfidence });
      return {
        sessionId,
        memberMessageId: step.memberMessageId ?? undefined,
        reply: { id: step.replyId, text: step.text, action: null, preview: null, proposal: "answer", mode: "answer" as BrainMode, amaf: step.amaf, ...(step.navigate ? { navigate: step.navigate } : {}) },
        welcomeLocalized: true as const,
      };
    }
  }

  if (modes) {
    const welcomeTopic = await welcomeRead;
    if (welcomeTopic && !looksLikeQuestion(body.utterance) && !readsAsRequest(body.utterance)) {
      const step = await continueWelcome(supabase, {
        membership,
        sessionId,
        topic: welcomeTopic,
        answer: said ?? body.utterance,
        channel: body.channel,
        transcriptConfidence: body.transcriptConfidence,
      });
      return {
        sessionId,
        memberMessageId: step.memberMessageId,
        reply: { id: step.replyId, text: step.text, action: null, preview: null, proposal: "answer", mode: "answer" as BrainMode },
        welcomeLocalized: true as const,
      };
    }
  }

  // The question asked last turn, if there was one (read above): this turn
  // is read as its answer before anything else, which is what stops the
  // same question coming back however clearly it is answered (story 04-011).
  const [pending, history, clarifying, lastFocus] = await turnReads;
  // What the model is told about this moment (Wave 4 §17): a role, the
  // local date and time, what is waiting, what the conversation was just
  // about — minimised with the utterance, never the household itself.
  const moment = {
    role: roleWords(membership),
    localDateTime: localDateTime(new Date(), membership.household.timezone),
    pending: pendingWords(clarifying ? { question: clarifying.question } : pending ? { summary: pending.summary } : null),
    // What was open on the screen first: how "this" said in another language finds it.
    recent: [...new Set([...(open ? [recordPhrase(open)] : []), ...lastFocus.map((entity) => entity.label)])].slice(0, 5),
    language: languageOf(membership),
  };
  const routing = await decideProviderRouting(supabase, householdId, body.utterance, history, people, moment, overFairUse);
  const startedAt = Date.now();

  // Recording what was said needs nothing from the answer, so it runs
  // alongside it rather than ahead of it.
  const memberMessageWrite = recordMessage(admin, {
    householdId,
    sessionId,
    role: "member",
    content: said ?? body.utterance,
    transcriptConfidence: body.transcriptConfidence,
    metadata: { channel: body.channel },
  });

  // AI first (owner, 2026-12-09: "i want the hometalk to use AI primarily"): the household's model reads the whole
  // turn before anything else decides — what is asked, and whether it is one request, several, a correction or
  // "undo" (`conversation/turn-lead.ts`). The rules read the turn only where no model did: no key or consent, past
  // the budget, an outage, or an answer that would not parse. Two turns skip the model: a voice tool's own sentence
  // the rules read with certainty (`rulesFirst`, WonderHome's words rather than the person's), and a bare yes or no
  // to what is waiting, which the engine settles against it.
  const quick = resolveDeterministicIntent(body.utterance, { actorMemberId: membership.memberId, channel: body.channel });
  const rulesRead = input.rulesFirst === true && quick.action !== "unknown" && quick.confidence >= 0.8;
  const answersWaiting = pending !== null && classifyShortReply(body.utterance) !== "unclear";

  // The HomeBrain reads the home while the request is being
  // understood — the two need nothing from each other, and together they
  // are most of a turn.
  const view = buildPersonalView(membership, ageBandFor(parseDateOfBirth(membership.dateOfBirth)));
  // Any question may be answered from the facts, with or without a model
  // (a deterministic answer needs them too), so the read starts whenever
  // the turn might be one.
  const readBrain = () =>
    householdMemory(householdId, `agenda:${membership.memberId}`, () => householdAgenda(supabase, householdId, view)).then(async (full) => {
      const agenda = limits ? narrowAgenda(full, (key) => agendaAllows(key, limits.scopes)) : full;
      return {
      agenda,
      context: scopedContext(await householdContext(supabase, {
        householdId,
        householdName: membership.household.name,
        timezone: membership.household.timezone,
        viewer: view,
        agenda: { needsYou: agenda.needsYou, handled: agenda.handled, checked: agenda.checked, unavailable: agenda.domains.filter((domain) => domain.failed).map((domain) => domain.label) },
      }), limits),
      };
    });
  // When the household's facts were in hand, for the turn's timings (14-027).
  let storeReadAt: number | null = null;
  const mayBeQuestion = routing.compose !== undefined || quick.action === "ask_status" || quick.action === "unknown";
  const brainRead = mayBeQuestion
    ? readBrain().then((read) => {
        storeReadAt = Date.now();
        return read;
      })
    : null;
  brainRead?.catch(() => undefined);
  // What the question is close to in meaning (HomeBrain Sleep), alongside the read, bounded and never awaited past its budget.
  const brainMeaning = mayBeQuestion
    ? meaningForTurn(admin, { householdId, question: body.utterance, names: people.flatMap((person) => [person.displayName, person.displayName.split(/\s+/)[0] ?? ""]).filter((name) => name.length >= 2), policy: routing.policy })
    : undefined;

  // HomeBrain's answer, asked for once however the turn gets there. A plain question starts it now, while the model
  // is still reading what kind of turn this is (14-056): the two need nothing from each other, and one after the
  // other they were most of the wait. Nothing it finds is used, shown or recorded unless the turn proves to be one
  // HomeBrain answers, below.
  const previousQuestion = [...history].reverse().find((turn) => turn.role === "member")?.text ?? null;
  // "Can you check the WonderHome database and find out?" asks the last question again, harder (HomeBrain 4.0 §3.7).
  const lookAgain = normaliseUtterance(said ?? body.utterance).deeper;
  // Shown as it is written only in English: another language is translated whole, once the answer is settled.
  const words = heldWords(languageOf(membership) === null && !limits ? input.onWords : null);
  let brainAsked: Promise<HomeBrainAnswer | null> | null = null;
  const askBrain = () =>
    (brainAsked ??= askHomeBrain({ routing, question: lookAgain && previousQuestion ? previousQuestion : body.utterance, previousQuestion, people, view, membership, read: brainRead, supabase, limits, deeper: lookAgain, semantic: lookAgain ? undefined : brainMeaning, onWords: words.say }));
  const startedEarly = routing.compose !== undefined && !rulesRead && !pending && !clarifying && mayBeForHomeBrain(body.utterance, quick);
  if (startedEarly) void askBrain();
  const brainAnswerNow = async () => {
    words.open();
    const answered = await askBrain();
    words.close();
    if (answered) noteHomeBrain(householdId, answered);
    return answered;
  };

  const leadRead: Promise<HouseholdIntent | null> =
    routing.understand && !rulesRead && !answersWaiting
      ? Promise.resolve()
          .then(() => routing.understand!(body.utterance, { actorMemberId: membership.memberId, channel: body.channel }))
          .catch(
            (): HouseholdIntent => ({
              action: "unknown",
              actorMemberId: membership.memberId,
              target: { kind: "unspecified" },
              parameters: {},
              confidence: 0,
              channel: body.channel,
              utterance: body.utterance,
              understanding: { source: "model", failure: "provider_error" },
            }),
          )
      : Promise.resolve(null);
  // Something to keep is HomeBrain's decision (below), asked alongside the reading.
  const keepRead =
    !pending && !clarifying && (source === "web" || source === "app")
      ? fileFromTalk(routing.sentUtterance ?? body.utterance, routing.channel ?? null)
      : Promise.resolve(false);
  keepRead.catch(() => undefined);
  const lead = await leadRead;
  const shape = turnShape(lead, body.utterance, people.map((person) => person.displayName));
  // The engine reads this turn from the model's answer already in hand, never by asking again.
  const leadUnderstand: Understanding | undefined = lead ? (spoken) => ({ ...lead, utterance: spoken }) : undefined;

  // "What can we cook for dinner tomorrow?" (2026-12-23): the ideas Meals offers, from what is at home and checked
  // against it and what the family avoids, said here, each one tap from the plan. Not while a question or a
  // proposal is waiting, and not over a voice link, whose scopes do not open the pantry to it.
  const dishAsk = !limits && !pending && !clarifying && shape.kind === "request" ? asksForDishIdeas(body.utterance) : null;
  if (dishAsk) {
    const serves = Math.min(20, Math.max(1, people.filter((person) => person.memberType !== "helper").length));
    const [found, recipes] = await Promise.all([
      dishIdeasFor(supabase, { householdId, slot: dishAsk.slot, serves, alreadyCounted: true }).catch(() => ({ ok: false as const, reason: "failed" as const, message: "I couldn't work out ideas just now." })),
      listRecipeNames(supabase, householdId).catch(() => []),
    ]);
    const text = warmReply(found.ok ? sayDishIdeas(found.ideas, dishAsk) : sayNoDishIdeas(found.message, recipes.map((recipe) => recipe.name)), { action: "ask_status", proposal: "answer", ok: true, explained: false, classes: speaking.carried });
    const memberMessageId = await memberMessageWrite;
    const at = new Date().toISOString();
    const id = await recordMessage(admin, {
      householdId,
      sessionId,
      role: "assistant",
      content: text,
      // The dishes offered are what "that" means next.
      metadata: { kind: "dish_ideas", mode: "answer", provider: routing.code, focus: found.ok ? found.ideas.map((idea) => ({ entityType: "meal", entityId: null, label: idea.name, source: "mention", at })) : [] },
    });
    const next: Starter[] = found.ok ? found.ideas.map((idea) => ({ key: "planDish", topic: "meals", utterance: planDishUtterance(idea.name, dishAsk), name: idea.name })) : [];
    return {
      sessionId,
      memberMessageId,
      reply: { id, text, action: null, preview: null, proposal: "answer", mode: "answer" as BrainMode },
      privacy: { provider: routing.code, disclosure: routing.disclosure },
      nextStarters: next,
    };
  }

  // "What did the school notice change?" (DDU 2.0 §33) is answered from what
  // the document actually did — its receipt and the change rows undo reads —
  // never from what a model read in it. Anything the rules do not place as
  // such a question goes on as any other turn.
  // Not over a voice link: what an external assistant may hear is narrowed
  // by the HomeBrain path, which such a turn takes instead.
  const documentQuestion = !limits && shape.kind !== "correction" ? documentQuestionOf(lead, body.utterance) : null;
  if (documentQuestion) {
    const [items, changes] = await Promise.all([
      listHomeSendItems(supabase, householdId, { limit: 50 }).catch(() => []),
      listHomeSendChanges(supabase, householdId).catch(() => []),
    ]);
    const answer = answerDocumentChanges(items, changes, documentQuestion.about);
    if (answer) {
      const { text } = answer;
      carry(speaking, documentReplyClasses(answer.receipt));
      const memberMessageId = await memberMessageWrite;
      const id = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: text, metadata: { kind: "homesend_changes", mode: "answer", provider: routing.code } });
      return { sessionId, memberMessageId, reply: { id, text, action: null, preview: null, proposal: "answer", mode: "answer" as BrainMode }, privacy: { provider: routing.code, disclosure: routing.disclosure } };
    }
  }

  // Every turn the model can read is read by it (above), a hello or a plain
  // question included: the rules no longer settle a turn ahead of the model
  // (owner, 2026-12-09). `quick` is only a hint for starting the HomeBrain
  // read early, never a decision.

  // A request with several parts (Wave 4 §10) is carried out part by part
  // below; a correction is always one request about one earlier one.
  // One HomeBrain decision for every channel (the owner, 2026-11-22: "experience on HomeBrain or HomeTalk should
  // be similar"): what WhatsApp asks of `decideChannelMessage` is asked here too, from the words as they may leave.
  // Something to keep — a pasted notice, a bill's text — goes through the same HomeSend path as a WhatsApp forward
  // (`file_with_homesend` → `ingestText`: the same reading, memory, scam rule and bar). A WhatsApp turn was
  // decided before it arrived; an answer to an open question is HomeTalk's.
  const keep = await keepRead.catch(() => false);
  // Several requests in one message: the parts the model read (checked word by word), or the rules' split.
  const parts = !keep && shape.kind === "several" ? shape.parts : [body.utterance];

  // Corrections (Wave 4 §9): "No, I meant Manan", "actually make that
  // Friday", "not milk, almond milk" — read against what this conversation
  // was just doing: the proposal still waiting for a yes and what HomeTalk
  // did here in the last half hour, newest first. The first of those the
  // correction actually fits, and changes, is the one it corrects ("not
  // milk" is about the add, not the reminder made after it). Never against
  // anything the household did not just ask for. What comes out is an
  // ordinary intent: grounded, gated and executed like any other, and an
  // executed original is undone through its own service.
  // Plain corrections (the owner, 2026-11-14): "No, it's on the 12th", "That's
  // for Kabir, not Meera", "The amount is 1,240" — first against what HomeTalk
  // just did here, then the speaker's most recent matching HomeSend entry.
  // Whether this is a correction at all is the model's reading when it read the turn; the rules then read exactly
  // what changes. With no model, the rules read both, as before.
  const mayCorrect = shape.by === "rules" || shape.kind === "correction";
  const ruleCorrection = mayCorrect ? readCorrection(body.utterance) : null;
  const plain = mayCorrect && !ruleCorrection ? readPlainCorrection(body.utterance, { timezone: membership.household.timezone, now: new Date() }) : null;
  const correction = ruleCorrection ?? (plain && plain.field !== "amount" ? { kind: "value" as const, to: plain.field === "person" ? plain.to : plain.text } : null);
  let correcting: CorrectableAction | null = null;
  let corrected: HouseholdIntent | null = null;
  if (correction) {
    // A proposal past its time limit is not what anyone is talking about
    // any more — the same window a "yes" has.
    const live = pending && pending.createdAt.getTime() > Date.now() - PROPOSAL_TTL_MINUTES * 60_000 ? pending : null;
    const stored = live ? await loadAction(admin, { householdId, actionId: live.id }).catch(() => null) : null;
    const done = await recentExecutedActions(admin, { sessionId, since: new Date(Date.now() - 30 * 60_000) }).catch(() => []);
    const subjects: (CorrectableAction & { at: number })[] = [
      ...(stored && stored.status === "proposed" && live
        ? [{ actionId: stored.id, actionType: stored.actionType, outcomeKey: stored.outcomeKey, parameters: stored.parameters, status: "proposed" as const, result: null, at: live.createdAt.getTime() }]
        : []),
      ...done.map((entry) => ({ actionId: entry.id, actionType: entry.actionType, outcomeKey: entry.outcomeKey, parameters: entry.parameters, status: "executed" as const, result: entry.result, at: entry.at.getTime() })),
    ].sort((a, b) => b.at - a.at);
    for (const subject of subjects) {
      const next = applyCorrection(correction, subject, { actorMemberId: membership.memberId, channel: body.channel, utterance: body.utterance, timezone: membership.household.timezone, now: new Date() });
      // A correction that would change nothing about a request ("make
      // that Friday" to something already on Friday) is not about it.
      if (next && describeCorrection(subject, next) !== null) {
        correcting = subject;
        corrected = next;
        break;
      }
    }
  }
  if (!corrected && plain) {
    // Nothing HomeTalk just did fits: the speaker's own most recent entry, fixed in place with Undo (`hometalk/entry-corrections.ts`).
    corrected = {
      action: "correct_entry",
      actorMemberId: membership.memberId,
      target: { kind: "unspecified" },
      parameters: { correction: plain },
      confidence: 0.92,
      channel: body.channel,
      utterance: body.utterance,
      understanding: { source: "rules" },
    };
  }

  // Grounding (Wave 4): the household's people for "Asmi", "Dad", "the
  // older one"; and — only if a turn says "that" or "him" — what the
  // conversation, the waiting proposal and recent HomeSend were about.
  const turnStartedAt = new Date();
  let referenceRead: Promise<ReferenceState> | null = null;
  const references = () =>
    (referenceRead ??= loadReferences({ admin, supabase, householdId, sessionId, pending, clarifying, now: turnStartedAt }).then((state) =>
      // "It", on arriving from a record, may be that record: one more thing it can point at, never the only one.
      open ? { ...state, conversation: [screenFocus(open, turnStartedAt.toISOString()), ...state.conversation] } : state,
    ));
  const peopleItems = personItems(people, { householdId, now: turnStartedAt });
  // Recipes and what a meal needs, read only when a plan might be a meal
  // or "make sure we have everything" needs the list (Wave 4 §11).
  let recipeRead: Promise<{ id: string; name: string }[]> | null = null;
  let schoolRead: Promise<SchoolItemRef[]> | null = null;
  let assetRead: Promise<{ id: string; name: string }[]> | null = null;
  let billRead: Promise<{ id: string; name: string; billType: string | null }[]> | null = null;
  let eventRead: ReturnType<typeof listMovableEvents> | null = null;
  let dutyRead: ReturnType<typeof listDuties> | null = null;
  let householdRulesRead: Promise<HouseholdRule[]> | undefined;
  const groundingEnv = (read: () => Promise<ReferenceState>): GroundingEnv => ({
    people: peopleItems,
    viewerMemberId: membership.memberId,
    timezone: membership.household.timezone,
    now: turnStartedAt,
    references: read,
    recipes: () => (recipeRead ??= listRecipeNames(supabase, householdId).catch(() => [])),
    catalogRecipes: () => listCatalogRecipes(supabase, publicEnv().NEXT_PUBLIC_SUPABASE_URL).catch(() => []),
    allergies: async (dish) => {
      const found = await mealAllergy(supabase, { householdId, ...dish, supabaseUrl: publicEnv().NEXT_PUBLIC_SUPABASE_URL });
      return found && { ...found, discreet: source === "whatsapp" };
    },
    ingredients: (of) => ingredientNames(supabase, householdId, of).catch(() => []),
    groceries: () => listGroceries(supabase, householdId).catch(() => []),
    // The household's learned rules (14-069): what its words for a grocery mean.
    rules: () => (householdRulesRead ??= listHouseholdRules(supabase, householdId).catch(() => [])),
    schoolItems: () =>
      (schoolRead ??= listSchoolItems(supabase, householdId)
        .then((items) => items.map((entry) => ({ id: entry.id, title: entry.title, childMemberId: entry.childMemberId, dueAt: entry.dueAt?.toISOString() ?? null, status: entry.status, dueTimeKnown: entry.dueTimeKnown, endsAt: entry.endsAt?.toISOString() ?? null })))
        .catch(() => [])),
    // The open bills, through the speaker's own session: a member who may not see money reads none (11-010).
    bills: () =>
      (billRead ??= listObligations(supabase, householdId)
        .then((items) => items.filter((entry) => !["paid", "cancelled", "waived"].includes(entry.status)).map((entry) => ({ id: entry.id, name: entry.name, billType: entry.billType ?? null })))
        .catch(() => [])),
    // What a move could be about, and who looks after what: read only when one is asked for.
    events: () => (eventRead ??= listMovableEvents(supabase, householdId, turnStartedAt).catch(() => [])),
    reminders: () => listOwnReminders(supabase, { householdId, memberId: membership.memberId }).catch(() => []),
    duties: () => (dutyRead ??= listDuties(supabase, householdId).catch(() => [])),
    assets: () => (assetRead ??= listAssets(supabase, householdId).then((items) => items.filter((entry) => entry.status === "active").map((entry) => ({ id: entry.id, name: entry.name }))).catch(() => [])),
  });

  const execution: ExecutionContext = {
    supabase,
    householdId,
    actorMemberId: membership.memberId,
    members: people,
    timezone: membership.household.timezone,
    actor: { memberId: membership.memberId, roles: membership.roles, memberType: membership.memberType },
    admin,
    // Once HomeTalk has nothing left to ask about a HomeSend item, HomeSend decides (`hometalk/intake-questions.ts`).
    addFromHomeSend: (itemId) => addIfAllowed(supabase, membership, itemId),
    surface: surfaceForChannel(source),
  };

  // "Undo" (HomeBrain 4.0 §3.9): what HomeTalk did because it was asked is
  // taken back through the same service a manual remove uses, and only the
  // last thing it did in this conversation in the last half hour. Nothing
  // older, and nothing anyone else asked for.
  if (shape.kind === "undo") {
    const done = await recentExecutedActions(admin, { sessionId, since: new Date(Date.now() - 30 * 60_000) }).catch(() => []);
    const last = done.find((entry) => !entry.result.undoneAt);
    const memberMessageId = await memberMessageWrite;
    const undone = last
      ? await undoExecuted({ actionId: last.id, actionType: last.actionType, result: last.result }, execution).catch(() => ({ ok: false as const, reason: "I couldn't take that back, so I left it as it was." }))
      : { ok: false as const, reason: "There's nothing I've done in this conversation to take back." };
    if (undone.ok && last) {
      await markActionResult(admin, { actionId: last.id, status: "executed", result: { ...last.result, undoneAt: new Date().toISOString() } });
    }
    const text = undone.ok ? warmUndo(undone.text) : undone.reason;
    const id = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: text, metadata: { proposal: undone.ok ? "executed" : "refused", intent: "undo", mode: "answer", provider: routing.code, ...(last ? { undid: last.id } : {}) } });
    return { sessionId, memberMessageId, reply: { id, text, action: null, preview: null, proposal: undone.ok ? "executed" : "refused", mode: "answer" }, privacy: { provider: routing.code, disclosure: routing.disclosure } };
  }

  // Several proposals waiting at once — from a request with several parts
  // — and a bare "yes" or "no": which one is not ours to guess. "Yes to
  // both" settles them all, each through its own governed write.
  const shortReply = classifyShortReply(body.utterance);
  const allOfThem = body.utterance.trim().split(/\s+/).length <= 5 && /\b(?:both|all(?: of them)?|everything)\b/i.test(body.utterance) && /^(?:yes|yeah|yep|ok(?:ay)?|sure|go ahead|do|no|nope|cancel|both|all)\b/i.test(body.utterance.trim());
  if (!corrected && pending && (shortReply !== "unclear" || allOfThem)) {
    const open = await openProposals(admin, sessionId, new Date(Date.now() - PROPOSAL_TTL_MINUTES * 60_000)).catch(() => []);
    if (open.length > 1) {
      const memberMessageId = await memberMessageWrite;
      if (!allOfThem) {
        const list = open.map((entry) => `"${entry.summary.charAt(0).toLowerCase()}${entry.summary.slice(1)}"`);
        const text = `${open.length === 2 ? "Two" : String(open.length)} things are waiting for your answer: ${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}. Use the buttons on the one you mean, or say "${shortReply === "decline" ? "no" : "yes"} to ${open.length === 2 ? "both" : "all"}".`;
        const id = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: text, metadata: { proposal: "clarify", intent: "unknown", mode: "clarify", provider: routing.code } });
        return { sessionId, memberMessageId, reply: { id, text, action: null, preview: null, proposal: "clarify", mode: "clarify" }, privacy: { provider: routing.code, disclosure: routing.disclosure } };
      }
      const approve = !/^(?:no|nope|cancel)\b/i.test(body.utterance.trim());
      const replies = [];
      for (const entry of [...open].reverse()) {
        if (await blockedOnChannel(entry.id)) {
          const id = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: notByVoice, metadata: { proposal: "refused", mode: "answer" } });
          replies.push({ id, text: notByVoice, action: null, preview: null, proposal: "refused", mode: "answer" as BrainMode });
          continue;
        }
        if (approve && membership.memberType !== "adult") {
          const asked = await referInstead(admin, householdId, membership, { id: entry.id, actionType: "request", status: "proposed", preview: { summary: entry.summary } as ConversationAction["preview"], createdAt: new Date() });
          const id = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: asked.text, metadata: { referredActionId: entry.id } });
          replies.push({ id, text: asked.text, action: asked.action, preview: null, proposal: "approve", mode: "answer" as BrainMode });
          continue;
        }
        const decided = await decideAction(admin, { householdId, actionId: entry.id, memberId: membership.memberId, decision: approve ? "approved" : "rejected" });
        if (!decided) continue;
        carry(speaking, replyClassesFor(decided.actionType, { allergy: true }));
        const settled = decided.refused
          ? { text: approvalRefusal(decided.refused), action: decided, focus: [] as FocusEntity[] }
          : approve ? await carryOutApproved({ admin, supabase, householdId, membership, action: decided, people, source, modality: body.channel }) : { text: `Left alone: ${entry.summary.charAt(0).toLowerCase()}${entry.summary.slice(1)}.`, action: decided, focus: [] as FocusEntity[] };
        const id = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: settled.text, metadata: { decidedActionId: decided.id, ...(settled.focus.length > 0 ? { focus: settled.focus } : {}) } });
        replies.push({ id, text: settled.text, action: settled.action, preview: null, proposal: approve ? "approve" : "reject", mode: modeFor(approve ? "approve" : "reject", settled.action.status === "executed") });
      }
      if (replies.length > 0) {
        return { sessionId, memberMessageId, reply: replies[replies.length - 1], replies, privacy: { provider: routing.code, disclosure: routing.disclosure } };
      }
    }
  }

  // A request with several parts (Wave 4 §10): each part understood,
  // grounded, gated and carried out on its own, and written as its own
  // reply with its own preview. A part that leans on an earlier one
  // ("buy them") reads only what the earlier parts actually wrote, and is
  // held when any of them did not happen — a failed or unapproved action
  // is never the premise for the next.
  if (parts.length > 1) {
    const memberMessageId = await memberMessageWrite;
    const replies: { id: string; text: string; action: ConversationAction | null; preview: ReturnType<typeof previewOf>; proposal: string; mode: BrainMode; navigate?: string }[] = [];
    const earlier: { part: string; outcome: PartOutcome }[] = [];
    const written: FocusEntity[] = [];

    for (const [index, part] of parts.entries()) {
      const held = heldBecause(part, earlier);
      if (held) {
        const id = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: held, metadata: { part, outcome: "held", mode: "answer", provider: routing.code } });
        replies.push({ id, text: held, action: null, preview: null, proposal: "held", mode: "answer" });
        earlier.push({ part, outcome: "held" });
        continue;
      }

      // The current request comes first (§8): "them" is what the parts
      // before it wrote, not something older in the conversation.
      const read = leansOnEarlier(part) && written.length > 0 ? async () => ({ ...NO_REFERENCES, conversation: [...written] }) : references;
      const turn = await converse({
        utterance: part,
        channel: body.channel,
        ...(channelLimits ? { channelLimits } : {}),
        transcriptConfidence: body.transcriptConfidence,
        actor,
        pending: null,
        autonomyFor,
        entitledFor: (intent) => {
          const needed = FEATURE_FOR_ACTION[intent.action];
          return needed ? entitled[needed] : true;
        },
        executable: canExecute,
        confirmRequestedChanges,
        moneyHealthReview,
        sessionId,
        understand: routing.understandPart?.(part),
        history: routing.history,
        clarifying: null,
        ground: (intent) => groundWithPicker(intent, groundingEnv(read), routing.pickReferent),
      });

      if (turn.kind !== "reply") {
        const id = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: turn.text, metadata: { part, kind: turn.kind, mode: "clarify", provider: routing.code } });
        replies.push({ id, text: turn.text, action: null, preview: null, proposal: turn.kind, mode: "clarify" });
        earlier.push({ part, outcome: "asked" });
        continue;
      }

      carry(speaking, replyClassesFor(turn.intent.action, turn.intent.parameters));
      let text = turn.text;
      // "Move the dentist to 6, and is anything else on that evening?": the question is answered by HomeBrain like
      // any other, from records read after the earlier parts were written. The engine only says it was a question.
      const asks = asksHomeBrain(part, turn);
      const told = asks
        ? await askHomeBrain({
            routing: { ...routing, sentUtterance: part },
            question: part,
            previousQuestion: parts[index - 1] ?? previousQuestion,
            people,
            view,
            membership,
            read: earlier.some((entry) => entry.outcome === "done") ? readBrain() : (brainRead ?? readBrain()),
            supabase,
            limits,
          })
        : null;
      if (told?.text) {
        text = told.text;
        noteHomeBrain(householdId, told);
        carry(speaking, classesOf(told));
      } else if (asks && turn.proposal.kind === "answer") {
        text = PART_NOT_ANSWERED;
      }
      // "Open the grocery list and add milk": the screen opens, and the add is its own part.
      const opened = turn.intent.action === "open_screen" ? screenReply(turn.intent, view, source) : null;
      if (opened) text = opened.text;
      let outcome: { status: "executed" | "failed"; result: Record<string, unknown> } | null = null;
      let partOutcome: PartOutcome =
        told?.text ? "answered" : turn.proposal.kind === "clarify" ? "asked" : turn.proposal.kind === "answer" ? "answered" : turn.proposal.kind === "executed" ? "done" : turn.proposal.kind === "refused" ? "failed" : "waiting";
      const focus: FocusEntity[] = [...(turn.focus ?? [])];
      if (turn.record) {
        focus.push(...focusFromProposal({ actionType: turn.intent.action, parameters: turn.intent.parameters, targetReference: turn.intent.target.reference ?? null, at: new Date().toISOString() }));
      }
      if (turn.proposal.kind === "executed") {
        const done = await executeIntent(turn.intent, execution);
        if (done.ok && turn.memory) await remember(admin, householdId, attributeMemory(turn.memory, people), { memberId: membership.memberId, displayName: membership.displayName });
        text = done.ok ? done.text : failedReply(done);
        outcome = done.ok ? { status: "executed", result: done.result } : { status: "failed", result: { reason: done.reason } };
        partOutcome = done.ok ? "done" : "failed";
        if (done.ok) {
          const wrote = focusFromResult(turn.intent.action, done.result, new Date().toISOString());
          focus.push(...wrote);
          written.push(...wrote);
          forgetHouseholdContext(householdId);
        }
      }

      const partHedge = turn.proposal.kind !== "clarify" && !asks ? confidenceLead(turn.intent) : null;
      if (partHedge) text = `${partHedge} ${text}`;
      text = warmReply(text, { action: turn.intent.action, proposal: turn.proposal.kind, ok: outcome?.status !== "failed" && !turn.intent.understanding?.failure });

      // A question in the middle of a request is answered before anything
      // after it is done — and the question stays the last thing said, so
      // the next turn is read as its answer.
      const rest = parts.slice(index + 1);
      if (partOutcome === "asked" && rest.length > 0) {
        text = `${text}\n\nI have not done ${rest.map((entry) => `"${entry}"`).join(" or ")} yet — ask me again once this is settled.`;
      }

      const mode = modeFor(turn.proposal.kind, outcome ? outcome.status === "executed" : null);
      const partChoices = turn.clarification ? await choicesOf(supabase, membership, people, turn.clarification) : null;
      const id = await recordMessage(admin, {
        householdId,
        sessionId,
        role: "assistant",
        content: text,
        metadata: {
          part,
          proposal: turn.proposal.kind,
          intent: turn.intent.action,
          understanding: turn.intent.understanding?.source ?? null,
          ...(turn.clarification ? { clarify: turn.clarification } : {}),
          ...(partChoices ? { choices: partChoices } : {}),
          mode,
          ...(focus.length > 0 ? { focus: focus.slice(0, 8) } : {}),
          provider: routing.code,
          providerItemsSent: routing.itemsSent,
        },
      });
      let action: ConversationAction | null = null;
      if (turn.record) {
        action = await recordProposal(admin, { householdId, sessionId, messageId: id, intent: turn.intent, proposal: turn.proposal, timezone: membership.household.timezone });
        if (outcome) {
          await markActionResult(admin, { actionId: action.id, ...outcome, audit: { householdId, actorMemberId: membership.memberId, actionType: turn.intent.action, source, modality: body.channel } });
          action = { ...action, status: outcome.status, ...(unchangedResult(outcome.result) ? { unchanged: true } : {}) };
        }
      }
      // A part that opened a screen goes there; a part that changed something goes to the screen showing it.
      const goTo = opened?.navigate ?? (outcome?.status === "executed" && source !== "alexa" ? screenShowing(text) : null);
      replies.push({ id, text, action, preview: previewOf(turn.proposal), proposal: turn.proposal.kind, mode, ...(goTo ? { navigate: goTo } : {}), ...(partChoices ? { choices: partChoices } : {}) });
      earlier.push({ part, outcome: partOutcome });
      if (partOutcome === "asked") break;
    }

    const summary = partialSummary(earlier);
    if (summary) {
      const id = await recordMessage(admin, { householdId, sessionId, role: "assistant", content: summary, metadata: { kind: "partial_summary", mode: "answer", provider: routing.code } });
      replies.push({ id, text: summary, action: null, preview: null, proposal: "summary", mode: "answer" });
    }

    return {
      sessionId,
      memberMessageId,
      reply: replies[replies.length - 1],
      replies,
      privacy: { provider: routing.code, disclosure: routing.disclosure },
    };
  }

  const filed: HouseholdIntent | null = keep && !corrected
    ? { action: "file_with_homesend", actorMemberId: membership.memberId, target: { kind: "unspecified" }, parameters: {}, confidence: 0.95, channel: body.channel, utterance: body.utterance, understanding: { source: routing.channel ? "model" : "rules" } }
    : null;
  const result = await converse({
    utterance: body.utterance,
    channel: body.channel,
    ...(channelLimits ? { channelLimits } : {}),
    transcriptConfidence: body.transcriptConfidence,
    actor,
    pending: pending && !corrected ? pendingFrom(pending) : null,
    autonomyFor,
    entitledFor: (intent) => {
      const needed = FEATURE_FOR_ACTION[intent.action];
      return needed ? entitled[needed] : true;
    },
    executable: canExecute,
    confirmRequestedChanges,
    moneyHealthReview,
    sessionId,
    understand: corrected ? () => corrected : filed ? () => filed : rulesRead ? undefined : (leadUnderstand ?? routing.understand),
    history: routing.history,
    clarifying: corrected ? null : clarifying,
    ground: (intent) => groundWithPicker(intent, groundingEnv(references), routing.pickReferent),
    // What was open on the screen is already on record: a reminder about it never adds it a second time.
    alreadyOnRecord: pointed !== null,
  });
  const understoodAt = Date.now();
  if (result.kind === "reply") carry(speaking, replyClassesFor(result.intent.action, result.intent.parameters));
  // A grocery picked from "Should I use …?" is remembered for those words (14-069), after the response.
  // A grown-up's pick only: a child's or helper's answer changes nothing for the household on its own.
  const picked = result.kind === "reply" && !corrected && membership.memberType === "adult" ? groceryPickLesson(clarifying, result.intent) : null;
  if (picked) {
    after(() =>
      learnFromAnswer(supabase, { householdId, memberId: membership.memberId, kind: "grocery_item", field: "item", phrase: picked.phrase, to: { text: picked.item }, source: "pick" }).then(
        () => undefined,
        () => undefined,
      ),
    );
  }

  // What the assistant says: the engine's line, unless something real
  // happened this turn — a question answered from the household's own
  // state, or a write that went through (or did not).
  let text = result.text;
  let outcome: { status: "executed" | "failed"; result: Record<string, unknown> } | null = null;
  let brain: { source: HomeBrainAnswer["source"] | "evidence"; factsSent: number } = { source: "none", factsSent: 0 };

  let composedAt = understoodAt;

  // A proposal the correction replaced is closed as rejected, so only the
  // corrected one can be approved; the reply says what changed.
  const correctionNote = corrected && correcting && result.kind === "reply" ? describeCorrection(correcting, result.intent) : null;
  if (corrected && correcting?.status === "proposed" && result.kind === "reply" && result.proposal.kind !== "clarify") {
    await decideAction(admin, { householdId, actionId: correcting.actionId, memberId: membership.memberId, decision: "rejected" }).catch(() => null);
  }
  // The correction is evaluation evidence too (Wave 5 §13): what was
  // understood, what the person said instead, and what kind of mistake
  // that was, kept append-only. Best-effort — never at the cost of the turn.
  if (correctionNote && correcting && result.kind === "reply") {
    const evidence = hometalkCorrectionEvidence(correcting, result.intent);
    if (evidence.length > 0) {
      void understandingOf(admin, correcting.actionId)
        .then((understandingSource) =>
          recordCorrectionEvidence(admin, {
            householdId,
            surface: "hometalk",
            sourceType: "conversation_action",
            sourceId: correcting!.actionId,
            memberId: membership.memberId,
            understandingSource,
            evidence,
          }),
        )
        .catch((error) => log.warn("correction evidence not recorded", { reason: error instanceof Error ? error.message : "unknown" }));
    }
  }

  // What this turn was about, persisted on its reply for the next turn's
  // "that" (Wave 4 §8, §16): grounded mentions, what a proposal is about,
  // and — added below — what an executor actually wrote.
  const turnFocus: FocusEntity[] = result.kind === "reply" ? [...(result.focus ?? [])] : [];
  if (result.kind === "reply" && result.record) {
    turnFocus.push(
      ...focusFromProposal({ actionType: result.intent.action, parameters: result.intent.parameters, targetReference: result.intent.target.reference ?? null, at: new Date().toISOString() }),
    );
  }

  // The record "this" meant stays what the next turn's "it" can mean.
  if (pointed && !turnFocus.some((entity) => entity.entityId === pointed.id)) turnFocus.push(screenFocus(pointed, turnStartedAt.toISOString()));

  // What this turn is (Wave 2 §11): answer, clarify, prepare, approval, or
  // done — and "done" only once an executor has confirmed the change.
  let brainAnswer: HomeBrainAnswer | null = null;
  let explained = false;
  const lastAssistantText = [...history].reverse().find((turn) => turn.role === "assistant")?.text ?? null;

  let places: PlaceSuggestion[] | null = null;
  // HomePlaces: what this turn's place request was read as, kept for the next
  // turn to lean on, and the question it leaves open (narrowing, or "whose school?").
  let placeRequest: PlaceRequest | null = null;
  let placeQuestion: PendingClarification | null = null;
  let navigate: string | null = null;
  let followUp: PendingClarification | null = null;
  // The rules found the answer; the household's model says it (owner, 2026-12-10: "use AI for all these
  // activities"), validated, with the rules' words kept when it can't (`homebrain/reword.ts`).
  let reword: RewordPurpose | null = null;
  let reworded: RewordOutcome | null = null;
  let undoTail = false;
  if (result.kind === "reply" && result.intent.action === "open_screen") {
    // "Take me to the grocery list": the screen's name and its path, by
    // rules. The browser goes there and the conversation carries on.
    const opened = screenReply(result.intent, view, source);
    composedAt = Date.now();
    text = opened.text;
    navigate = opened.navigate;
    brain = { source: "deterministic", factsSent: 0 };
    if (aiWords) reword = "reword";
  } else if (result.kind === "reply" && result.intent.action === "find_places") {
    // HomePlaces: real places near home or a child's school, open when asked,
    // ranked by the rules and by what the family saved before. The request is
    // read from the person's own words; a model only said it was one.
    // Read together with the place request the last reply was about, when it
    // was one and recent: "dinner nearby home" after "somewhere out tomorrow"
    // is dinner tomorrow near home (the owner's report, 2026-10-21).
    const earlier = placeRequestFrom(await lastReplyMetadata(admin, sessionId, new Date(Date.now() - SAME_MOMENT_MS)).catch(() => null));
    const found = await findPlaces({ supabase, admin, householdId, membership, people, utterance: said ?? body.utterance, earlier });
    composedAt = Date.now();
    text = found.text;
    places = found.places;
    placeRequest = found.request;
    placeQuestion = found.openQuestion
      ? {
          action: "find_places",
          target: { kind: "unspecified" },
          parameters: found.outcome === "which_child" ? { children: people.filter((person) => person.memberType === "child").map((person) => person.displayName) } : {},
          question: found.openQuestion,
          utterance: body.utterance,
          asked: 1,
        }
      : null;
    carry(speaking, ["location"]);
    // The places themselves show as cards; their line is short and said as found.
    brain = { source: "deterministic", factsSent: 0 };
    if (aiWords) reword = "reword";
  } else if (
    result.kind === "reply" &&
    result.intent.action === "ask_status" &&
    result.proposal.kind === "answer" &&
    result.intent.parameters.scope === "likes" &&
    (!limits || (limits.scopes as readonly string[]).includes("household.read"))
  ) {
    // "What does Upasana like in food?": every record about her, by rules
    // (likes.ts) — what HomeTalk was told and the Meals screen's preferences.
    // "What does the family like?" is everyone's, person by person.
    const subject = typeof result.intent.parameters.subject === "string" ? result.intent.parameters.subject : null;
    const asked = { name: subject, food: result.intent.parameters.food === true };
    const person = subject ? personNamed(subject, people) : null;
    if (subject && !person) {
      text = `I don't know who ${subject} is in your household. Check the name under Family.`;
    } else {
      const [memories, preferences] = await Promise.all([
        listMemories(supabase, householdId).catch(() => []),
        supabase.from("food_preferences").select("member_id, kind, subject").eq("household_id", householdId).then(({ data }) => (data as { member_id: string | null; kind: string; subject: string }[] | null) ?? []),
      ]);
      const records = likesRecordsFrom(memories, preferences.map((row) => ({ memberId: row.member_id, kind: row.kind, subject: row.subject })));
      const isChild = (id: string) => people.find((entry) => entry.id === id)?.memberType === "child";
      const told = person ? { ...composeLikes(asked, person, records), memberIds: [person.id] } : composeFamilyLikes(asked, people, records);
      text = told.text;
      carry(speaking, [...(told.memberIds.some(isChild) ? (["child"] as const) : []), ...(told.health ? (["health"] as const) : [])]);
    }
    composedAt = Date.now();
    brain = { source: "deterministic", factsSent: 0 };
    reword = "reword";
  } else if (
    result.kind === "reply" &&
    result.intent.action === "ask_status" &&
    result.proposal.kind === "answer" &&
    result.intent.parameters.scope === "relations" &&
    (!limits || (limits.scopes as readonly string[]).includes("household.read"))
  ) {
    // "Who is Asmi's father?": every row on Members & roles' Relationships, both ways round, by rules (relations.ts).
    const parameters = result.intent.parameters;
    const question =
      typeof parameters.relationOf === "string" && typeof parameters.word === "string"
        ? { kind: "of" as const, name: parameters.relationOf, word: parameters.word }
        : Array.isArray(parameters.between) && parameters.between.length === 2
          ? { kind: "between" as const, first: String(parameters.between[0]), second: String(parameters.between[1]) }
          : { kind: "all" as const };
    // The full member list (gender and birth date word the other way round), read beside the rows.
    const [rows, members] = await Promise.all([listRelationships(supabase, householdId).catch(() => []), listMembers(supabase, householdId, null).catch(() => [])]);
    const told = composeRelations(question, members.filter((member) => member.status === "active"), rows);
    composedAt = Date.now();
    text = told.text;
    carry(speaking, told.memberIds.some((id) => people.find((entry) => entry.id === id)?.memberType === "child") ? ["child"] : []);
    brain = { source: "deterministic", factsSent: 0 };
    reword = "reword";
  } else if (result.kind === "reply" && result.intent.action === "ask_status" && result.proposal.kind === "answer" && result.intent.parameters.scope === "people") {
    // Who is in the household: the whole member list, by rules (roster.ts).
    // "What do you know about the family?" (`overview`) is the same list, each
    // person at a glance from what this member may see, then what needs
    // someone around the home — never health or money (the owner, 2026-10-21).
    const overview = result.intent.parameters.overview === true;
    const [{ data: petRows }, read] = await Promise.all([
      supabase.from("pets").select("name, species").eq("household_id", householdId).eq("active", true),
      overview ? (brainRead ?? readBrain()).catch(() => null) : Promise.resolve(null),
    ]);
    const glances = read
      ? familyGlances(read.context.snapshot.items, {
          memberIds: people.filter((person) => person.memberType !== "helper").map((person) => person.id),
          today: isoDateIn(new Date(), membership.household.timezone),
        })
      : undefined;
    composedAt = Date.now();
    text = composeRoster(people, {
      viewerMemberId: membership.memberId,
      householdName: membership.household.name,
      pets: ((petRows as { name: string; species: string | null }[] | null) ?? []).map((pet) => ({ name: pet.name, species: pet.species })),
      ...(glances ? { glances } : {}),
      ...(read ? { attention: { count: read.agenda.needsYou.length, urgent: read.agenda.needsYou.filter((need) => need.riskLevel === "high").length } } : {}),
    });
    carry(speaking, people.some((person) => person.memberType === "child") ? ["child"] : []);
    brain = { source: "deterministic", factsSent: 0 };
    reword = "reword";
  } else if (
    result.kind === "reply" &&
    result.intent.action === "ask_status" &&
    result.proposal.kind === "answer" &&
    (!limits || (limits.scopes as readonly string[]).includes("calendar.read")) &&
    asksCalendar(result.intent, body.utterance) &&
    calendarSpanOf(result.intent.parameters.when, membership.household.timezone)
  ) {
    // "Do you see any events in December?": a month-sized span, answered
    // from the calendar itself for this person (HomeEvents), by rules.
    // HomeBrain's facts only reach a week ahead, which is how "nothing in
    // December" was once said about a month with three birthdays in it.
    const span = calendarSpanOf(result.intent.parameters.when, membership.household.timezone)!;
    const read = await readCalendarSpan(supabase, membership, span);
    composedAt = Date.now();
    text = calendarSpanReply({ span, entries: read.entries, failedSources: read.failedSources, timeZone: membership.household.timezone, only: calendarKindIn(body.utterance) });
    carry(speaking, people.some((person) => person.memberType === "child") ? ["child"] : []);
    brain = { source: "deterministic", factsSent: 0 };
    reword = "reword";
  } else if (
    result.kind === "reply" &&
    ((result.intent.action === "ask_status" && result.proposal.kind === "answer" && typeof result.intent.parameters.explain !== "string") ||
      (result.intent.action === "unknown" && result.proposal.kind === "clarify" && !result.intent.understanding?.failure && typeof result.intent.parameters.clarify !== "string")) &&
    (!limits || (limits.scopes as readonly string[]).includes("calendar.read")) &&
    asksAgenda(result.intent, body.utterance) &&
    scheduleSpanOf(result.intent.parameters.when, body.utterance, { timezone: membership.household.timezone, now: new Date() })
  ) {
    // "What's happening tomorrow?", "anything on this weekend?": a day or a
    // week, answered from the calendar itself — every module the Calendar
    // screen shows this person, by rules. HomeBrain's facts once left out a
    // child's classes that were right there on the Calendar (2026-10-23).
    const span = scheduleSpanOf(result.intent.parameters.when, body.utterance, { timezone: membership.household.timezone, now: new Date() })!;
    const read = await readCalendarSpan(supabase, membership, span, { permissions: view.permissions });
    const firstNames = people.map((person) => ({ id: person.id, firstName: person.displayName.split(/\s+/)[0] ?? person.displayName }));
    composedAt = Date.now();
    text = scheduleReply({
      span,
      entries: read.entries,
      failedSources: read.failedSources,
      timeZone: membership.household.timezone,
      names: new Map(firstNames.map((person) => [person.id, person.firstName])),
      forMemberId: memberNamedIn(body.utterance, firstNames),
      only: calendarKindIn(body.utterance),
    });
    carry(speaking, people.some((person) => person.memberType === "child") ? ["child"] : []);
    brain = { source: "deterministic", factsSent: 0 };
    reword = "reword";
  } else if (
    result.kind === "reply" &&
    ((result.intent.action === "ask_status" && result.proposal.kind === "answer" && typeof result.intent.parameters.explain !== "string") ||
      (result.intent.action === "unknown" && result.proposal.kind === "clarify" && !result.intent.understanding?.failure && typeof result.intent.parameters.clarify !== "string")) &&
    (!limits || (limits.scopes as readonly string[]).includes("calendar.read")) &&
    lookAheadOf(result.intent, body.utterance)
  ) {
    // "What's the next upcoming event?", "how about the public holiday?":
    // what comes next, from the calendar itself over the next year, by rules.
    // HomeBrain's facts stop at a week and hold no holidays, which is how
    // "your week is clear" once answered a question about the next event.
    const now = new Date();
    // "What should we plan for?" is also what the Calendar's Looking ahead shows (2026-12-23): bills bunching up, an
    // exam in a full week, one shop for several things. The same arithmetic over the same rows, through this
    // person's own session, for the people that screen shows it to.
    const planning = !limits && view.tone === "adult" && asksToPlan(body.utterance);
    const [read, predictions] = await Promise.all([
      readCalendarSpan(supabase, membership, lookAheadSpan(now, membership.household.timezone)),
      planning ? householdPredictions(supabase, householdId, membership.household.ownerMemberId, now).catch(() => []) : Promise.resolve([]),
    ]);
    composedAt = Date.now();
    const visible = predictions.filter((prediction) => prediction.domain !== "bills" || view.permissions.includes("finance.view"));
    text = [
      lookAheadReply({ lookAhead: lookAheadOf(result.intent, body.utterance)!, entries: read.entries, failedSources: read.failedSources, now, timeZone: membership.household.timezone }),
      worthPlanning(visible),
    ]
      .filter(Boolean)
      .join("\n\n");
    carry(speaking, [
      ...(people.some((person) => person.memberType === "child") ? (["child"] as const) : []),
      ...(visible.some((prediction) => prediction.domain === "bills") ? (["financial"] as const) : []),
    ]);
    brain = { source: "deterministic", factsSent: 0 };
    reword = "reword";
  } else if (result.kind === "reply" && result.intent.action === "ask_status" && result.proposal.kind === "answer" && typeof result.intent.parameters.explain === "string") {
    // "Why?", "where did this come from?", "what did I just send?" — from
    // the recorded evidence, assembled here; never a model (§10).
    const [read, recorded] = await Promise.all([(brainRead ?? readBrain()).catch(() => null), latestAction(admin, sessionId)]);
    composedAt = Date.now();
    text = explain({
      topic: result.intent.parameters.explain as WhyTopic,
      subject: typeof result.intent.parameters.subject === "string" ? result.intent.parameters.subject : null,
      items: read?.context.snapshot.items ?? [],
      viewerMemberId: membership.memberId,
      timezone: membership.household.timezone,
      now: new Date(),
      lastAssistantText,
      lastAction: recorded,
      clarifying: clarifying ? { question: clarifying.question, utterance: clarifying.utterance, action: clarifying.action } : null,
    }).text;
    explained = true;
    // Evidence about anything the home holds: assumed to carry all of it.
    carry(speaking, EVERY_SENSITIVE_CLASS);
    brain = { source: "evidence", factsSent: 0 };
  } else if (result.kind === "reply" && result.intent.action === "ask_status" && result.proposal.kind === "answer") {
    // A question about the home: HomeBrain answers from the facts this
    // member may see — composed by the model where the household's
    // consent lets them go, validated before anyone reads it, otherwise
    // from the facts themselves. The agenda summary stays the answer to
    // "what's going on?", where nothing narrower applies.
    // Context unavailable (Wave 5 §16): if the home itself cannot be read,
    // say so plainly rather than failing the whole turn.
    const agenda =
      (brainRead ? (await brainRead.catch(() => null))?.agenda : null) ??
      (await householdAgenda(supabase, householdId, view)
        .then((full) => (limits ? narrowAgenda(full, (key) => agendaAllows(key, limits.scopes)) : full))
        .catch(() => null));
    const [fallback, answered] = await Promise.all([
      agenda
        ? answerStatus(supabase, householdId, membership, result.intent, agenda).catch(() => HOME_UNREADABLE)
        : Promise.resolve(HOME_UNREADABLE),
      brainAnswerNow(),
    ]);
    composedAt = Date.now();
    brainAnswer = answered;
    text = answered?.text ?? fallback;
    // The answer carries what it rests on; the agenda summary rests on the whole home.
    carry(speaking, answered?.text ? classesOf(answered) : EVERY_SENSITIVE_CLASS);
    brain = answered?.text ? { source: answered.source, factsSent: answered.factsSent } : { source: "deterministic", factsSent: answered?.factsSent ?? 0 };
    // The model already wrote a HomeBrain answer; the rules' one (or the agenda summary) is said again by it.
    if (text !== HOME_UNREADABLE && !(answered?.source === "model" || answered?.source === "model_regenerated")) reword = "reword";
    // "When should we go away?" (14-033, 14-034) is answered from the calendar;
    // where to go comes with it (14-035), by the same place search a place
    // question uses: budgeted, near home, only where this channel may search.
    const trip = answered?.text && (!limits || channelAllowsAction("find_places", limits)) ? tripDestinationRequest(body.utterance, answered.text) : null;
    if (trip) {
      const where = await findPlaces({ supabase, admin, householdId, membership, people, utterance: body.utterance, request: trip });
      composedAt = Date.now();
      // Only what the search found, or the one thing the household can fix: the rest would be noise after a good answer.
      if (where.kind === "found" || where.kind === "needs_home") {
        text = withDestinations(text, where.text);
        places = where.places;
        carry(speaking, ["location"]);
      }
    }
  } else if (
    result.kind === "reply" &&
    result.intent.action === "unknown" &&
    result.proposal.kind === "clarify" &&
    !result.intent.understanding?.failure &&
    typeof result.intent.parameters.clarify !== "string"
  ) {
    // Not a request the engine knows, and not a model outage: before saying
    // "I did not follow that", see whether the home's own facts answer it.
    const answered = await brainAnswerNow();
    composedAt = Date.now();
    const usable =
      answered?.text &&
      ((answered.source === "model" || answered.source === "model_regenerated") && answered.mode === "answer" ||
        answered.reading.followUp ||
        looksLikeQuestion(body.utterance));
    if (answered && usable) {
      brainAnswer = answered;
      text = answered.text!;
      carry(speaking, classesOf(answered));
      brain = { source: answered.source, factsSent: answered.factsSent };
    } else if (answered) {
      brain = { source: "none", factsSent: answered.factsSent };
    }
  } else if (result.kind === "reply" && result.proposal.kind === "executed") {
    const done = await executeIntent(result.intent, execution);
    if (done.ok && result.memory) await remember(admin, householdId, attributeMemory(result.memory, people), { memberId: membership.memberId, displayName: membership.displayName });
    text = done.ok ? done.text : failedReply(done);
    // What the executor asked next — HomeTalk's question about a HomeSend item — stays open for the next turn.
    if (done.ok && isIntakeQuestion(done.result.clarify)) followUp = done.result.clarify;
    // Answers raised a Checking entry over the bar: its held reminders start now (14-062).
    if (done.ok && done.result.confirmed === true) after(() => reconcileRemindersNow(householdId, { force: true }));
    outcome = done.ok ? { status: "executed", result: done.result } : { status: "failed", result: { reason: done.reason } };
    // What was actually written — the row, not what was asked for — is
    // what the next turn's "it" means.
    if (done.ok) turnFocus.push(...focusFromResult(result.intent.action, done.result, new Date().toISOString()));
    if (done.ok) forgetHouseholdContext(householdId);
    // Done because it was asked: said with how to take it back (HomeBrain 4.0 §3.9).
    if (done.ok && UNDOABLE.has(result.intent.action) && !unchangedResult(done.result)) undoTail = true;
    // What was done is said in WonderHome's own words: a person who asked for something waits for nothing more
    // (owner, 2026-12-10: "make the performance fast"); a failure stays plain (CLAUDE.md, reply style).
    // Then to the screen that shows it, refreshed (the owner, 2026-10-20): "add tomato" lands on the list with tomato on it.
    if (done.ok && source !== "alexa") navigate = screenShowing(text);
    // Unless the household chose every reply in the AI's words (phase 4): then what was done is said by the model, checked.
    if (done.ok && aiWords) reword = "confirm";
  }

  // Only a longer reply is said again: a short one is as clear in the rules' words and about 2 s sooner (`worthRewording`).
  // With "Every reply in the AI's words" on, every reply is, with a longer wait (phase 4).
  // Not after HomeBrain's own two drafts were refused: that person has waited for two calls, and on production every
  // third one ran out of time and left the rules' words anyway (4 of 4, December 2026).
  const draftsRefused = !aiWords && (brainAnswer?.validation.attempts ?? 0) > 1;
  if (reword && !draftsRefused && text && result.kind === "reply" && routing.quickCompose && (aiWords || worthRewording(text)) && mayTranslate(routing.policy, speaking.carried)) {
    reworded = await rewordWithModel({
      text,
      purpose: reword,
      question: routing.sentUtterance ?? body.utterance,
      history: routing.history ?? [],
      people,
      compose: routing.quickCompose,
      viewer: view.roleLabel,
      now: new Date(),
      timezone: membership.household.timezone,
      ...(aiWords ? { budgetMs: REWORD_FULL_BUDGET_MS } : {}),
    });
    text = reworded.text;
    composedAt = Date.now();
  }
  // How to take it back is WonderHome's own line, after whatever said what was done.
  if (undoTail) text = `${text}\n${UNDO_LINE}`;

  if (correctionNote && result.kind === "reply" && result.proposal.kind !== "clarify") {
    text = `Changed: ${correctionNote}. ${text}`;
  }
  // Confident enough to go on, not certain (§20): say who it was taken to be.
  const hedge = result.kind === "reply" && result.proposal.kind !== "clarify" ? confidenceLead(result.intent) : null;
  if (hedge) text = `${hedge} ${text}`;
  // A warm emoji, after everything above was validated (`conversation/warmth.ts`).
  if (result.kind === "reply") {
    // A turn that only asked (filling in HomeSend details) is a question: no ✅ on it.
    const asked = onlyAsked({ action: result.intent.action, proposal: result.proposal.kind, askedNext: followUp !== null });
    const proposal = brainAnswer ? (brainAnswer.mode === "clarify" ? "clarify" : "answer") : asked ? "clarify" : result.proposal.kind;
    text = warmReply(text, { action: result.intent.action, proposal, ok: outcome?.status !== "failed" && !(result.intent.understanding?.failure && !brainAnswer), explained, classes: speaking.carried });
  }

  // What HomeBrain's answer rested on, so "move it to Friday" after "when is
  // the Science project due?" means the project (homebrain/focus.ts).
  if (brainAnswer && brainRead) {
    const read = await brainRead.catch(() => null);
    if (read) turnFocus.push(...focusFromAnswer(brainAnswer, read.context.snapshot.items, new Date().toISOString()));
  }

  const memberMessageId = await memberMessageWrite;
  // The question left open for the next turn: the engine's own, unless
  // HomeBrain answered instead; and one asked earlier stays open while the
  // member asks why it was asked.
  const openQuestion =
    result.kind !== "reply" ? null : explained ? (result.intent.parameters.explain === "why_question" ? clarifying : null) : brainAnswer ? null : (result.clarification ?? placeQuestion ?? followUp);
  let mode: BrainMode =
    result.kind === "confirm_transcript"
      ? "clarify"
      : result.kind !== "reply"
        ? "answer"
        : brainAnswer
          ? (brainAnswer.mode === "clarify" ? "clarify" : "answer")
          : modeFor(result.proposal.kind, outcome ? outcome.status === "executed" : null);
  // "Near whose school?" is a question; a place answer that only invites narrowing is still an answer.
  if (placeQuestion && "children" in placeQuestion.parameters && openQuestion === placeQuestion) mode = "clarify";
  if (followUp && openQuestion === followUp) mode = "clarify";
  // The answers to pick under the question (principle 20), in the person's language.
  const choices = openQuestion ? await choicesOf(supabase, membership, people, openQuestion) : null;
  // A turn whose only effect was asking (filling in HomeSend details): no "Done … Can be undone" card under a question.
  const questionOnly = result.kind === "reply" && onlyAsked({ action: result.intent.action, proposal: result.proposal.kind, askedNext: followUp !== null && openQuestion === followUp });

  let action: ConversationAction | null = null;
  const replyId = await recordMessage(admin, {
    householdId,
    sessionId,
    role: "assistant",
    content: text,
    metadata: {
      ...(result.kind === "reply"
        ? {
            proposal: result.proposal.kind,
            intent: result.intent.action,
            understanding: result.intent.understanding?.source ?? null,
            understandingFailure: result.intent.understanding?.failure ?? null,
            // What this turn asked, for the next one to answer. Absent
            // whenever the turn did not ask anything, which is what
            // closes the question rather than leaving it open forever.
            ...(openQuestion ? { clarify: openQuestion } : {}),
            ...(choices ? { choices } : {}),
            ...(questionOnly ? { questionOnly: true } : {}),
            mode,
          }
        : { kind: result.kind }),
      // The places offered, so the cards survive a reload (HomePlaces).
      ...(places && places.length > 0 ? { places } : {}),
      // What the place request was read as, for the next turn's follow-up (`placeRequestFrom`).
      ...(placeRequest ? { placeRequest } : {}),
      ...(navigate ? { navigate } : {}),
      // What this turn was about (Wave 4 §16): ids and labels only,
      // never the text around them, for the next turn's "that".
      ...(turnFocus.length > 0 ? { focus: turnFocus.slice(0, 8) } : {}),
      // Why this turn did or did not reach a model provider (15-005). A
      // code and a count, never the content either way.
      provider: routing.code,
      providerItemsSent: routing.itemsSent + brain.factsSent,
      // Who read what kind of turn this was (AI first, 2026-12-09): the model, or the rules where none did.
      turnReadBy: shape.by,
      brain: brain.source,
      // Who read the question HomeBrain answered (model or rules) and how long that took: a model too slow
      // for its 3.5 s budget hands the question to the rules, and this is the only place that shows.
      ...(brainAnswer?.questionRead ? { brainRead: brainAnswer.questionRead.by, brainReadMs: brainAnswer.questionRead.ms } : {}),
      // Who said the answer the rules found (model or rules) and, when the rules' words stood, why. Codes only.
      ...(reworded ? { reworded: reworded.by, ...(reworded.kept ? { rewordKept: reworded.kept } : {}), ...(reworded.rejected.length > 0 ? { rewordRejected: reworded.rejected } : {}) } : {}),
      // What HomeBrain's validation refused, if anything (Wave 2 §7): codes
      // and a count of drafts, never the draft itself.
      ...(brainAnswer && brainAnswer.validation.attempts > 0 ? { brainValidation: brainAnswer.validation } : {}),
      // Where the time went, in milliseconds: understanding (the first
      // model call, or none), composing (the brain read plus the second
      // call), and the whole turn so far. Then (14-027) when the household's
      // facts were in hand, how long choosing among them took, when the
      // answer's first model token came, and the answer's tokens, cached
      // and not. Numbers only.
      timings: {
        understand: understoodAt - startedAt,
        compose: composedAt - understoodAt,
        total: Date.now() - startedAt,
        quick: rulesRead,
        ...(storeReadAt !== null ? { store: storeReadAt - startedAt } : {}),
        ...(brainAnswer?.timings ? { retrieve: brainAnswer.timings.retrieveMs } : {}),
        ...(brainAnswer?.timings?.firstTokenAt ? { firstToken: brainAnswer.timings.firstTokenAt - startedAt } : {}),
        // Whether HomeBrain started before the turn was understood (14-056), and when the person first saw words (14-057).
        ...(brainAnswer ? { early: startedEarly } : {}),
        ...(words.firstShownAt() !== null ? { firstWords: words.firstShownAt()! - startedAt } : {}),
        ...(brainAnswer?.timings?.usage ? { tokens: brainAnswer.timings.usage } : {}),
      },
    },
  });

  if ((result.kind === "approve" || result.kind === "reject") && (await blockedOnChannel(result.actionId))) {
    text = notByVoice;
    await admin.from("conversation_messages").update({ content: text }).eq("id", replyId);
    return {
      sessionId,
      memberMessageId,
      reply: { id: replyId, text, action: null, preview: null, proposal: "refused", mode: "answer" as BrainMode },
      privacy: { provider: routing.code, disclosure: routing.disclosure },
    };
  }
  if (result.kind === "approve" && membership.memberType !== "adult") {
    const waiting = await loadAction(admin, { householdId, actionId: result.actionId }).catch(() => null);
    if (waiting && waiting.status === "proposed") {
      const asked = await referInstead(admin, householdId, membership, { id: result.actionId, actionType: waiting.actionType, status: "proposed", preview: waiting.preview ?? null, createdAt: new Date() });
      text = asked.text;
      action = asked.action;
      await admin.from("conversation_messages").update({ content: text }).eq("id", replyId);
    }
  } else if (result.kind === "approve" || result.kind === "reject") {
    action = await decideAction(admin, {
      householdId,
      actionId: result.actionId,
      memberId: membership.memberId,
      decision: result.kind === "approve" ? "approved" : "rejected",
    });
    if (action) carry(speaking, replyClassesFor(action.actionType, { allergy: true }));
    if (action?.refused) {
      text = approvalRefusal(action.refused);
      await admin.from("conversation_messages").update({ content: text }).eq("id", replyId);
    } else if (result.kind === "approve" && action) {
      const settled = await carryOutApproved({ admin, supabase, householdId, membership, action, people, source, modality: body.channel });
      text = settled.text;
      action = settled.action;
      mode = modeFor("approve", action.status === "executed");
      const { data: written } = await admin.from("conversation_messages").select("metadata").eq("id", replyId).maybeSingle();
      const metadata = { ...((written?.metadata as Record<string, unknown> | null) ?? {}), ...(settled.focus.length > 0 ? { focus: settled.focus } : {}) };
      await admin.from("conversation_messages").update({ content: text, metadata }).eq("id", replyId);
    }
  } else if (result.kind === "reply" && result.record) {
    action = await recordProposal(admin, { householdId, sessionId, messageId: replyId, intent: result.intent, proposal: result.proposal, timezone: membership.household.timezone });
    if (outcome) {
      await markActionResult(admin, { actionId: action.id, ...outcome, audit: { householdId, actorMemberId: membership.memberId, actionType: result.intent.action, source, modality: body.channel } });
      action = { ...action, status: outcome.status, ...(unchangedResult(outcome.result) ? { unchanged: true } : {}) };
    }
  }

  return {
    sessionId,
    memberMessageId,
    reply: {
      id: replyId,
      text,
      action,
      preview: result.kind === "reply" && !questionOnly ? previewOf(result.proposal) : null,
      proposal: result.kind === "reply" ? result.proposal.kind : result.kind,
      mode,
      ...(choices ? { choices } : {}),
      ...(questionOnly ? { questionOnly: true } : {}),
      ...(places && places.length > 0 ? { places } : {}),
      ...(navigate ? { navigate } : {}),
    },
    /** What, if anything, left this household this turn (15-005). */
    privacy: {
      provider: routing.code,
      disclosure: brain.factsSent > 0 ? [...routing.disclosure, `${brain.factsSent} facts about the home went with it, to answer from what WonderHome knows. Names were replaced with roles first.`] : routing.disclosure,
    },
  };
}

/**
 * An approved proposal is carried out now, through the same governed write
 * the turn would have used — and if there is no such write yet, the person
 * is told exactly that. "It is on its way" was the one sentence this route
 * must never say about something that did not move.
 */
/** What a status question gets when the home itself could not be read just now. Nothing was changed. */
const HOME_UNREADABLE = "I could not read the household's details just now, so I cannot say what is going on. Nothing was changed — try again in a moment.";

/** Whether a model or the rules understood the turn that made a proposal — from its reply's own metadata. */
async function understandingOf(admin: ReturnType<typeof createAdminClient>, actionId: string): Promise<"model" | "rules" | null> {
  const { data: action } = await admin.from("conversation_actions").select("message_id").eq("id", actionId).maybeSingle();
  if (!action?.message_id) return null;
  const { data: message } = await admin.from("conversation_messages").select("source:metadata->>understanding").eq("id", action.message_id).maybeSingle();
  const source = (message as { source?: string | null } | null)?.source;
  return source === "model" || source === "rules" ? source : null;
}

/**
 * A child's or helper's "go ahead" (the owner, 2026-10-20): what they asked
 * for goes to an adult for the final OK instead of being carried out
 * (`conversation/referral.ts`). The proposal stays waiting; nothing is
 * written until a guardian or an Admin approves it.
 */
async function referInstead(
  admin: ReturnType<typeof createAdminClient>,
  householdId: string,
  membership: HouseholdMembership,
  action: ConversationAction,
): Promise<{ text: string; action: ConversationAction; focus: FocusEntity[] }> {
  const name = membership.preferredName ?? membership.displayName.split(/\s+/)[0] ?? membership.displayName;
  const referral = await referToAdult(admin, { householdId, actionId: action.id, requester: { memberId: membership.memberId, name } }).catch(() => null);
  if (!referral) {
    return { text: "There is no grown-up in the household who can OK this yet, so I have left it as it is.", action, focus: [] };
  }
  const summary = action.preview?.summary ?? "this";
  return {
    text: `I have asked ${referral.approver.name} to OK it: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}. Nothing changes until they approve, and I will tell you what they decide.`,
    action: { ...action, awaitingAdult: referral.approver.name },
    focus: [],
  };
}

async function carryOutApproved(input: {
  admin: ReturnType<typeof createAdminClient>;
  supabase: Supabase;
  householdId: string;
  membership: HouseholdMembership;
  action: ConversationAction;
  people: Person[];
  source: string;
  modality: "text" | "voice";
  /** A grown-up OKs a child's or helper's request: "undo" belongs to the conversation that asked, so it is not offered here. */
  forSomeoneElse?: boolean;
}): Promise<{ text: string; action: ConversationAction; focus: FocusEntity[] }> {
  const stored = await loadAction(input.admin, { householdId: input.householdId, actionId: input.action.id });
  if (!stored) return { text: "I have your go-ahead, but I could not find what it was for, so nothing was changed.", action: input.action, focus: [] };
  // Only what was just approved is carried out: a proposal turned down,
  // timed out or already done never runs (AG-005; the database holds the
  // same line for rejected and expired).
  if (stored.status !== "approved") return { text: "That is no longer waiting for your go-ahead, so nothing was changed.", action: input.action, focus: [] };

  const intent: HouseholdIntent = {
    action: stored.actionType as HouseholdIntent["action"],
    actorMemberId: input.membership.memberId,
    target: { kind: TARGET_KIND_FOR_ACTION[stored.actionType] ?? "unspecified", ...(stored.outcomeKey ? { reference: stored.outcomeKey } : {}) },
    parameters: stored.parameters,
    confidence: 1,
    channel: "text",
    utterance: input.action.preview?.summary ?? stored.actionType,
  };

  if (!canExecute(intent)) {
    // Closed with its reason, never left waiting as approved (2026-11-20).
    const reason = notYetDoable(intent.action);
    await markActionResult(input.admin, {
      actionId: input.action.id,
      status: "failed",
      result: { reason },
      audit: { householdId: input.householdId, actorMemberId: input.membership.memberId, actionType: stored.actionType, source: input.source, modality: input.modality },
    }).catch(() => undefined);
    return { text: reason, action: { ...input.action, status: "failed" }, focus: [] };
  }

  const done = await executeIntent(intent, {
    supabase: input.supabase,
    householdId: input.householdId,
    actorMemberId: input.membership.memberId,
    members: input.people,
    timezone: input.membership.household.timezone,
    admin: input.admin,
    surface: surfaceForChannel(input.source),
  });
  // "Remember that …" is kept now that it has its yes, as the words of whoever said it; until then nothing was.
  const approved = done.ok && stored.sessionId ? approvedMemory({ intent, summary: stored.preview?.summary }, { sessionId: stored.sessionId }) : null;
  if (approved) {
    const saidBy = input.people.find((person) => person.id === input.membership.memberId);
    await remember(input.admin, input.householdId, attributeMemory(approved, input.people), { memberId: input.membership.memberId, displayName: saidBy?.displayName ?? input.membership.displayName });
  }
  const status = done.ok ? "executed" : "failed";
  await markActionResult(input.admin, {
    actionId: input.action.id,
    status,
    result: done.ok ? done.result : { reason: done.reason },
    audit: { householdId: input.householdId, actorMemberId: input.membership.memberId, actionType: stored.actionType, source: input.source, modality: input.modality },
  });
  if (done.ok) forgetHouseholdContext(input.householdId);

  return {
    text: done.ok
      ? `${warmReply(done.text, { action: intent.action, proposal: "executed", ok: true })}${!input.forSomeoneElse && UNDOABLE.has(intent.action) && !unchangedResult(done.result) ? `\n${UNDO_LINE}` : ""}`
      : failedReply(done, "I have your go-ahead, and it did not go through"),
    action: { ...input.action, status, ...(done.ok && unchangedResult(done.result) ? { unchanged: true } : {}) },
    focus: done.ok ? focusFromResult(intent.action, done.result, new Date().toISOString()) : [],
  };
}

/**
 * "What's going on?" answered from the household's own state — the same
 * domain engines the Home screen reads, composed on this server. Nothing
 * about the household leaves to produce it.
 */
async function answerStatus(supabase: Supabase, householdId: string, membership: HouseholdMembership, intent: HouseholdIntent, agenda: HouseholdAgenda): Promise<string> {
  const when = typeof intent.parameters.when === "string" ? intent.parameters.when : null;
  const now = new Date();

  const events = when ? await listEvents(supabase, householdId, { ...windowFor(when, now, membership.household.timezone), exams: { timeZone: membership.household.timezone } }).catch(() => []) : null;

  const placeOf = (need: { subjectKey: string }) => {
    const domain = agenda.domains.find((entry) => entry.needs.some((candidate) => candidate.subjectKey === need.subjectKey));
    return domain ? { label: domain.label, href: domain.href } : undefined;
  };

  return composeStatusAnswer({
    needsYou: agenda.needsYou.map((need) => ({ ...need, place: placeOf(need) })),
    handled: agenda.handled,
    checked: agenda.checked,
    unavailable: agenda.domains.filter((domain) => domain.failed).map((domain) => domain.label),
    events: events?.map((event) => ({ title: event.title, startsAt: event.startsAt, cancelled: event.status === "cancelled" })),
    when,
    timezone: membership.household.timezone,
  });
}

/**
 * A question answered by HomeBrain (product-direction v4 §5, Wave 1, Wave 2).
 *
 * The context engine read every domain this member may see; HomeBrain reads
 * the question, grounds it in the facts it needs, sends only what the
 * household's consent lets go (names replaced with roles), validates what
 * comes back, and otherwise answers from the facts themselves. Null only if
 * the read itself failed — the caller keeps its own line then.
 */
async function askHomeBrain(input: {
  routing: Awaited<ReturnType<typeof decideProviderRouting>>;
  question: string;
  previousQuestion: string | null;
  people: Person[];
  view: PersonalView;
  membership: HouseholdMembership;
  /** The read that started while the request was being understood. */
  read: Promise<{ agenda: HouseholdAgenda; context: HouseholdContext }> | null;
  /** For the deeper look (HomeBrain 4.0 §3.7): the asker's own session, and what their channel may reach. */
  supabase: Supabase;
  limits?: ChannelLimits;
  deeper?: boolean;
  /** Records close in meaning to the question (HomeBrain Sleep), started with the read. */
  semantic?: Promise<ReadonlyMap<string, number>>;
  /** The answer as it is written, sentence by checked sentence (14-057). */
  onWords?: (text: string) => void;
}): Promise<HomeBrainAnswer | null> {
  if (!input.read) return null;
  try {
    const asked = {
      sentQuestion: input.routing.sentUtterance ?? input.question,
      sentHistory: input.routing.history ?? [],
      viewer: { memberId: input.membership.memberId, roleLabel: input.view.roleLabel },
      timezone: input.membership.household.timezone,
      now: new Date(),
      people: input.people,
      readQuestion: input.routing.readQuestion ?? null,
    };
    // Reading the question needs none of the home's records, so it doesn't wait for them (14-057).
    const reading = startReading({ ...asked, viewer: { ...asked.viewer, guardianOf: [] } });
    // If the records can't be read there is no answer, and nobody is left waiting on this.
    reading.catch(() => undefined);
    const { context } = await input.read;
    return await answerWithHomeBrain({
      ...asked,
      reading,
      // Read again live, through this person's own session (RLS decides), and
      // narrowed to what their channel may reach — never the store, never wider.
      deepRead: (domains) =>
        gatherHouseholdContext(input.supabase, context.snapshot.scope, { domains }).then((live) => (input.limits ? narrowToChannel(live.items, input.limits) : live.items)),
      deeper: input.deeper === true,
      question: input.question,
      previousQuestion: input.previousQuestion,
      items: context.snapshot.items,
      viewer: { ...asked.viewer, guardianOf: context.snapshot.scope.viewer.guardianOf },
      policy: input.routing.policy,
      compose: input.routing.compose ?? null,
      factBudget: FACT_BUDGET,
      heldForAdults: context.snapshot.heldForAdults,
      semantic: input.semantic,
      onWords: input.onWords,
    });
  } catch (thrown) {
    console.error("[conversation] HomeBrain failed", { error: thrown instanceof Error ? thrown.name : "unknown" });
    return null;
  }
}

/** Said for a question inside a longer request that could not be looked up: honest, never a list of something else. */
const PART_NOT_ANSWERED = "I couldn't look that up just now. Please ask me that part again.";

/** Whether one part of a longer request is a question for HomeBrain: one the engine read as a question, or one it could not place. */
function asksHomeBrain(part: string, turn: Extract<Awaited<ReturnType<typeof converse>>, { kind: "reply" }>): boolean {
  if (turn.intent.understanding?.failure) return false;
  if (turn.intent.action === "ask_status") return turn.proposal.kind === "answer" && typeof turn.intent.parameters.explain !== "string";
  return turn.intent.action === "unknown" && turn.proposal.kind === "clarify" && typeof turn.intent.parameters.clarify !== "string" && looksLikeQuestion(part);
}

/** What an answer the turn used leaves behind; one started early and dropped leaves nothing. */
function noteHomeBrain(householdId: string, answer: HomeBrainAnswer): void {
  if (answer.deepRead) recordDeepRead(householdId, answer.deepRead);
  // The memories this answer stood on stay strong (HomeBrain Sleep): counted after the response.
  const recalled = recalledMemoryIds(answer.facts);
  if (recalled.length === 0) return;
  try {
    after(() => recordRecall(createAdminClient(), householdId, recalled));
  } catch {
    void recordRecall(createAdminClient(), householdId, recalled).catch(() => undefined);
  }
}

/**
 * What a deeper look found (HomeBrain 4.0 §3.8): when the live read had
 * something the stored context lacked, the store is marked stale so it is
 * rebuilt after the response, and every look leaves one content-free row in
 * `homebrain_misses`. Neither is ever the turn's failure.
 */
function recordDeepRead(householdId: string, record: DeepReadRecord): void {
  if (record.found) invalidateHouseholdContext(householdId);
  // After the response, so a serverless instance that ends with it still
  // writes the row and the turn never waits on it (audit B5).
  const write = () =>
    Promise.resolve(
      createAdminClient()
        .from("homebrain_misses")
        .insert({ household_id: householdId, domains: record.domains, trigger: record.trigger, found: record.found, latency_ms: record.latencyMs }),
    ).catch(() => undefined);
  try {
    after(write);
  } catch {
    void write();
  }
}

/**
 * The local days a "when" covers, as the instants the events query needs —
 * through the one temporal resolver (Wave 4 §7), in the household's zone,
 * so "tomorrow" is the household's tomorrow and not the server's.
 */
function windowFor(when: string, now: Date, timezone: string): { from: Date; to: Date } {
  const phrase = when.toLowerCase().trim();
  const midnight = (isoDate: string) => new Date(zonedTimeToUtcIso(isoDate, 0, 0, timezone));

  if (phrase === "this month" || phrase === "next month") {
    const today = resolveTemporal("today", { timezone, now })!.date;
    const [year, month] = today.split("-").map(Number) as [number, number];
    const start = phrase === "next month" ? (month === 12 ? [year + 1, 1] : [year, month + 1]) : [year, month];
    const end = start[1] === 12 ? [start[0]! + 1, 1] : [start[0]!, start[1]! + 1];
    const iso = ([y, m]: number[]) => `${y}-${String(m).padStart(2, "0")}-01`;
    return { from: midnight(iso(start)), to: midnight(iso(end)) };
  }

  const resolved = resolveTemporal(phrase, { timezone, now }) ?? resolveTemporal("today", { timezone, now })!;
  return { from: midnight(resolved.date), to: midnight(addDays(resolved.endDate, 1)) };
}

/**
 * Everyone active in the household: who they are for the consent gate's
 * placeholders, and the words the family uses for them (nickname,
 * "Dad", date of birth for "the older one") for the context engine's resolver.
 */
/**
 * What "that", "it" and "them" can point at this turn (Wave 4 §8), in the
 * spec's priority order: the question just asked, the proposal waiting for
 * a yes, recent conversation, recent HomeSend. Read only when a turn needs
 * it. A failed read is an empty tier, never a failed turn — the reference
 * then resolves to a question rather than a guess.
 */
async function loadReferences(input: {
  admin: ReturnType<typeof createAdminClient>;
  supabase: Supabase;
  householdId: string;
  sessionId: string;
  pending: { id: string; createdAt: Date } | null;
  clarifying: { parameters: Record<string, unknown> } | null;
  now: Date;
}): Promise<ReferenceState> {
  const [proposal, conversation, homeSendItems] = await Promise.all([
    input.pending ? loadAction(input.admin, { householdId: input.householdId, actionId: input.pending.id }).catch(() => null) : Promise.resolve(null),
    recentFocus(input.admin, input.sessionId).catch(() => []),
    // The member's own client: HomeSend is read under their RLS, exactly as
    // the HomeSend screen reads it.
    listHomeSendItems(input.supabase, input.householdId, { since: new Date(input.now.getTime() - 24 * 60 * 60_000), limit: 5 }).catch(() => []),
  ]);

  return {
    clarification: readFocus(input.clarifying?.parameters.candidates),
    proposal: proposal
      ? focusFromProposal({ actionType: proposal.actionType, parameters: proposal.parameters, targetReference: proposal.outcomeKey, at: input.pending!.createdAt.toISOString() })
      : [],
    conversation,
    homesend: homeSendFocus(homeSendItems),
  };
}

/** A month-sized span named in a question ("december", "the next few months"), or null for anything day- or week-sized. */
function calendarSpanOf(when: unknown, timezone: string) {
  return typeof when === "string" && when.trim() ? resolveCalendarSpan(when, { timezone, now: new Date() }) : null;
}

/**
 * The calendar for a span, as this person may see it: events, birthdays and
 * occasions, their holiday list, classes and exams. Given `modules`, every
 * other module too, exactly as the Calendar screen reads them — the sources
 * this person hides in Filters stay hidden here as well.
 */
async function readCalendarSpan(supabase: Supabase, membership: HouseholdMembership, span: { from: string; to: string }, modules?: { permissions: readonly string[] }) {
  const timeZone = membership.household.timezone;
  const preferences = await readCalendarPreferences(supabase, membership.memberId).catch(() => null);
  const locale = preferencesOf(membership.locale, timeZone);
  return calendarRange(supabase, {
    householdId: membership.household.id,
    householdRegion: locale.region ?? null,
    viewer: { memberId: membership.memberId, isAdmin: isHouseholdAdmin(membership), timeZone },
    from: span.from,
    to: span.to,
    holidayRegion: preferences?.holidayRegion ?? null,
    words: { birthday: (name) => `${name}'s birthday`, occasion: (name, label) => (label ? `${name}: ${label}` : `${name}'s special day`) },
    ...(modules
      ? {
          modules: {
            hidden: preferences?.filters.hiddenSources ?? [],
            financeView: modules.permissions.includes("finance.view"),
            adult: membership.memberType === "adult",
            // English, as every reply is composed; `reply-language.ts` puts it into the person's language.
            words: {
              appointment: (type) => `${type.replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase())} appointment`,
              busy: "Busy",
              helperAway: (name) => `${name} away`,
              delivery: (provider) => `Delivery · ${provider}`,
            },
          },
        }
      : {}),
  }).catch(() => ({ entries: [], failedSources: ["event" as const] }));
}

/**
 * A HomePlaces question, answered: read, rate limited per household (each is
 * a paid search), searched near the right anchor and said back by rules.
 */
async function findPlaces(input: {
  supabase: Supabase;
  admin: ReturnType<typeof createAdminClient>;
  householdId: string;
  membership: HouseholdMembership;
  people: readonly (Person & PersonLike)[];
  /** The person's own words: what the request is read from, never a model's paraphrase. */
  utterance: string;
  /** A request already read (destinations beside "when should we go?"), instead of reading the words. */
  request?: PlaceRequest;
  /** The place request the last reply was about, which a follow-up is read together with. */
  earlier?: PlaceRequest | null;
}): Promise<{
  text: string;
  places: PlaceSuggestion[] | null;
  kind: "found" | "none" | "needs_home" | "other" | "limited";
  /** What was read, kept on the reply for the next turn. */
  request: PlaceRequest | null;
  outcome: PlacesOutcome["kind"] | null;
  /** The question the reply leaves open: narrowing an assumed kind, or "whose school?". */
  openQuestion: string | null;
}> {
  // Once a turn is a place question it is answered, never asked "what kind
  // of place?": a kind nobody named is going out, said back with how to
  // narrow it (the owner's report, 2026-10-21).
  const request =
    input.request ??
    placeRequestForTurn({ utterance: input.utterance, earlier: input.earlier ?? null, children: input.people.filter((person) => person.memberType === "child").map((person) => ({ name: person.displayName })) });
  if (!(await hitRateLimit(input.admin, "places.find", input.householdId))) return { text: rateLimitMessage("places.find"), places: null, kind: "limited", request, outcome: null, openQuestion: null };
  const preferences = preferencesOf(input.membership.locale, input.membership.household.timezone);
  const [enrolments, speaker, offices] = await Promise.all([
    listEnrolments(input.supabase, input.householdId).catch(() => []),
    // The speaker's own office hours: what "after work" means.
    input.supabase
      .from("household_members")
      .select("work_ends_at")
      .eq("id", input.membership.memberId)
      .maybeSingle()
      .then(({ data }) => (data as { work_ends_at: string | null } | null)?.work_ends_at ?? null, () => null),
    // The offices this speaker may see through their own session: theirs, or every adult's for an adult.
    listWorkPlaces(input.supabase, input.householdId).catch(() => []),
  ]);
  const nameOf = (memberId: string) => input.people.find((person) => person.id === memberId)?.displayName ?? null;
  const outcome = await suggestPlaces(input.supabase, placesProviderFromEnv(), request, {
    householdId: input.householdId,
    now: householdNow(new Date(), input.membership.household.timezone),
    children: input.people.filter((person) => person.memberType === "child").map((person) => ({ id: person.id, name: person.displayName })),
    schools: enrolments.map((enrolment) => ({ childMemberId: enrolment.childMemberId, schoolName: enrolment.schoolName, location: enrolment.location ?? null, endsMinute: minuteOf(enrolment.hours?.ends) })),
    workEndsMinute: minuteOf(speaker),
    speakerMemberId: input.membership.memberId,
    workPlaces: offices.flatMap((office) => {
      const personName = nameOf(office.memberId);
      return personName ? [{ memberId: office.memberId, personName, location: office.location }] : [];
    }),
    languageCode: preferences.language,
    regionCode: preferences.region,
  }).catch((error: unknown) => {
    log.warn("hometalk.places_failed", { householdId: input.householdId, error: error instanceof Error ? error.name : "unknown" });
    return { kind: "unavailable" } as const;
  });
  const text = placesReply(request, outcome);
  return {
    text,
    places: outcome.kind === "found" ? outcome.places : null,
    kind: outcome.kind === "found" || outcome.kind === "none" || outcome.kind === "needs_home" ? outcome.kind : "other",
    request,
    outcome: outcome.kind,
    openQuestion: placesOpenQuestion(request, outcome, text),
  };
}

async function listPeople(supabase: Supabase, householdId: string): Promise<(Person & PersonLike)[]> {
  const { data } = await supabase
    .from("household_members")
    .select("id, display_name, member_type, nickname, relationship, date_of_birth, occupation")
    .eq("household_id", householdId)
    .eq("status", "active");

  type Row = {
    id: string;
    display_name: string;
    member_type: Person["memberType"];
    nickname: string | null;
    relationship: string | null;
    date_of_birth: string | null;
    occupation: string | null;
  };
  return ((data as Row[] | null) ?? []).map((row) => ({
    id: row.id,
    displayName: row.display_name,
    memberType: row.member_type,
    nickname: row.nickname,
    relationship: row.relationship,
    dateOfBirth: row.date_of_birth,
    occupation: row.occupation,
  }));
}

/**
 * Whether this turn may reach a model provider, and with how little (15-005,
 * and the product-direction update's "Priority A: make the brain real").
 *
 * The gate runs on every turn, before anything is understood, exactly as it
 * did while no provider was configured: building the consent check first and
 * the provider call behind it second is the order that keeps the promise.
 *
 * What goes: what the person said, and up to a few earlier turns of the same
 * conversation so that "actually make it 7" can be understood — each a
 * candidate that has to pass the household's data-use policy, with names
 * replaced by placeholders on the way out. What comes back is mapped back
 * here: a model that answers about "child a" is answering about a
 * placeholder, and only this server knows who that is.
 *
 * What is recorded is a code and a count, never the utterance's content.
 */
async function decideProviderRouting(
  supabase: Supabase,
  householdId: string,
  utterance: string,
  history: readonly ConversationTurn[],
  people: Person[],
  moment?: { role: string; localDateTime: string; pending: string | null; recent: string[]; language?: string | null },
  /** Past the plan's fair-use level (story 20-007): answered by the rules, with a disclosure. */
  overFairUse = false,
): Promise<{
  code: string;
  itemsSent: number;
  disclosure: string[];
  understand?: Understanding;
  /** One part of a request with several (Wave 4 §10), minimised and sent on its own. */
  understandPart?: (part: string) => Understanding;
  history?: ConversationTurn[];
  /** The household's data-use policy — the gate HomeBrain's facts pass through. */
  policy: DataUsePolicy;
  /** What was said, as it may leave the household (pseudonymised), when it may. */
  sentUtterance?: string;
  /** Drafts an answer from grounded facts. Absent when nothing may be sent or no provider is wired. */
  compose?: AnswerComposer;
  /** The same on the fast tier, for saying again what the rules found (`homebrain/reword.ts`). */
  quickCompose?: AnswerComposer;
  /** HomeBrain's reader for a question (AI first, owner 2026-12-09). Absent: the rules read it. */
  readQuestion?: QuestionReader;
  /** HomeBrain's model for what a message is (answer, keep, or both), shared with WhatsApp. Absent: the rules decide. */
  channel?: ChannelDecider;
  /** The model's pick of "which one" where grounding would ask (plan "AI for every decision", T1). Absent: the question is asked. */
  pickReferent?: ReferentPicker;
}> {
  const [policy, householdKey] = await Promise.all([
    loadDataUse(supabase, householdId),
    readHouseholdKey(householdId).catch(() => null),
  ]);

  const key = resolveModelKey(householdKey, (await currentPlatformKey()));

  const candidates: ContextCandidate[] = [
    { id: "utterance", contentClass: "general", need: "what was asked", text: utterance, relevant: true },
    ...(moment?.pending ? [{ id: "pending", contentClass: "general" as const, need: "what is waiting on the person", text: moment.pending, relevant: true }] : []),
    ...(moment && moment.recent.length > 0 ? [{ id: "recent", contentClass: "general" as const, need: "what the conversation was just about", text: moment.recent.join(", "), relevant: true }] : []),
    ...history.map((turn, index) => ({
      id: `history-${index}`,
      contentClass: "general" as const,
      need: "what was said just before",
      text: turn.text,
      relevant: true,
    })),
  ];

  const minimised = minimiseContext(candidates, { policy, people });
  const decision = routeToProvider({
    provider: key.provider,
    keySource: key.source,
    policy,
    hasContent: minimised.included.some((entry) => entry.id === "utterance"),
  });

  if (!decision.ok) {
    return { code: decision.code, itemsSent: 0, disclosure: [decision.reason], policy };
  }

  // Past the plan's fair-use level the household is served more simply, never
  // refused (story 20-007): the rules answer, and the household is told so.
  if (overFairUse) {
    return { code: "not_transmitted_fair_use", itemsSent: 0, disclosure: [FAIR_USE_DISCLOSURE], policy };
  }

  // Model calls are budgeted per household (Wave 5 §15). Past the budget the
  // turn is answered by the rules, and the household is told so. Nothing is
  // refused, and nothing leaves.
  if (!(await hitRateLimit(createAdminClient(), "ai.model", householdId))) {
    return {
      code: "not_transmitted_rate_limited",
      itemsSent: 0,
      disclosure: ["This household has asked a lot in the last hour, so this turn was answered from WonderHome's own rules. Nothing was sent to a model."],
      policy,
    };
  }

  const sentUtterance = minimised.included.find((entry) => entry.id === "utterance")?.text ?? utterance;
  const sentHistory: ConversationTurn[] = history
    .map((turn, index) => ({ turn, sent: minimised.included.find((entry) => entry.id === `history-${index}`) }))
    .filter((entry): entry is { turn: ConversationTurn; sent: { id: string; contentClass: "general"; text: string } } => Boolean(entry.sent))
    .map((entry) => ({ role: entry.turn.role, text: entry.sent.text }));

  const provider =
    decision.provider === "anthropic" && key.key
      ? { name: "Anthropic Claude", understand: createClaudeUnderstanding(key.key), compose: createAnswerComposer("anthropic", key.key), quickCompose: createAnswerComposer("anthropic", key.key, { quick: true }), readQuestion: createQuestionReader("anthropic", key.key) }
      : decision.provider === "google" && key.key
        ? { name: "Google Gemini", understand: createGeminiUnderstanding(key.key), compose: createAnswerComposer("google", key.key), quickCompose: createAnswerComposer("google", key.key, { quick: true }), readQuestion: createQuestionReader("google", key.key) }
        : decision.provider === "openai" && key.key
          ? { name: "OpenAI", understand: createOpenAIUnderstanding(key.key), compose: createAnswerComposer("openai", key.key), quickCompose: createAnswerComposer("openai", key.key, { quick: true }), readQuestion: createQuestionReader("openai", key.key) }
          : null;

  if (!provider) {
    return {
      code: "not_transmitted_no_client",
      itemsSent: 0,
      disclosure: [`No ${decision.provider} client is wired up yet. Nothing about your home was sent, and the assistant answered from its own rules.`],
      policy,
    };
  }

  // The model sees the pseudonymised text and answers about placeholders;
  // what it answers is mapped back to the household here, on this server.
  // The moment, as it may leave: the same minimisation as the utterance, so
  // a name in a pending question arrives as its placeholder.
  const sentText = (id: string) => minimised.included.find((entry) => entry.id === id)?.text ?? null;
  const runtime: RuntimeContext | undefined = moment
    ? { role: moment.role, localDateTime: moment.localDateTime, pending: sentText("pending"), recent: sentText("recent")?.split(", ") ?? [], language: moment.language ?? null }
    : undefined;
  // Every word the model wrote back ("Child A likes pink pasta") names a
  // person by placeholder. Placeholders are only this turn's: a member
  // added later shifts them, so one stored as-is would come to mean
  // somebody else. Real names go back in before anything is kept, and the
  // utterance is the member's own words, never the masked text the model
  // read (I-26: "Child B has a karate exam" was filed with HomeSend).
  const toHousehold = (understood: HouseholdIntent, said: string, pseudonyms: typeof minimised.pseudonyms): HouseholdIntent =>
    reidentifyIntent(understood, said, pseudonyms, people);
  const understand: Understanding = async (said, context) =>
    toHousehold(await provider.understand(sentUtterance, { ...context, history: sentHistory, runtime }), said, minimised.pseudonyms);
  // One part of a longer request goes through the same minimisation on its
  // own, so the model reads only that part — and a part the household's
  // consent will not let leave is read by the rules instead.
  const understandPart = (part: string): Understanding => async (said, context) => {
    const alone = minimiseContext([{ id: "utterance", contentClass: "general", need: "what was asked", text: part, relevant: true }], { policy, people });
    const sent = alone.included.find((entry) => entry.id === "utterance")?.text;
    if (!sent) return resolveDeterministicIntent(part, context);
    return toHousehold(await provider.understand(sent, { ...context, history: sentHistory, runtime }), said, alone.pseudonyms);
  };


  // "Which one did you mean?", decided by the model first (plan "AI for every decision", T1): the
  // rules' candidates and what was said go through the same minimisation, so a person is a role.
  const judge = createJudge(decision.provider!, key.key!);
  const pickReferent: ReferentPicker = async ({ utterance: said, question, candidates: labels }) => {
    const masked = minimiseContext(
      [
        { id: "utterance", contentClass: "general", need: "what was asked", text: said, relevant: true },
        { id: "question", contentClass: "general", need: "the question it would ask", text: question, relevant: true },
        ...labels.map((label, index) => ({ id: `candidate-${index}`, contentClass: "general" as const, need: "who or what it could be", text: label, relevant: true })),
      ],
      { policy, people },
    );
    const text = (id: string) => masked.included.find((entry) => entry.id === id)?.text;
    const shown = labels.map((_, index) => text(`candidate-${index}`));
    if (!text("utterance") || shown.some((label) => !label)) return null;
    const pick = await judge.pick({
      decision: "hometalk.which",
      ask: `Someone in the family said this to their home assistant, which would otherwise ask them: "${text("question") ?? "Which one?"}". Which one did they mean? Judge by what they said and the conversation just before. Answer none if it is not clear.`,
      subject: JSON.stringify({ said: text("utterance"), before: sentHistory.slice(-4).map((turn) => `${turn.role}: ${turn.text}`) }),
      candidates: shown.map((label, index) => ({ label: `C${index + 1}`, facts: label! })),
      allowNone: true,
    });
    return pick && pick.pick !== "none" ? Number(pick.pick.slice(1)) - 1 : null;
  };

  return {
    code: "transmitted",
    itemsSent: minimised.included.length,
    disclosure: [
      `What you said${sentHistory.length > 0 ? `, and the last ${sentHistory.length} turn${sentHistory.length === 1 ? "" : "s"} of this conversation,` : ""} went to ${provider.name} to understand your request. Names were replaced with roles first.`,
      ...(runtime
        ? [`With it went the date and time here, your role in the household${runtime.pending ? ", what was waiting on you" : ""}${runtime.recent && runtime.recent.length > 0 ? " and what the conversation was just about" : ""} — so "tomorrow" and "that" can be understood. Nothing else about your home was sent.`]
        : []),
    ],
    understand,
    understandPart,
    history: sentHistory,
    policy,
    sentUtterance,
    compose: provider.compose,
    quickCompose: provider.quickCompose,
    readQuestion: provider.readQuestion,
    channel: createChannelDecider(decision.provider, key.key!),
    pickReferent,
  };
}

/** Who is speaking, as a role the model may know — never a name. */
/**
 * How many facts may go in one answer. The policy's own `maxItems` was set
 * for a single utterance and a few turns of history; a whole home is more
 * lines than that, and the classes — not the count — are what the household
 * consented to.
 */
const FACT_BUDGET = 80;

/** Autonomy per outcome, from the responsibilities matrix; "prepare" (wait for a yes) if unset or unknown. */
async function autonomyLookup(supabase: Supabase, householdId: string) {
  const { data } = await supabase.from("responsibilities").select("outcome_key, ai_mode").eq("household_id", householdId);
  const modes = new Map<string, AutonomyMode>(((data as { outcome_key: string; ai_mode: AutonomyMode }[] | null) ?? []).map((row) => [row.outcome_key, row.ai_mode]));
  return (outcomeKey: string | null): AutonomyMode => (outcomeKey && modes.get(outcomeKey) === "execute" ? "execute" : "prepare");
}

/**
 * The engine is synchronous, so the three features a consequential intent can
 * need are checked before the turn rather than inside it. Kept explicit rather
 * than generic: these are the only actions whose entitlement differs from the
 * conversation's own.
 */
async function consequentialEntitlements(
  supabase: Supabase,
  householdId: string,
): Promise<Record<"finance.bills" | "commerce.orders" | "family.events" | "ai.agent_runs" | "health.tracking" | "meals.planning" | "school.connector" | "home.maintenance", boolean>> {
  const [bills, orders, events, agentRuns, health, meals, school, home] = await Promise.all([
    may(supabase, householdId, "finance.bills"),
    may(supabase, householdId, "commerce.orders"),
    may(supabase, householdId, "family.events"),
    may(supabase, householdId, "ai.agent_runs"),
    may(supabase, householdId, "health.tracking"),
    may(supabase, householdId, "meals.planning"),
    may(supabase, householdId, "school.connector"),
    may(supabase, householdId, "home.maintenance"),
  ]);
  return {
    "finance.bills": bills.allowed,
    "commerce.orders": orders.allowed,
    "family.events": events.allowed,
    "ai.agent_runs": agentRuns.allowed,
    "health.tracking": health.allowed,
    "meals.planning": meals.allowed,
    "school.connector": school.allowed,
    "home.maintenance": home.allowed,
  };
}

/** A household's facts narrowed to what a channel may reach (voice phases 2–3). Unchanged without limits. */
function scopedContext(context: HouseholdContext, limits: ChannelLimits | undefined): HouseholdContext {
  if (!limits) return context;
  return { ...context, snapshot: { ...context.snapshot, items: narrowToChannel(context.snapshot.items, limits) } };
}

// ---------------------------------------------------------------------------
// The person's own language (story 22-005)
// ---------------------------------------------------------------------------

/** What a turn learns on the way that its replies' language depends on. */
type Speaking = {
  /** Every content class the turn's replies are about. "general" always. */
  carried: Set<ContentClass>;
  membership: HouseholdMembership | null;
  people: (Person & PersonLike)[] | null;
};

function carry(speaking: Speaking, classes: readonly ContentClass[]): void {
  for (const contentClass of classes) speaking.carried.add(contentClass);
}

/** What a HomeBrain answer is about: the classes of the facts it could rest on. */
function classesOf(answer: HomeBrainAnswer): ContentClass[] {
  return [...new Set(answer.facts.filter((fact) => fact.relevant).map((fact) => contentClassFor(fact.privacyClass)))];
}

/** The person's language in English words, for the model reading them — null for English. */
function languageOf(membership: HouseholdMembership): string | null {
  const code = preferencesOf(membership.locale, membership.household.timezone).language;
  return code === "en" ? null : languageInfo(code).englishName;
}

type TurnResult = Awaited<ReturnType<typeof turnInEnglish>>;
type ShownReply = { id: string; text: string };

/**
 * One tap after something was done (2026-12-23): Undo where undo works, and
 * the question whose answer now shows it. On the app's own screen only, and
 * only on the last reply: "undo" takes back the last thing.
 */
async function withNextSteps<T extends object>(input: HomeTalkInput, result: T, speaking: Speaking): Promise<T & { next?: ShownStarter[] }> {
  if (input.limits || (input.source ?? "web") !== "web" || !speaking.membership || !("reply" in result)) return result;
  // A turn may offer its own next steps (the dishes it suggested); otherwise they follow from what was done.
  const steps = "nextStarters" in result ? (result.nextStarters as Starter[]) : nextStepsFor((result.reply as { action?: ConversationAction | null } | undefined)?.action);
  if (steps.length === 0) return result;
  const t = await translatorFor(preferencesOf(speaking.membership.locale, speaking.membership.household.timezone).language);
  return { ...result, next: shownStarters(steps, t) };
}

/**
 * Each reply of a turn as its person should see it. The English stays the
 * message's content — what was validated, what the model reads as history,
 * what a summary quotes; the translation, or why there is none, is kept
 * beside it. External voice channels are left alone: their own assistant
 * speaks to the person in its own voice and language settings.
 */
async function inTheirLanguage(input: HomeTalkInput, result: TurnResult, speaking: Speaking): Promise<TurnResult & { language?: { code: string; localized: boolean } }> {
  const membership = speaking.membership;
  if (!membership || input.limits || (input.source ?? "web") !== "web") return result;
  // The welcome is already in their language, from the catalog.
  if ("welcomeLocalized" in result) return result;
  const code = preferencesOf(membership.locale, membership.household.timezone).language;
  if (code === "en") return result;

  const replies = new Map<string, ShownReply>();
  if ("replies" in result && Array.isArray(result.replies)) for (const reply of result.replies as ShownReply[]) replies.set(reply.id, reply);
  const last = result.reply as ShownReply | undefined;
  if (last && !replies.has(last.id)) replies.set(last.id, last);
  if (replies.size === 0) return result;

  const provider = "privacy" in result ? result.privacy?.provider : undefined;
  const consent = await translationConsent(input, provider, speaking.carried);
  const names = namesIn(speaking.people ?? [], membership);
  const t = await translatorFor(code);
  const admin = createAdminClient();

  // One reply is shown a checked line at a time as it is translated (14-057); several would overwrite each other.
  const onWords = replies.size === 1 ? input.onWords : undefined;
  let localized = true;
  await Promise.all(
    [...replies.values()].map(async (reply) => {
      const english = reply.text;
      const started = Date.now();
      let firstLineMs: number | null = null;
      const show = onWords
        ? (text: string) => {
            firstLineMs ??= Date.now() - started;
            onWords(text);
          }
        : undefined;
      const shown = consent.permitted
        ? await localizeReply(english, { language: languageInfo(code).englishName, names, translate: consent.translate, onWords: show })
        : { text: english, localized: false, fallback: consent.refused };
      const text = shown.localized ? shown.text : `${english}\n\n${t(englishNoticeKey(shown.fallback))}`;
      if (!shown.localized) localized = false;
      // Every object the result holds for this reply shows the same words.
      for (const holder of [result.reply as ShownReply | undefined, ...(("replies" in result && Array.isArray(result.replies)) ? (result.replies as ShownReply[]) : [])]) {
        if (holder?.id === reply.id) holder.text = text;
      }
      await recordShown(admin, reply.id, { language: code, text: shown.localized ? shown.text : null, fallback: shown.fallback ?? null, ms: Date.now() - started, firstLineMs }).catch((error) =>
        log.warn("reply language not recorded", { reason: error instanceof Error ? error.message : "unknown" }),
      );
    }),
  );
  return { ...result, language: { code, localized } };
}

/**
 * Whether this turn's replies may go to the model provider to be put into
 * the person's language: the same consent, provider and budget that let
 * anything leave, and every class the replies carry agreed to.
 */
async function translationConsent(
  input: HomeTalkInput,
  provider: string | undefined,
  carried: ReadonlySet<ContentClass>,
): Promise<{ permitted: true; translate: ReplyTranslator | null } | { permitted: false; refused: TranslationFallback }> {
  // Served from the rules for fair use or the hourly budget: nothing more leaves this turn.
  if (provider === "not_transmitted_fair_use" || provider === "not_transmitted_rate_limited") return { permitted: false, refused: "no_model" };
  const [policy, householdKey] = await Promise.all([
    loadDataUse(input.supabase, input.householdId),
    readHouseholdKey(input.householdId).catch(() => null),
  ]);
  const key = resolveModelKey(householdKey, (await currentPlatformKey()));
  const route = routeToProvider({ provider: key.provider, keySource: key.source, policy, hasContent: true });
  if (!route.ok) return { permitted: false, refused: route.code === "no_provider_configured" ? "no_model" : "not_permitted" };
  if (!mayTranslate(policy, carried)) return { permitted: false, refused: "not_permitted" };
  // A turn that asked no model yet (a decision, a summary) is counted now.
  if (provider === undefined && !(await hitRateLimit(createAdminClient(), "ai.model", input.householdId))) return { permitted: false, refused: "no_model" };
  return { permitted: true, translate: key.key ? createReplyTranslator(route.provider, key.key) : null };
}

/** Every name a reply might carry, whole and first-name, so none is ever handed to a translator. */
function namesIn(people: readonly (Person & PersonLike)[], membership: HouseholdMembership): string[] {
  const whole = [...people.map((person) => person.displayName), membership.displayName, membership.household.name].filter((name): name is string => Boolean(name));
  return [...new Set([...whole, ...whole.map((name) => name.split(/\s+/)[0] ?? "")])].filter((name) => name.length > 1);
}

async function recordShown(admin: ReturnType<typeof createAdminClient>, messageId: string, shown: { language: string; text: string | null; fallback: string | null; ms: number; firstLineMs: number | null }): Promise<void> {
  const { data } = await admin.from("conversation_messages").select("metadata").eq("id", messageId).maybeSingle();
  const metadata = { ...((data?.metadata as Record<string, unknown> | null) ?? {}), localized: shown };
  const { error } = await admin.from("conversation_messages").update({ metadata }).eq("id", messageId);
  if (error) throw new Error(`recordShown failed: ${error.code ?? "unknown"}`);
}

/** "Take me to the grocery list" (conversation/screens.ts): what to say, and the screen, when this person is offered it. */
function screenReply(intent: HouseholdIntent, view: Viewer, source: string): { text: string; navigate: string | null } {
  return openScreenReply(intent.parameters.screen, { viewer: { permissions: view.permissions, tone: view.tone }, hasScreen: source !== "alexa", because: intent.parameters.because });
}

/**
 * An adult's answer to a child's or helper's request (the owner,
 * 2026-10-20; `conversation/referral.ts`). Only a guardian of the requester
 * or an Admin may answer. An approval carries the exact proposal out through
 * the same executor as any approved HomeTalk action, on the adult's own
 * session, and is refused if the proposal changed since it was asked for or
 * lapsed. Either way the requester is told in their own conversation.
 */
export async function answerReferral(input: {
  supabase: Supabase;
  householdId: string;
  approver: HouseholdMembership;
  approvalId: string;
  decision: "approved" | "rejected";
}): Promise<{ ok: true; text: string } | { ok: false; reason: string }> {
  const { closeApproval, mayApproveFor, REFERRAL_TTL_MINUTES } = await import("@wonderhome/core/conversation/referral");
  const admin = createAdminClient();
  const { data: approval } = await admin
    .from("approvals")
    .select("id, status, expires_at, action_fingerprint, conversation_action_id, conversation_actions(session_id, payload)")
    .eq("id", input.approvalId)
    .eq("household_id", input.householdId)
    .eq("requested_by", "member")
    .maybeSingle();
  if (!approval || approval.status !== "pending" || !approval.conversation_action_id) return { ok: false, reason: "That request has already been answered." };
  const raw = approval.conversation_actions as { session_id?: string; payload?: Record<string, unknown> } | { session_id?: string; payload?: Record<string, unknown> }[] | null;
  const action = Array.isArray(raw) ? raw[0] : raw;
  const referral = (action?.payload?.referral as { requesterMemberId?: string } | undefined) ?? {};
  const requesterMemberId = referral.requesterMemberId;
  if (!requesterMemberId || !action?.session_id) return { ok: false, reason: "That request can no longer be found." };
  if (!(await mayApproveFor(admin, { householdId: input.householdId, approverMemberId: input.approver.memberId, requesterMemberId }))) {
    return { ok: false, reason: "Only their guardian or an Admin can answer this." };
  }
  if (new Date(approval.expires_at as string).getTime() <= Date.now()) {
    await closeApproval(admin, { householdId: input.householdId, approvalId: input.approvalId, status: "expired" });
    return { ok: false, reason: "That request has timed out. They can ask again." };
  }

  const approverName = input.approver.preferredName ?? input.approver.displayName.split(/\s+/)[0] ?? input.approver.displayName;
  const fingerprint = typeof approval.action_fingerprint === "string" && approval.action_fingerprint.startsWith("fp-") ? approval.action_fingerprint : null;
  const decided = await decideAction(admin, {
    householdId: input.householdId,
    actionId: approval.conversation_action_id as string,
    memberId: input.approver.memberId,
    decision: input.decision,
    seen: fingerprint,
    ttlMinutes: REFERRAL_TTL_MINUTES,
  });
  if (!decided) {
    await closeApproval(admin, { householdId: input.householdId, approvalId: input.approvalId, status: "expired" });
    return { ok: false, reason: "That request is no longer waiting." };
  }
  if (decided.refused) {
    await closeApproval(admin, { householdId: input.householdId, approvalId: input.approvalId, status: "expired" });
    await recordMessage(admin, { householdId: input.householdId, sessionId: action.session_id, role: "assistant", content: `${approverName} could not OK it because it changed or timed out, so nothing was changed. Ask again and I will send it fresh.`, metadata: { referralAnswered: input.approvalId } });
    return { ok: false, reason: approvalRefusal(decided.refused) };
  }

  const summary = decided.preview?.summary ?? "your request";
  const said = `${summary.charAt(0).toLowerCase()}${summary.slice(1)}`;
  if (input.decision === "rejected") {
    await closeApproval(admin, { householdId: input.householdId, approvalId: input.approvalId, status: "rejected" });
    await recordMessage(admin, { householdId: input.householdId, sessionId: action.session_id, role: "assistant", content: `${approverName} said no to ${said}, so nothing was changed.`, metadata: { referralAnswered: input.approvalId } });
    return { ok: true, text: "Declined. Nothing was changed." };
  }

  const { data: requester } = await admin.from("household_members").select("member_type").eq("id", requesterMemberId).maybeSingle();
  const people = await listPeople(input.supabase, input.householdId);
  const actingFor = { ...input.approver, memberId: requesterMemberId, memberType: (requester?.member_type as HouseholdMembership["memberType"] | undefined) ?? input.approver.memberType };
  const done = await carryOutApproved({ admin, supabase: input.supabase, householdId: input.householdId, membership: actingFor, action: decided, people, source: "web", modality: "text", forSomeoneElse: true });
  await closeApproval(admin, { householdId: input.householdId, approvalId: input.approvalId, status: "approved" });
  const ran = done.action.status === "executed";
  await recordMessage(admin, {
    householdId: input.householdId,
    sessionId: action.session_id,
    role: "assistant",
    content: `${approverName} said yes. ${done.text}`,
    metadata: { referralAnswered: input.approvalId },
  });
  return ran ? { ok: true, text: done.text } : { ok: false, reason: done.text };
}

/**
 * The answers to pick under a question HomeTalk leaves open (principle 20,
 * `hometalk/choices.ts`): labels in the person's language, each sending the
 * English HomeTalk reads. A grocery's amounts come from the catalog. Never
 * throws: a question without choices is still a question.
 */
async function choicesOf(supabase: SupabaseClient, membership: HouseholdMembership, people: readonly Person[], question: PendingClarification): Promise<HomeTalkChoices | null> {
  try {
    const timezone = membership.household.timezone;
    const [t, amounts] = await Promise.all([translatorFor(preferencesOf(membership.locale, timezone).language), amountsFor(supabase, question)]);
    const names = people.map((person) => person.displayName.split(/\s+/)[0] ?? person.displayName).filter(Boolean);
    return choicesFor(question, { t, now: new Date(), timezone, people: names, amounts });
  } catch {
    return null;
  }
}

/** A question an executor left open: HomeTalk's next question about a HomeSend item. */
function isIntakeQuestion(value: unknown): value is PendingClarification {
  const pending = value as Partial<PendingClarification> | null | undefined;
  return Boolean(pending && (pending.action === "complete_homesend_item" || pending.action === "check_homesend_entry") && typeof pending.question === "string");
}
