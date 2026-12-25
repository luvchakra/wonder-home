/**
 * Typed household intents (stories 04-001, 04-002, 04-003).
 *
 * The story's requirement is that "the same household request is represented by
 * a typed intent with actor, target, parameters and requested action regardless
 * of whether it arrived as text or speech". So speech and text converge here,
 * before anything is decided: there is one engine, and the channel is metadata
 * on the way in rather than a second code path.
 *
 * An intent is a *request*, never an authorization. What happens to it is
 * decided afterwards by permission, autonomy policy and entitlement — none of
 * which the model gets a vote on.
 */

export const INTENT_ACTIONS = [
  "record_absence",
  "add_to_list",
  "ask_status",
  /** "Check on things" — runs the household's specialists for real (14-007). */
  "check_agents",
  "plan_event",
  /** "Plan pasta for tonight" — a real meal on the household's plan, with its recipe's ingredients (Wave 4 §11). */
  "plan_meal",
  /** "Remind me to buy them tomorrow" — a real in-app reminder to the speaker, due at that time (Wave 4 §10). */
  "set_reminder",
  /** "Stop reminding me to take pills", "cancel my reminder to call the bank" — ends the speaker's own reminder, every day of it (HOME-38). */
  "stop_reminder",
  /** "Remove the bananas", "remove 500 g of rice" — takes it, or that much of it, off the shopping list; never touches what is at home. */
  "remove_from_list",
  /** "Actually we have 10 eggs in the fridge" — sets what is at home (Groceries Phase 2); never the list. */
  "set_stock",
  /** "Used 2 eggs" — takes that much off what is at home; never below nothing. */
  "use_stock",
  /** "Bought 2 kg potatoes and 1 litre milk" — a purchase: what is at home goes up, the list comes down, once. */
  "mark_bought",
  /** "Mark Asmi's worksheet complete" — an open school item marked done through the School service. */
  "complete_school_item",
  /** "The washing machine is making that noise again" — a service request logged against the appliance. */
  "raise_service_request",
  "adjust_schedule",
  /**
   * "Asmi's karate grading is on Sunday 1 November at 9.30 am" — being told
   * about a new dated thing (a test, a class's grading or show, an event, an
   * invitation, a bill's due day). The sentence goes to HomeSend, read and
   * checked like anything sent there, and waits there for a person (the
   * owner, 2026-10-25: typed into HomeTalk, it had been read as a move).
   */
  "file_with_homesend",
  /**
   * The answer to HomeTalk's question about a HomeSend item ("When is it
   * due?" — "Friday"): put onto the item, which still waits in HomeSend
   * (`hometalk/intake-questions.ts`, the owner 2026-10-26). Only ever the
   * answer to an open question; never read from a fresh sentence.
   */
  "complete_homesend_item",
  /**
   * The answer to HomeTalk's question about an entry HomeSend added as
   * "Checking" (`hometalk/checking-questions.ts`, the owner 2026-11-03,
   * story 14-061). Only ever the answer to an open question.
   */
  "check_homesend_entry",
  /**
   * A plain correction of the speaker's most recent matching entry ("No,
   * it's on the 12th", "That's for Kabir, not Meera", "The amount is 1,240";
   * the owner 2026-11-14, `plain-corrections.ts`). Fixed in place through the
   * domain's own update, with Undo; it confirms the entry. Only ever built by
   * the server from the reader, never by a model.
   */
  "correct_entry",
  /**
   * "Yes" to HomeTalk's offer to fill in what is waiting in HomeSend ("2 things
   * in HomeSend need a detail: shall we fill them in?", story 14-050): asks the
   * first item's first question, then the next item's after it. Only fills in
   * the member's own waiting items; nothing reaches a domain table.
   */
  "fill_homesend_details",
  "set_preference",
  "make_payment",
  /** "Add the electricity bill, 2,400 due on the 5th every month" — a new bill on Bills (11-010); never a payment. */
  "add_bill",
  /** "I paid the electricity bill, 2,340 yesterday" — that month marked paid, the bill moved on; nothing is paid by WonderHome. */
  "record_bill_payment",
  /** "Next month's rent is 26,000" — what one of a bill's months comes to. */
  "set_bill_amount",
  "order_items",
  "assign_responsibility",
  /** "I have a dentist appointment next Tuesday at 4" — books a real appointment via the governed health service. */
  "record_health_appointment",
  /** "I've had a headache since yesterday" — records a real health issue, never a diagnosis. */
  "log_health_issue",
  /** "My headache is gone" — resolves an open health issue for the speaker. */
  "resolve_health_issue",
  /** "My BP was 128 over 82 this morning" — records a real vital reading via the governed health service. */
  "log_vital",
  /** "I want to walk three times a week" — sets a real, consistency-oriented fitness goal via the governed health service; never scored, never a leaderboard entry. */
  "set_fitness_goal",
  /** "Suggest somewhere for dinner tonight", "where can we hang out near Anya's school after school" — HomePlaces finds real places; read-only. */
  "find_places",
  /** "Take me to the grocery list", "open the calendar" — opens a screen while the conversation carries on; reads and changes nothing. */
  "open_screen",
  /** A hello, a thank-you, or "what can you do?" — answered warmly, never as a failure to understand. */
  "greet",
  "unknown",
] as const;
export type IntentAction = (typeof INTENT_ACTIONS)[number];

/**
 * What kind of turn a message is, read by the model first (owner, 2026-12-09:
 * "i want the hometalk to use AI primarily"): one request, several requests
 * in one message, a correction of what was just said or done, or "undo".
 * The rules read the same four only when no model read the turn
 * (`conversation/turn-lead.ts`).
 */
export const TURN_SHAPES = ["request", "several", "correction", "undo"] as const;
export type TurnShapeKind = (typeof TURN_SHAPES)[number];

/**
 * How an intent came to be understood. Never a gate input — every gate
 * downstream runs the same whatever produced the intent (the model's turn
 * shape only chooses which path a turn takes) — but the honest
 * reply depends on it: "I did not follow that" and "I could not reach my
 * model" are different sentences, and only one of them is true at a time.
 */
export type UnderstandingTrace = {
  source: "fixture" | "rules" | "model";
  provider?: "anthropic" | "google" | "openai";
  /** Set when a model was asked and did not answer usably. */
  failure?: "provider_error" | "unparseable";
  /** The words the model said pointed at something (§5) — phrases only, never an id it resolved. */
  references?: string[];
  /** The kind of turn the model read (`TURN_SHAPES`); checked in `turn-lead.ts` before anything acts on it. */
  shape?: TurnShapeKind;
  /** For "several": each request's words as the model copied them; kept only if every word was said. */
  parts?: string[];
};

export type IntentTarget = {
  /** What the request is about: an outcome key, a member, a list. */
  kind: "outcome" | "member" | "list" | "event" | "bill" | "unspecified";
  reference?: string;
};

export type HouseholdIntent = {
  action: IntentAction;
  actorMemberId: string;
  target: IntentTarget;
  parameters: Record<string, unknown>;
  /** 0–1. Low confidence on a consequential action means asking, not guessing. */
  confidence: number;
  /** The channel it arrived on. Metadata, never a behavioural fork. */
  channel: "text" | "voice";
  /** What the person actually said, kept for the action preview. */
  utterance: string;
  /** Where the understanding came from. Informational only. */
  understanding?: UnderstandingTrace;
};

/** Actions where guessing wrong costs the household something real. */
const CONSEQUENTIAL: ReadonlySet<IntentAction> = new Set([
  "make_payment",
  "order_items",
  "assign_responsibility",
  "adjust_schedule",
]);

export function isConsequential(action: IntentAction): boolean {
  return CONSEQUENTIAL.has(action);
}

/**
 * Below this, a consequential intent is not acted on. Ambiguity resolves to a
 * clarifying question rather than a confident mistake — the product would
 * rather ask than quietly pay the wrong bill.
 */
export const CLARIFY_BELOW_CONFIDENCE = 0.75;

export type IntentDisposition = { kind: "clarify"; question: string } | { kind: "proceed" };

/** What the assistant can be asked, in the household's words — offered whenever it did not follow. */
export const WHAT_I_CAN_DO =
  "You can ask what needs attention, add something to the groceries, tell me who is away, ask about a bill, or say what the family prefers.";

export function disposeIntent(intent: HouseholdIntent): IntentDisposition {
  if (intent.action === "unknown") {
    // The rules understood the topic but not the one detail that makes it
    // actionable ("change dinner on Saturday" — to what?). A specific question
    // beats "I did not follow that", which is not true.
    if (typeof intent.parameters.clarify === "string" && intent.parameters.clarify.trim()) {
      return { kind: "clarify", question: intent.parameters.clarify };
    }
    if (intent.understanding?.failure) {
      return {
        kind: "clarify",
        question: "I could not reach my model just now, so I did not understand that. Try again in a moment, or say it another way.",
      };
    }
    return {
      kind: "clarify",
      question: `I did not follow that. ${WHAT_I_CAN_DO} What would you like?`,
    };
  }

  if (isConsequential(intent.action) && intent.confidence < CLARIFY_BELOW_CONFIDENCE) {
    return { kind: "clarify", question: clarifyingQuestionFor(intent) };
  }

  // HomeSend reads the whole sentence itself, so being told about something new names no target here.
  if (intent.target.kind === "unspecified" && intent.action !== "ask_status" && intent.action !== "check_agents" && intent.action !== "find_places" && intent.action !== "open_screen" && intent.action !== "file_with_homesend" && intent.action !== "complete_homesend_item" && intent.action !== "check_homesend_entry" && intent.action !== "fill_homesend_details" && intent.action !== "correct_entry") {
    // Never a bare "which one?" with nothing to pick (the owner, 2026-11-20: "this is bad question"): what is missing, named.
    return { kind: "clarify", question: missingTargetQuestion(intent) };
  }

  return { kind: "proceed" };
}

function clarifyingQuestionFor(intent: HouseholdIntent): string {
  switch (intent.action) {
    case "make_payment":
      return "Which bill would you like me to pay, and for how much?";
    case "order_items":
      return "What would you like me to order?";
    case "assign_responsibility":
      return "Who should take that on?";
    case "adjust_schedule":
      return "What should move, and to when?";
    default:
      return "Could you say a little more about what you would like?";
  }
}

/**
 * Short replies (story 04-003).
 *
 * "Yes", "no" and "do it" only mean something in the context of what was just
 * proposed. Resolving them here — rather than sending them to a model as if
 * they were fresh requests — is what stops a stray "yes" approving something
 * the person has forgotten about.
 */
export type PendingProposal = {
  actionId: string;
  summary: string;
  /** Proposals do not wait indefinitely; a stale yes is not consent. */
  expiresAt: Date;
};

export type ShortReply = "affirm" | "decline" | "unclear";

/**
 * A bare yes or no in the other languages WonderHome speaks (story 22-005),
 * in their own script and as commonly typed in Latin letters. Whole replies
 * only, exactly as the English ones: a yes that approves something is never
 * found inside a longer sentence.
 */
const AFFIRM_ELSEWHERE: ReadonlySet<string> = new Set([
  // Hindi
  "हाँ", "हां", "हाँ जी", "हां जी", "जी हाँ", "जी हां", "जी", "ठीक है", "कर दो", "haan", "haan ji", "han", "ha ji", "haa", "theek hai", "thik hai", "kar do",
  // Marathi
  "हो", "होय", "हो करा", "चालेल", "ho", "hoy", "chalel",
  // Spanish
  "sí", "si", "vale", "claro", "hazlo",
  // French
  "oui", "d'accord", "vas-y", "allez-y",
  // German
  "ja", "jawohl", "mach das", "in ordnung",
  // Arabic
  "نعم", "أجل", "حسنا", "حسناً", "موافق",
  // Chinese (Mandarin)
  "是", "是的", "好", "好的", "可以", "行", "对", "嗯", "确认", "没问题", "就这样",
]);

const DECLINE_ELSEWHERE: ReadonlySet<string> = new Set([
  // Hindi
  "नहीं", "नही", "मत करो", "रहने दो", "nahi", "nahin", "mat karo", "rehne do",
  // Marathi
  "नाही", "नको", "nako",
  // Spanish
  "no gracias", "déjalo", "cancela",
  // French
  "non", "annule", "laisse tomber",
  // German
  "nein", "abbrechen", "lass es",
  // Arabic
  "لا", "كلا", "ألغ", "إلغاء",
  // Chinese (Mandarin)
  "不", "不要", "不用", "不是", "不行", "取消", "算了", "别", "先不要",
]);

export function classifyShortReply(utterance: string): ShortReply {
  const normalized = utterance.trim().toLowerCase().replace(/[.!।؟?。！？]+$/u, "").trim();

  if (/^(yes|yep|yeah|sure|ok|okay|do it|go ahead|please do|confirm)$/.test(normalized) || AFFIRM_ELSEWHERE.has(normalized)) {
    return "affirm";
  }
  if (/^(no|nope|don'?t|cancel|stop|not now|leave it)$/.test(normalized) || DECLINE_ELSEWHERE.has(normalized)) return "decline";
  return "unclear";
}

export type ShortReplyResolution =
  | { kind: "approve"; actionId: string }
  | { kind: "reject"; actionId: string }
  | { kind: "no_pending_proposal" }
  | { kind: "expired"; summary: string }
  | { kind: "not_a_short_reply" };

export function resolveShortReply(
  utterance: string,
  pending: PendingProposal | null,
  now: Date = new Date(),
): ShortReplyResolution {
  const reply = classifyShortReply(utterance);
  if (reply === "unclear") return { kind: "not_a_short_reply" };

  if (!pending) return { kind: "no_pending_proposal" };
  if (pending.expiresAt <= now) return { kind: "expired", summary: pending.summary };

  return reply === "affirm"
    ? { kind: "approve", actionId: pending.actionId }
    : { kind: "reject", actionId: pending.actionId };
}

/** The question for a request whose subject could not be told, naming what kind of thing it needs. */
export function missingTargetQuestion(intent: HouseholdIntent): string {
  switch (intent.action) {
    case "record_absence":
      return "Who will be away? Say their name.";
    case "assign_responsibility":
      return "Who should be responsible? Say their name.";
    case "make_payment":
    case "record_bill_payment":
    case "set_bill_amount":
    case "add_bill":
      return "Which bill is it? Say its name, like \"electricity\".";
    case "complete_school_item":
      return "Which piece of school work is it? Say the child's name and what it is.";
    case "adjust_schedule":
      return "What should move? Say what it is and its new day.";
    case "order_items":
      return "What should I order?";
    default:
      return "I couldn't tell what this is about. Could you say it once more, naming the thing itself?";
  }
}
