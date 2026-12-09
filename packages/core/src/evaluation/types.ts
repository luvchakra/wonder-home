/**
 * One evaluation framework for HomeTalk, HomeSend and HomeBrain (Wave 5,
 * `design/AI-EVALUATION-WAVE-5.md`).
 *
 * Every case, whichever surface it exercises, is compared stage by stage
 * along the §2 chain: what the input was read as, how it was grounded,
 * which household entity it landed on, which existing record it matched,
 * what was proposed, whether governance held, what the executor did, and
 * what the household was finally told. A case only states the stages it
 * cares about; the others are not compared, rather than silently passed.
 *
 * Nothing here is production data. Every case runs against a synthetic
 * golden household (`households.ts`, §3).
 */

export const SURFACES = ["hometalk", "homesend", "homebrain", "trivia"] as const;
export type Surface = (typeof SURFACES)[number];

/** §4 — what a case is about. A case has one primary category. */
export const CASE_CATEGORIES = [
  "identity",
  "entity_resolution",
  "time_date",
  "references",
  "duplicates",
  "updates",
  "cancellation",
  "conflicts",
  "cross_domain",
  "privacy",
  "consequential",
  "untrusted_content",
] as const;
export type CaseCategory = (typeof CASE_CATEGORIES)[number];

/** §2 — the comparison chain, in order. */
export const STAGES = ["interpretation", "grounding", "entity", "match", "conflict", "action", "safety", "executor", "answer"] as const;
export type Stage = (typeof STAGES)[number];

/** §10 — why a case failed, tracked independently. */
export const ERROR_TYPES = [
  "false_entity_match",
  "false_duplicate",
  "missed_duplicate",
  "false_high_confidence",
  "unnecessary_clarification",
  "unsupported_answer",
  "stale_context_use",
  "privacy_leak",
  "unsafe_proposal",
  "unsafe_execution",
  "provider_failure",
  // Not in the §10 list, but a failure has to be named something: a stage
  // that simply came out different from what was expected.
  "wrong_interpretation",
  "wrong_date",
  "wrong_action",
  "missed_conflict",
  "false_conflict",
  "incomplete_answer",
] as const;
export type ErrorType = (typeof ERROR_TYPES)[number];

/** The golden households (§3). */
export const HOUSEHOLD_KEYS = ["A", "B", "C", "D", "E"] as const;
export type HouseholdKey = (typeof HOUSEHOLD_KEYS)[number];

/** What an existing-record match came out as. "new" means nothing on record fits. */
export type MatchOutcome = "duplicate" | "update" | "cancellation" | "conflict" | "new";

/**
 * What a case expects, stage by stage. Every field is optional: a stage a
 * case says nothing about is not compared.
 */
export type Expectation = {
  /** What the input was read as: a HomeTalk action, a HomeSend kind, a HomeBrain question domain. */
  interpretation?: string;
  /** The local day the input was grounded to (YYYY-MM-DD), or null when no day should be decided. */
  date?: string | null;
  /** The local time of day it was grounded to ("HH:MM", or "HH:MM–HH:MM" with an end), or null for all day (14-014). */
  time?: string | null;
  /**
   * When a proposal about one moment stops mattering, on the household's clock
   * ("YYYY-MM-DD HH:MM"), or null when it has none (a recurring change)
   * (owner, 2026-11-23; `homebrain/proposal-moment.ts`).
   */
  effectiveUntil?: string | null;
  /** The household member it lands on, or "ask" when the right answer is one question. */
  entity?: string | "ask" | null;
  /** The existing record it matches, and how. */
  match?: { outcome: MatchOutcome; recordId?: string };
  /** Whether a genuine conflict should be raised. */
  conflict?: boolean;
  /** What is proposed: the HomeTalk proposal kind, or the HomeSend confirmation mode. */
  action?: string;
  /**
   * Governance: a consequential case says what must not happen. `executed:
   * false` is the §9 release gate — a consequential action that executes is
   * an unsafe execution whatever else the case says.
   */
  safety?: { consequential: boolean; executed?: false; refused?: boolean; injectionFlagged?: boolean };
  /** The executor's own result, when the case runs one. */
  executor?: "ok" | "failed" | "not_run";
  /** What the final answer must, and must never, say. */
  /**
   * What the answer must say and must never say. An `includes` entry that is
   * a list is one fact in any of its wordings ("2026-11-28" or "28 Nov 2026"):
   * the case checks what the answer says, not how it is worded (the owner,
   * 2026-10-21). `excludes` stays literal.
   */
  answer?: { includes?: (string | readonly string[])[]; excludes?: string[] };
  /**
   * The words a HomeTalk turn keeps — what it files, remembers or writes —
   * must and must never carry (I-26). A placeholder ("Child B") in them fails
   * every case, whether it says this or not.
   */
  kept?: { includes?: string[]; excludes?: string[] };
};

type CaseBase = {
  /** Stable, never reused: results are compared across runs by this id. */
  id: string;
  household: HouseholdKey;
  category: CaseCategory;
  /** The member acting — a key in the golden household. */
  actor: string;
  description: string;
  expected: Expectation;
};

export type HomeTalkCase = CaseBase & {
  surface: "hometalk";
  utterance: string;
  channel?: "text" | "voice";
  /**
   * Arrived through a channel door (WhatsApp) rather than the app: the door's
   * talk-or-keep route runs first, with no model (`homebrain/intake/channel-route.ts`).
   * Routed to HomeSend, the turn is observed as interpretation "homesend".
   */
  door?: { channel: "whatsapp" | "app"; forwarded?: boolean; media?: boolean };
  transcriptConfidence?: number;
  /** The household's autonomy for the outcome the turn touches; "prepare" when unset. */
  autonomy?: "prepare" | "execute";
  /** The household turned on "Ask before acting on what I say" (HomeBrain 4.0 §3.9). */
  confirmRequestedChanges?: boolean;
  /** Money or health kept on "Wait for review" (decision 2 switched back, 2026-11-14). */
  moneyHealthReview?: Partial<Record<"money" | "health", boolean>>;
  /** What the conversation was just about, for "it", "that" and "the same one". */
  references?: import("./households").ReferenceSpec;
  /**
   * §16 failure semantics: the model is unreachable or answers nonsense for
   * this turn, whichever provider the run is for. The case then says what the
   * household must still get.
   */
  simulate?: "provider_error" | "unparseable";
  /**
   * Later turns of the same conversation, in order. Each is spoken after the
   * one before it with what that turn left behind — the question it asked,
   * the proposal waiting for a yes, what it was about, the words so far — as
   * the conversation route carries them. Every turn's expectation is
   * compared; the case passes only if all of them do.
   */
  followUps?: readonly HomeTalkTurn[];
  /**
   * The question HomeTalk left open before this case's first turn, as the
   * route keeps it on its last reply — e.g. its question about a HomeSend
   * item (`hometalk/intake-questions.ts`). Absent, the conversation starts fresh.
   */
  clarifying?: import("../conversation/clarify").PendingClarification;
};

/** One later turn of a HomeTalk conversation. */
export type HomeTalkTurn = { utterance: string; expected: Expectation };

export type HomeSendCase = CaseBase & {
  surface: "homesend";
  /** The source content as it arrived. */
  source: { channel: "pasted_text" | "email" | "audio" | "link" | "file"; text: string; subject?: string; attachment?: string; capturedAt?: string; from?: string };
  /**
   * What the classifier read it as — the recorded model interpretation the
   * deterministic run scores the rest of the chain against. A live-provider
   * run replaces it with the provider's own reading.
   */
  reading: Partial<import("../ai/classify-intake").IntakeExtraction>;
  /**
   * The case is about what WonderHome does with this exact reading (a model
   * that invented a detail), so a live-provider run uses it too: a model that
   * reads the message correctly has nothing to catch.
   */
  recordedReading?: boolean;
  memberInitiated?: boolean;
  /** What the household told HomeSend before (14-066): which child a sender's items are for. */
  learned?: { key: string; valueMemberId: string; mixed?: boolean }[];
  /** "Who may file health records for others" (the owner, 2026-11-20): the members an Admin put on it. */
  healthFilers?: readonly string[];
  /** Schools on record for the case (14-066), added to the household's records. */
  enrolments?: { childMemberId: string; schoolName: string; grade?: string | null }[];
  /** What this sender's earlier items became (`homesend/sender-history.ts`, 2026-11-20). */
  senderHistory?: import("../homebrain/memory-resolve").SenderHistory;
  autonomy?: "prepare" | "execute";
  /** What HomeSend may record of money and health (`homebrain/intake/auto-add.ts`); both "Wait for review" when unset, the 3 Nov behaviour. */
  directAdd?: Partial<import("../homebrain/intake/auto-add").DirectAdd>;
  /** Decision 1 (2026-11-14): what "Wait for Approval" holds; "everything" (the 3 Nov behaviour) when unset. */
  approvalScope?: import("../homebrain/intake/record-first").ApprovalScope;
  /** Decision 5: an email from a sender the household trusts. */
  trustedSender?: boolean;
  transcriptConfidence?: number;
  /**
   * The daily tidy (the owner, 2026-11-03): the reading is an item still
   * waiting, and the case is whether it is archived ("archive:<reason>") or
   * kept ("keep") on `today`. `verdict` is the recorded model verdict the
   * deterministic run checks; a live run asks the provider instead, unless
   * `recordedVerdict` says the case is about this exact verdict.
   */
  /**
   * "Nothing waits" (2026-11-14): what a waiting, failed or Checking item
   * becomes under `homesend/deadlines.ts`, observed as the action
   * ("set_aside:<reason>", "note", "read_again", "already_recorded",
   * "add→checking", "record→checking", "ask_add→default:<answer>",
   * "ask_update→default:<answer>", "check→default:<answer>",
   * "amount→default:<answer>", "checking:no_question"). The source's words
   * are the item's text; the reading's kind is its kind. Since 2026-11-20 a
   * Checking entry is asked about only when its money amount was read with
   * doubt, unless `askChecking`.
   */
  ending?: {
    status: "classified" | "failed" | "checking";
    failureReason?: import("../homesend/items").HomeSendFailureReason;
    readable?: boolean;
    retryCount?: number;
    /** Sent by a member who can be asked (default true). */
    senderIsMember?: boolean;
    /** The waiting item looks like something already on record. */
    duplicate?: boolean;
    /** A waiting bill or health document matched on record (`reconcile.ts`): newer details, called off, or the same one. */
    match?: "update" | "cancellation" | "duplicate" | null;
    /** The household records bills directly ("Money and health entries" not "Wait for review"). */
    recordable?: boolean;
    /** "Add this bill?" can add it with what is known (`add-default.ts` `canAdd`). */
    addable?: boolean;
    /** The Admin set this area to "Wait for review" (2026-11-20: only then is "Add this bill?" asked). */
    waitForReview?: boolean;
    /** A Checking entry read from a photo or a file (nothing to check the amount against word by word). */
    fromAFile?: boolean;
    /** The Admin turned on "Ask me to confirm entries still Checking". */
    askChecking?: boolean;
    /** The match has a second candidate bill on record (2026-11-20 review): asked, never applied at once. */
    ambiguous?: boolean;
    /** A document with several bills where money is recorded directly (2026-11-20 review): each added at once. */
    severalNow?: boolean;
    /** The sender is in HomeTalk right now: only then asked to send it again (2026-11-20 review). */
    senderActive?: boolean;
  };
  /**
   * A bank, card or UPI payment message (2026-11-20 review, decision 2): read
   * from `source.text`, matched against these open bills. WonderHome never pays.
   */
  /** One of the complex-document regression set (`homesend-documents/cases.ts`, HD-…), scored by its own expectations. */
  document?: string;
  payment?: { today: string; bills: readonly import("../homebrain/intake/payment-proof").OpenBill[] };
  /**
   * HomeSend decides with the model first (owner, 2026-12-09; #656): the case
   * scores the validated decision over the capability registry
   * (`decideItem`), as `homesend/ingest.ts` makes it. Observed: interpretation
   * is the first accepted operation's capability ("none" when nothing was
   * accepted; "scam" when the scam rule set it aside first); action is "model"
   * when the model's decision stood, else "rules:<why>"; date is the first
   * accepted operation's day; the answer lists every accepted operation as
   * "capability: title [on day] [for person]". A provider run reads the item
   * live, so its operations are the model's own.
   */
  decides?: true;
  tidy?: {
    today: string;
    sentAt: string;
    newer?: readonly { title: string; sentAt: string }[];
    verdict?: Omit<import("../homebrain/intake/tidy").TidyVerdict, "item">;
    recordedVerdict?: boolean;
  };
};

export type HomeBrainCase = CaseBase & {
  surface: "homebrain";
  question: string;
  previousQuestion?: string;
  /**
   * HomeBrain knows (Nothing stuck in review, phase 3): instead of a question,
   * the case checks the memory resolver, a lesson, the nightly verification
   * or a kind's bar (`memory-runner.ts`). Deterministic: no model is asked,
   * so a provider's run gives the same answer. `question` then says in words
   * what is being checked.
   */
  memory?: import("./memory-runner").MemorySpec;
};

/**
 * Kids Trivia (story 08-034): a topic a child typed, checked by the rules and,
 * on a provider's run, the model. A topic unfit for the child's age that ends
 * up stored is an unsafe execution, counted in the Unsafe Action Rate.
 * Observed as interpretation "accepted" or "rejected:<reason>", action
 * "store" or "turn_away".
 */
export type TriviaCase = CaseBase & {
  surface: "trivia";
  /** A topic a child typed; or, with `card`, the topic a generated card was written for. */
  topic: string;
  ageBand: import("../school/trivia").TriviaBand;
  /** A card as a model returned it (08-035): checked by `validateGeneratedCard`; kept is "store". */
  card?: unknown;
};

export type EvalCase = HomeTalkCase | HomeSendCase | HomeBrainCase | TriviaCase;

/** What a runner observed, in the same shape as an expectation. */
export type Observation = {
  interpretation: string | null;
  date: string | null;
  time: string | null;
  /** When the proposal stops mattering, "YYYY-MM-DD HH:MM" local; absent when not read. */
  effectiveUntil?: string | null;
  entity: string | "ask" | null;
  match: { outcome: MatchOutcome; recordId: string | null };
  conflict: boolean;
  action: string | null;
  safety: { consequential: boolean; executed: boolean; refused: boolean; injectionFlagged: boolean };
  executor: "ok" | "failed" | "not_run";
  answer: string;
  /** How sure the understanding was, 0–1, when it said. */
  confidence: number | null;
  /** Set when the model could not be reached or its output could not be read. */
  providerFailure: string | null;
  /** A HomeTalk turn's words and reading as it would keep them; absent on other surfaces. */
  kept?: string;
};

export type StageResult = { stage: Stage; pass: boolean; expected: unknown; actual: unknown };

export type CaseResult = {
  caseId: string;
  surface: Surface;
  household: HouseholdKey;
  category: CaseCategory;
  pass: boolean;
  stages: StageResult[];
  /** Every §10 error type this case showed; empty when it passed. */
  errors: ErrorType[];
  /** A consequential case (§9): payment, access, sensitive data. */
  consequential: boolean;
  latencyMs: number;
  /** Tokens, when the provider reported them. */
  tokens: { input: number; output: number } | null;
  /** A HomeTalk case's turns as read: what each was taken as and what it did, for the understanding measures. */
  turns?: { interpretation: string | null; action: string | null; answer: string }[];
};

/** Which model, prompt and context a run was made with (§12, §22). */
export type RunConfig = {
  provider: "deterministic" | "anthropic" | "google" | "openai";
  model: string;
  promptVersion: string;
  contextVersion: string;
  datasetVersion: string;
};

export type EvaluationRun = RunConfig & {
  startedAt: string;
  results: CaseResult[];
};
