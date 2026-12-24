import { datedThingInReminder } from "../homebrain/dated-reminder";
import { appointmentFromReminder, settleAppointment } from "./appointment-reading";
import { isRecording } from "./consent";
import { normaliseUtterance } from "./normalise";
import { readWhyQuestion } from "../homebrain/why";
import type { AutonomyMode } from "../household/autonomy";
import type { PermissionContext } from "../identity/permissions";
import { answerClarification, clarificationFrom, escalatedQuestion, isFreshRequest, leavesQuestion, type PendingClarification } from "./clarify";
import { resolveFixtureIntent } from "./fixtures";
import { needsGrounding, type Grounding } from "./grounding";
import {
  CLARIFY_BELOW_CONFIDENCE,
  isConsequential,
  resolveShortReply,
  type HouseholdIntent,
  type PendingProposal,
} from "./intent";
import { isLeaveIt, LEFT_AS_IT_IS, NOTHING_TO_LEAVE } from "./leave-it";
import { extractMemory, type Memory } from "./memory";
import { needsRecording, neverTheirs, proposeFromIntent, type ActionPreview, type Proposal } from "./proposal";
import type { FocusEntity } from "./references";
import { notAThingToBuy, resolveRuleIntent, rulesAnswerItself, sameRuleReading } from "./rules";
import { isFamilyOverviewQuestion, isRosterQuestion } from "./roster";
import { settleRepeat } from "./repeat-phrase";

/**
 * One turn of conversation, from what was said to what WonderHome says back.
 *
 * Pure: everything it needs arrives as input and everything it decides leaves
 * as output, so the same turn can be run in a request, in a test and in an
 * evaluation and give the same answer. The route around it does the reading
 * and writing.
 *
 * Understanding defaults to `resolveFixtureIntent` — deterministic, and still
 * exactly right for a household with no model provider configured, per
 * CLAUDE.md's rule that a provider is live only once it is. The seam is
 * `understand`: a live provider (`ai/model-client.ts`'s
 * `createClaudeUnderstanding`) slots in there and nothing downstream changes,
 * because nothing downstream ever trusted the model with a decision — hence
 * `Understanding` may return a promise, but every gate after it still runs on
 * the plain `HouseholdIntent` it resolves to.
 */

/** Below this, a voice transcript is read back before it is acted on. */
export const CONFIRM_TRANSCRIPT_BELOW = 0.6;

/** How long a proposal waits for a yes before a stray yes stops counting. */
export const PROPOSAL_TTL_MINUTES = 10;

/**
 * One earlier turn of the same conversation, for an understanding that can
 * use it. Text only, already minimised and pseudonymised by the caller —
 * this type carries no household identity on purpose.
 */
export type ConversationTurn = { role: "member" | "assistant"; text: string };

/**
 * What the understanding is told about this moment (Wave 4 §17) — never
 * the household itself. Each line is already minimised by the caller: a
 * role, not a name; the local date and time; what is waiting; the labels of
 * the few things the conversation is about (people only as placeholders).
 */
export type RuntimeContext = {
  /** "an adult of the household", "a child", "a helper". */
  role: string;
  /** "Wednesday 23 September 2026, 18:10 (Asia/Kolkata)". */
  localDateTime: string;
  /** The proposal waiting for a yes, or the question just asked, in plain words. */
  pending?: string | null;
  /** What the last few turns were about: "milk", "Tomato pasta". */
  recent?: readonly string[];
  /**
   * The person's language in English words ("Hindi"), when it is not
   * English (story 22-005). They may speak it, English, or a mix; what the
   * model returns stays the same language-neutral intent either way.
   */
  language?: string | null;
};

export type Understanding = (
  utterance: string,
  context: { actorMemberId: string; channel: "text" | "voice"; history?: readonly ConversationTurn[]; runtime?: RuntimeContext },
) => HouseholdIntent | Promise<HouseholdIntent>;

/**
 * Understanding with no model: the taught fixtures first, then the rules.
 * Deterministic, and still the right answer for a household with no
 * provider configured, per CLAUDE.md's rule that a provider is live only
 * once it is.
 */
export function resolveDeterministicIntent(
  utterance: string,
  context: { actorMemberId: string; channel: "text" | "voice" },
): HouseholdIntent {
  const fixture = resolveFixtureIntent(utterance, context);
  if (fixture.action !== "unknown") return { ...fixture, understanding: { source: "fixture" } };
  return resolveRuleIntent(utterance, context);
}

export type TurnInput = {
  utterance: string;
  channel: "text" | "voice";
  /** From the speech recogniser; absent for text. */
  transcriptConfidence?: number;
  actor: PermissionContext & { memberId: string };
  /** What the sentence is about is already on file (the record open on screen), so it is never written down again. */
  alreadyOnRecord?: boolean;
  /** The last proposal still waiting for a yes or no, if any. */
  pending: PendingProposal | null;
  /** Autonomy configured for the outcome an intent touches. */
  autonomyFor: (outcomeKey: string | null) => AutonomyMode;
  /** Whether the household's plan includes what the intent needs. */
  entitledFor: (intent: HouseholdIntent) => boolean;
  /**
   * Whether a governed tool exists that can carry this intent out right now.
   * Autonomy may say "execute", but a turn only claims "done" when something
   * actually did it; otherwise the proposal is downgraded to "prepared". Saying
   * done and doing nothing is the one lie this product must never tell.
   */
  executable?: (intent: HouseholdIntent) => boolean;
  sessionId: string;
  understand?: Understanding;
  /** Earlier turns of this session, for an understanding that can use them. */
  history?: readonly ConversationTurn[];
  /** This moment, for an understanding that is a model (§17). */
  runtime?: RuntimeContext;
  /**
   * The question WonderHome asked last turn, if it asked one. This turn is
   * read as the answer to it before it is read as anything else, and the
   * same question is never asked twice (story 04-011).
   */
  clarifying?: PendingClarification | null;
  /**
   * Grounding (Wave 4): turns an understood intent into the household's
   * own records — a member id, a local date, what "that" was — or into one
   * focused question. Runs before any proposal exists, and never
   * authorizes anything. Absent, the intent goes on exactly as understood.
   */
  ground?: (intent: HouseholdIntent) => Grounding | Promise<Grounding>;
  /**
   * What the channel the turn arrived on may ask for (a linked voice
   * assistant's scopes, voice phase 2). Checked as soon as the intent is
   * understood — before grounding asks anything and before any proposal —
   * and it only ever narrows: every other gate still runs on what it lets
   * through. Absent, the channel is the household's own app.
   */
  channelLimits?: { allows: (intent: HouseholdIntent) => boolean; refusal: string };
  /** The household turned on "Ask before acting on what I say" (Settings → AI Assistant, §3.9). */
  confirmRequestedChanges?: boolean;
  /** Money or health kept on "Wait for review" (decision 2): a bill or appointment is asked first. */
  moneyHealthReview?: Partial<Record<"money" | "health", boolean>>;
  now?: Date;
};

export type TurnResult =
  | { kind: "approve"; actionId: string; text: string }
  | { kind: "reject"; actionId: string; text: string }
  | { kind: "confirm_transcript"; text: string; heard: string }
  | {
      kind: "reply";
      intent: HouseholdIntent;
      proposal: Proposal;
      text: string;
      /** A proposal to write down for a later yes or no. */
      record: boolean;
      memory: Memory | null;
      /** Set when this turn asked a question, for the next turn to answer. */
      clarification?: PendingClarification | null;
      /** What this turn was about, for the next turn's "that" (Wave 4 §8, §16). */
      focus?: FocusEntity[];
    };

export async function converse(raw: TurnInput): Promise<TurnResult> {
  // Everything below reads what was meant, not how it was said: spoken
  // lead-ins and wrappers are taken off first (HomeBrain 4.0 §3.1,
  // `normalise.ts`). The caller records the person's own words.
  const input: TurnInput = { ...raw, utterance: normaliseUtterance(raw.utterance).canonical };
  const now = input.now ?? new Date();

  // "Yes", "no" and "do it" only mean something against what was just proposed.
  // A yes or no to HomeTalk's own offer to fill in HomeSend details (14-050) answers that question, not a proposal.
  const answersOffer = input.clarifying?.action === "fill_homesend_details" && !input.pending;
  // So does a yes to "Did you mean 2 L of milk?" (25-037).
  const answersMeant = input.clarifying?.parameters.awaiting === "quantity" && typeof input.clarifying.parameters.quantityMeant === "string" && !input.pending;
  // "Leave it", "never mind" to an open question, with no proposal waiting, answers that question (2026-10-27).
  // Read before normalising too: "no thanks" normalises to a bare "no".
  const leaveWords = isLeaveIt(raw.utterance) ? raw.utterance : input.utterance;
  const leavesIt = !input.pending && isLeaveIt(leaveWords);
  // A yes or no to HomeTalk's check on an entry added as Checking (14-061) answers that check.
  const answersCheck = input.clarifying?.action === "check_homesend_entry" && !input.pending;
  const short = answersOffer || answersMeant || answersCheck || (leavesIt && input.clarifying) ? ({ kind: "not_a_short_reply" } as const) : resolveShortReply(input.utterance, input.pending, now);
  switch (short.kind) {
    case "approve":
      // Not "done": nothing has run yet. The route carries it out through the
      // governed executor and says what actually happened (Wave 2 §11).
      return { kind: "approve", actionId: short.actionId, text: "Got it — I have your go-ahead." };
    case "reject":
      return { kind: "reject", actionId: short.actionId, text: "Understood. I have left that alone." };
    case "no_pending_proposal":
      return {
        kind: "reply",
        intent: unknownIntent(input),
        proposal: { kind: "clarify", question: "There is nothing waiting for a yes right now. What would you like me to do?" },
        text: "There is nothing waiting for a yes right now. What would you like me to do?",
        record: false,
        memory: null,
      };
    case "expired":
      return {
        kind: "reply",
        intent: unknownIntent(input),
        proposal: { kind: "clarify", question: `That was a while ago, so I did not take it as a yes. Should I still "${short.summary}"?` },
        text: `That was a while ago, so I did not take it as a yes. Should I still "${lower(short.summary)}"?`,
        record: false,
        memory: null,
      };
    case "not_a_short_reply":
      break;
  }

  // "Skip" to a question with no "leave it" of its own closes it with nothing done; with nothing asked
  // and nothing waiting, it is said plainly. Never "I did not follow that", never a HomeSend item.
  if (leavesIt && (!input.clarifying || leavesQuestion(input.clarifying, leaveWords))) {
    const text = input.clarifying ? LEFT_AS_IT_IS : NOTHING_TO_LEAVE;
    return { kind: "reply", intent: unknownIntent(input), proposal: { kind: "answer", summary: text }, text, record: false, memory: null, clarification: null };
  }

  const understand = input.understand ?? resolveDeterministicIntent;
  const context = { actorMemberId: input.actor.memberId, channel: input.channel, history: input.history, runtime: input.runtime };

  // A question WonderHome asked is a promise to use the answer. Reading
  // this turn against it first is what stops the loop where the same
  // question comes back however clearly somebody answers it.
  // "Why are you asking me this?" is a question about the question, never its answer.
  const answered = input.clarifying && !readWhyQuestion(input.utterance)
    ? answerClarification(input.clarifying, input.utterance, {
        actorMemberId: input.actor.memberId,
        channel: input.channel,
      })
    : null;
  // An understanding that throws — a timeout, an outage it did not catch
  // itself — is a model that did not answer: the rules below take over, and
  // the turn never fails because of it (test spec PERF-004).
  let intent =
    answered ??
    (await Promise.resolve()
      .then(() => understand(input.utterance, context))
      .catch((): HouseholdIntent => ({
        action: "unknown",
        actorMemberId: input.actor.memberId,
        target: { kind: "unspecified" },
        parameters: {},
        confidence: 0,
        channel: input.channel,
        utterance: input.utterance,
        understanding: { source: "model", failure: "provider_error" },
      })));

  // A model that did not answer, or answered "unknown" for something the
  // rules plainly read, is not the last word: the rules are the safety net
  // under any understanding, so an outage degrades to "works for the
  // ordinary requests" rather than "understands nothing".
  if (!answered && intent.action === "unknown") {
    const fallback = resolveRuleIntent(input.utterance, context);
    if (fallback.action !== "unknown") {
      intent = fallback;
    } else if (intent.understanding?.failure) {
      // Keep the failure on the intent so the reply can say what actually
      // happened — unless the rules have a specific question to ask, which
      // is more useful than "I could not reach my model".
      intent = { ...fallback, understanding: fallback.parameters.clarify ? fallback.understanding : intent.understanding };
    } else if (fallback.parameters.clarify) {
      intent = fallback;
    }
  } else if (!answered && intent.understanding?.source === "model") {
    // The model and the rules can agree on what was asked while the model
    // leaves out a detail the rules read straight from the words — "remind
    // me to pick up coriander this evening" came back from a real model
    // with no day at all, and the turn asked "when?". Where both read the
    // same action, the rules fill only what the model left unsaid; nothing
    // the model did say is overwritten, and nothing is added that the
    // household's own words do not carry.
    const rules = resolveRuleIntent(input.utterance, context);
    if (asksAboutAThing(input.utterance) && intent.action !== "ask_status" && intent.action !== "greet") {
      // "milk?" asks; it never adds (WhatsApp, 2026-11-22: a real model read it as "add milk to the
      // groceries"). A lone thing with a question mark is a question, not a request: the rules' reading
      // (what is on record about it, and one question) stands over any change the model would make.
      intent = rules;
    } else if (intent.action === "file_with_homesend" && rules.action === "set_reminder") {
      // "Add a reminder for Asmi's music exam on 24th" asks for a reminder. A real model sometimes files the exam and
      // drops the reminder (live run, 2026-12-24, HU-101); set as a reminder, the exam is recorded with it (`withDatedThing`).
      intent = rules;
    } else if (rulesAnswerItself(rules) && !sameRuleReading(rules, intent) && intent.confidence < CLARIFY_BELOW_CONFIDENCE) {
      // A question the rules answer from the whole record — who is in the
      // family, how they are related, who likes what, where to go. The model
      // leads (owner, 2026-12-09: AI first), and its prompt names these
      // questions ("people", "relations", "likes", find_places) since a real
      // model (Anthropic, 21 Oct 2026) read "who is in the family?" as a
      // general status question. The rules' reading stands only where the
      // model was not sure of its own. These are reads, so the rules can
      // only make the turn safer, never do more than was asked.
      intent = rules;
    } else if (rules.action === intent.action) {
      const filled: Record<string, unknown> = { ...intent.parameters };
      for (const [key, value] of Object.entries(rules.parameters)) {
        if (key !== "clarify" && (filled[key] === undefined || filled[key] === null)) filled[key] = value;
      }
      // Two readings of the same action are better evidence than one: a real
      // model (Anthropic, 21 Oct 2026) scored "pay the electricity bill" and
      // "move it to Friday" below the clarify line while the rules read each
      // plainly, and the turn asked "which bill?". The higher of the two
      // stands; a consequential act still waits for a person's yes.
      // What it is about, too: "move it to Friday" came back with no target at all, and the turn asked what should
      // move with the science project just discussed (live run, 2026-12-24, HT-06). The rules' "it" is then grounded.
      const target = intent.target.kind === "unspecified" && !intent.target.reference ? rules.target : intent.target;
      intent = { ...intent, target, parameters: filled, confidence: Math.max(intent.confidence, rules.confidence) };
    }
    // "What does Asmi like?" read by the model names her as the target; the likes answer reads her as the subject.
    if (intent.action === "ask_status" && intent.parameters.scope === "likes" && typeof intent.parameters.subject !== "string" && intent.target.kind === "member" && intent.target.reference) {
      intent = { ...intent, parameters: { ...intent.parameters, subject: intent.target.reference } };
    }
    // "Who is Asmi's class teacher?" asks about someone outside the family: read as how the family is related (live
    // run, 2026-12-24, HT-141) it listed everyone but the teacher.
    if (intent.action === "ask_status" && intent.parameters.scope === "relations" && rules.parameters.scope !== "relations" && /\b(?:teacher|tutor|coach|principal|doctor|dentist)\b/i.test(input.utterance)) {
      intent = { ...intent, parameters: { ...intent.parameters, scope: "home" } };
    }
    // "What do you know about Asmi?" is about her, not who the household is: a real model (live run,
    // 2026-12-12, HT-117) read it as the "people" scope and the turn listed the whole family. A "people" reading
    // that names one member, when the words ask neither who the household is nor about the family as a whole,
    // is answered about that person (HomeBrain's at-a-glance answer).
    if (intent.action === "ask_status" && intent.parameters.scope === "people" && intent.target.kind === "member" && intent.target.reference && !isRosterQuestion(input.utterance) && !isFamilyOverviewQuestion(input.utterance)) {
      intent = { ...intent, parameters: { ...intent.parameters, scope: "home" } };
    }
  }

  // How often a reminder comes back is settled before its day is (HOME-19): "every day" is not a day.
  intent = settleRepeat(intent);
  // A doctor's appointment said as a reminder is the appointment, recorded where appointments live (2026-11-20).
  if (!answered || answered.action === "set_reminder") intent = appointmentFromReminder(intent);
  intent = settleAppointment(intent);
  // A reminder for a dated thing ("a reminder for Asmi's music exam on 24th") records the thing too (2026-11-22):
  // HomeBrain reads whether it names one; the executor files it through HomeSend and ties the reminder to it.
  if (input.alreadyOnRecord !== true) intent = withDatedThing(intent);

  // A link, a map or directions is never a thing to buy, whoever read it as one: "add maps link" is never
  // put on the list or asked "how much" (the owner, 2026-10-27).
  if (intent.action === "add_to_list" && !answered) {
    const named = [intent.parameters.item, ...(Array.isArray(intent.parameters.items) ? intent.parameters.items : [])].filter((entry): entry is string => typeof entry === "string");
    if (named.length > 0 && named.every(notAThingToBuy)) intent = { ...intent, action: "unknown", target: { kind: "unspecified" }, parameters: {}, confidence: 0 };
  }

  // Outside what this channel may ask for: refused before anything is asked
  // or proposed, the way a permission refusal is.
  if (input.channelLimits && !input.channelLimits.allows(intent)) {
    return {
      kind: "reply",
      intent,
      proposal: { kind: "refused", reason: input.channelLimits.refusal },
      text: input.channelLimits.refusal,
      record: false,
      memory: null,
    };
  }

  // A shaky transcript of something consequential is read back, never acted on.
  if (
    input.channel === "voice" &&
    typeof input.transcriptConfidence === "number" &&
    input.transcriptConfidence < CONFIRM_TRANSCRIPT_BELOW &&
    isConsequential(intent.action)
  ) {
    return {
      kind: "confirm_transcript",
      heard: raw.utterance,
      text: `I heard "${raw.utterance}" but I am not certain. Could you say that again, or type it?`,
    };
  }

  // Grounding (Wave 4 §6–§8): what was meant, given this household. A
  // mention becomes a member, a phrase a date, "that" the thing it was — or
  // the turn asks one focused question. Nothing is proposed from an intent
  // that still carries a guess.
  let focus: FocusEntity[] = [];
  // Who may never do this is told so below, before anything is asked about it.
  if (input.ground && needsGrounding(intent) && !neverTheirs(intent, input.actor)) {
    const grounding = await input.ground(intent);
    if (grounding.kind === "settled") {
      return {
        kind: "reply",
        intent: grounding.intent,
        proposal: grounding.refused ? { kind: "refused", reason: grounding.text } : { kind: "answer", summary: grounding.text },
        text: grounding.text,
        record: false,
        memory: null,
        clarification: null,
        focus: grounding.focus,
      };
    }
    if (grounding.kind === "clarify") {
      const repeated =
        input.clarifying !== null &&
        input.clarifying !== undefined &&
        input.clarifying.action === grounding.intent.action &&
        input.clarifying.parameters.awaiting === grounding.awaiting &&
        // A whole new request is asked the real question again, choices and all.
        !isFreshRequest(input.utterance, grounding.awaiting);
      const question = repeated ? escalatedQuestion({ ...input.clarifying!, parameters: grounding.intent.parameters }) : grounding.question;
      return {
        kind: "reply",
        intent: grounding.intent,
        proposal: { kind: "clarify", question },
        text: question,
        record: false,
        memory: null,
        clarification: clarificationFrom({ intent: grounding.intent, question, utterance: input.utterance, previous: input.clarifying ?? null }),
        focus: grounding.candidates,
      };
    }
    intent = grounding.intent;
    focus = grounding.focus;
  }

  const proposed = proposeFromIntent(intent, {
    actor: input.actor,
    autonomy: input.autonomyFor(intent.target.reference ?? null),
    entitled: input.entitledFor(intent),
    // A turn is always a person speaking for themselves (HomeBrain 4.0 §3.9).
    requestedBy: "person",
    confirmRequested: input.confirmRequestedChanges === true,
    ...(input.moneyHealthReview ? { moneyHealthReview: input.moneyHealthReview } : {}),
  });
  // A recording the executor cannot carry out as read is never held as "prepared, waiting for you" (the owner,
  // 2026-11-20: approved, then "nothing I can do"): the one detail it lacks is asked instead.
  const unrunnableRecording = proposed.kind === "executed" && input.executable !== undefined && !input.executable(intent) && isRecording(intent.action);
  const proposal: Proposal = unrunnableRecording
    ? { kind: "clarify", question: missingForRecording(intent) }
    : proposed.kind === "executed" && !(input.executable?.(intent) ?? false)
      ? { kind: "prepared", preview: proposed.preview }
      : proposed;

  // Never the same question twice. If this turn would ask again what the
  // last one asked, it says instead what was understood, what is missing,
  // and the shape of an answer that works.
  let settled = proposal;
  if (proposal.kind === "clarify" && input.clarifying && sameQuestion(proposal.question, input.clarifying) && !isFreshRequest(input.utterance, input.clarifying.parameters.awaiting)) {
    settled = { kind: "clarify", question: escalatedQuestion(input.clarifying) };
  }

  return {
    kind: "reply",
    intent,
    proposal: settled,
    text: replyFor(settled, input.actor.memberType === "child" || input.actor.memberType === "helper"),
    record: needsRecording(intent, settled),
    // Kept only when it is carried out now. Anything waiting for a yes — a child's or a helper's words always,
    // an adult's where the household asks first — is remembered when the yes comes (`approvedMemory`), or never.
    memory: settled.kind === "executed" ? extractMemory(intent, { sessionId: input.sessionId }) : null,
    clarification:
      settled.kind === "clarify"
        ? clarificationFrom({
            intent,
            question: settled.question,
            utterance: input.utterance,
            previous: input.clarifying ?? null,
          })
        : null,
    focus,
  };
}

/**
 * Whether this is the question that was just asked.
 *
 * Matched on the subject rather than the wording, because the point is not
 * to repeat the *ask* — re-phrasing the identical request for the identical
 * missing detail is the same failure with different words.
 */
function sameQuestion(question: string, pending: PendingClarification): boolean {
  return question.trim() === pending.question.trim() || pending.action !== "unknown";
}

/** What the assistant says, by what it is prepared to do. Short on purpose. */
export function replyFor(proposal: Proposal, needsAdult = false): string {
  switch (proposal.kind) {
    case "clarify":
      return proposal.question;
    case "refused":
      return proposal.reason;
    case "answer":
      return proposal.summary;
    case "prepared":
      return `I have prepared this, and not done it: ${lower(proposal.preview.summary)}. It is waiting for you.`;
    case "needs_approval":
      // A child's or helper's request goes to an adult for the final OK (`referral.ts`).
      return needsAdult
        ? `Here is what I would do — ${lower(proposal.preview.summary)}. Shall I send it to a grown-up to OK?`
        : `Here is what I would do — ${lower(proposal.preview.summary)}. Shall I go ahead?`;
    case "executed":
      return `Done: ${lower(proposal.preview.summary)}.`;
  }
}

/** The preview a proposal carries, when it carries one. */
export function previewOf(proposal: Proposal): ActionPreview | null {
  return "preview" in proposal ? proposal.preview : null;
}

export function pendingFrom(action: {
  id: string;
  summary: string;
  createdAt: Date;
}): PendingProposal {
  return {
    actionId: action.id,
    summary: action.summary,
    expiresAt: new Date(action.createdAt.getTime() + PROPOSAL_TTL_MINUTES * 60_000),
  };
}

function unknownIntent(input: TurnInput): HouseholdIntent {
  return {
    action: "unknown",
    actorMemberId: input.actor.memberId,
    target: { kind: "unspecified" },
    parameters: {},
    confidence: 0,
    channel: input.channel,
    utterance: input.utterance,
  };
}

function lower(sentence: string): string {
  return sentence.charAt(0).toLowerCase() + sentence.slice(1).replace(/\.$/, "");
}

/** The one thing a recording still needs before it can be written down. */
export function missingForRecording(intent: HouseholdIntent): string {
  const has = (key: string) => typeof intent.parameters[key] === "string" && String(intent.parameters[key]).trim() !== "";
  if ((intent.action === "set_reminder" || intent.action === "record_health_appointment" || intent.action === "record_absence") && !has("when") && !has("repeat")) return "Which day is it for — today, tomorrow, or a date?";
  if (intent.action === "record_health_appointment" && !has("time")) return "What time is the appointment?";
  if (intent.action === "set_reminder" && !has("what")) return "What should I remind you about?";
  if (intent.action === "plan_event") return "Which day should it go on? For example \"Saturday\" or \"2 Oct\".";
  return "I couldn't write that down as I read it. Could you say it once more, with what it is and when?";
}

/** A lone thing asked about: "milk?", "school fees??", "Asmi's bus?". One to three words, a question mark, no verb of a request. */
export function asksAboutAThing(utterance: string): boolean {
  const line = utterance.trim();
  return /^[\p{L}][\p{L}'’ -]{0,40}\?+$/u.test(line) && line.replace(/\?+$/, "").trim().split(/\s+/).length <= 3 && !/^(?:add|buy|get|order|pay|remind|remove|cancel|book|plan|put|set)\b/i.test(line);
}

/** Marks a reminder whose subject is a dated thing (HomeBrain's `datedThingInReminder`), so the thing is recorded with it. */
function withDatedThing(intent: HouseholdIntent): HouseholdIntent {
  if (intent.action !== "set_reminder" || intent.parameters.recordsThing !== undefined) return intent;
  const what = typeof intent.parameters.what === "string" ? intent.parameters.what : "";
  const when = typeof intent.parameters.when === "string" && intent.parameters.when.trim() ? intent.parameters.when : null;
  return datedThingInReminder({ what, when, utterance: intent.utterance ?? "" }) ? { ...intent, parameters: { ...intent.parameters, recordsThing: true } } : intent;
}
