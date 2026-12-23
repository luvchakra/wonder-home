import { z } from "zod";
import type { IntakeExtraction } from "../../ai/classify-intake";
import { CAPABILITIES, capability, type CapabilityId, type SafetyClass } from "./capabilities";
import type { PaymentProof } from "./payment-proof";
import { dateTimeFormat } from "../../lib/intl";

/**
 * HomeSend's one decision (owner, 2026-11-22: "it should be able to decide
 * what to do with incoming info by applying ai algorithms and take
 * decisions"). The model says what an item is (free words, plus the nearest
 * known kind, so kinds nobody anticipated are allowed) and which operations
 * over the capability registry it calls for, each with its evidence and
 * confidence. The code then validates every operation against its schema,
 * grounds it against what was sent and the household's records, and applies
 * the guardrails the owner's request did not change (`validateDecision`).
 * Only accepted operations are ever executed, through the governed writes.
 *
 * Design: `docs/design/2026-11-22-homesend-ai-decides.md`.
 */

const EvidenceSchema = z.object({
  field: z.string().trim().min(1).max(40),
  /** The exact words in what was sent. */
  quote: z.string().trim().max(240).nullable(),
  /** Or a household record the value came from (one handed to the model as context). */
  recordId: z.string().trim().max(80).nullable(),
});

export const DecisionOperationSchema = z.object({
  op: z.enum(["create", "update", "attach"]),
  capability: z.string().trim().min(1).max(40),
  /** For update/attach: the record it is about, by an id handed to the model. Never invented. */
  ref: z.string().trim().max(80).nullable(),
  fields: z.record(z.string(), z.unknown()),
  /** Who it is for, exactly as written ("Asmi", "Class 5B") — resolved by WonderHome, never an id. */
  forPerson: z.string().trim().max(80).nullable(),
  evidence: z.array(EvidenceSchema).max(20),
  confidence: z.number().min(0).max(1),
});
export type DecisionOperation = z.infer<typeof DecisionOperationSchema> & {
  /**
   * Set by `validateDecision` on anything decided from a health document other than the health
   * record itself (a review reminder): it names nobody and is kept private to whoever sent the
   * document (owner, 2026-12-10). Never set by a model.
   */
  privateToSender?: true;
};

export const HomeSendDecisionSchema = z.object({
  /** What it is, in plain words ("a society maintenance notice"). */
  whatIs: z.string().trim().min(1).max(160),
  /** The closest capability, or "note" when nothing fits. */
  nearestKind: z.string().trim().min(1).max(40),
  /** A short name for a kind the registry has no capability for ("society notice"); null otherwise. */
  newKind: z.string().trim().max(60).nullable(),
  operations: z.array(DecisionOperationSchema).max(20),
  /** At most one question, only when a wrong guess would matter. */
  question: z.object({ text: z.string().trim().min(1).max(200), options: z.array(z.string().trim().min(1).max(80)).max(4) }).nullable(),
});
export type HomeSendDecision = Omit<z.infer<typeof HomeSendDecisionSchema>, "operations"> & {
  operations: DecisionOperation[];
  /** Where the decision came from: the model's own decision, today's reading expressed as one, or a learned rule. */
  source: "model" | "reading" | "learned_rule";
};

export type OperationVerdict =
  | { status: "accepted"; safety: SafetyClass; dropped: string[] }
  | { status: "needs_consent"; safety: "action" }
  | { status: "unresolved"; reason: "no_reference" }
  | { status: "rejected"; reason: "unknown_capability" | "unsupported_op" | "invalid_fields" | "missing_required" | "not_in_what_was_sent" | "unknown_reference" };

export type ValidatedDecision = HomeSendDecision & {
  verdicts: OperationVerdict[];
  /** Operations that may be executed (accepted), in order. */
  accepted: number[];
  /** Set when the rules decided because the model's decision was missing or rejected whole (`decideItem`). */
  fallback?: DecisionFallback | null;
};

export type DecisionContext = {
  /** What was sent, as text, when it was text (a photo's words are not known to WonderHome). */
  sourceText: string | null;
  /** Ids of the household records handed to the model as context. */
  knownRecordIds: ReadonlySet<string>;
  /** The content tried to instruct WonderHome (`injection.ts`). */
  injectionFlagged: boolean;
  /** The sender is on "Who may file health records for others" (`health-filers.ts`). */
  healthFiler: boolean;
};

const fold = (value: string) => value.toLowerCase().normalize("NFKC").replace(/[\s ]+/g, " ").replace(/[“”"'’‘]/g, "").trim();

/** Whether a quote is in what was sent; true when there is no text to check against (a photo). */
function quoted(quote: string, sourceText: string | null): boolean {
  if (sourceText === null) return true;
  const needle = fold(quote);
  return needle.length === 0 || fold(sourceText).includes(needle);
}

/** A model's confidence is never above what an injected item may earn. */
const INJECTED_CEILING = 0.6;

/**
 * Every guardrail the owner's request left in place, after the model decides:
 * schema per capability, grounding against what was sent and the household's
 * records, actions held for a yes, money and health under their own rules,
 * and who a health record is for never taken from a model.
 */
export function validateDecision(decision: HomeSendDecision, context: DecisionContext): ValidatedDecision {
  const verdicts: OperationVerdict[] = [];
  const operations: DecisionOperation[] = [];
  for (const raw of decision.operations) {
    const op: DecisionOperation = { ...raw, fields: { ...raw.fields }, confidence: context.injectionFlagged ? Math.min(raw.confidence, INJECTED_CEILING) : raw.confidence };
    const cap = capability(op.capability);
    operations.push(op);
    if (!cap) {
      verdicts.push({ status: "rejected", reason: "unknown_capability" });
      continue;
    }
    if (!cap.ops.includes(op.op)) {
      verdicts.push({ status: "rejected", reason: "unsupported_op" });
      continue;
    }
    // Only the capability's own fields; anything else is dropped, never passed on.
    const shape = cap.fields.shape;
    const dropped = Object.keys(op.fields).filter((key) => !(key in shape));
    for (const key of dropped) delete op.fields[key];
    for (const [key, value] of Object.entries(op.fields)) if (value === null || value === undefined || value === "") delete op.fields[key];
    const parsed = cap.fields.partial().safeParse(op.fields);
    if (!parsed.success) {
      verdicts.push({ status: "rejected", reason: "invalid_fields" });
      continue;
    }
    if (op.op === "create" && cap.required.some((key) => op.fields[key] === undefined)) {
      verdicts.push({ status: "rejected", reason: "missing_required" });
      continue;
    }
    // A reading naming something not in what was sent adds nothing.
    const quotes = op.evidence.filter((evidence) => evidence.quote);
    const records = op.evidence.filter((evidence) => evidence.recordId);
    const groundedQuotes = quotes.every((evidence) => quoted(evidence.quote ?? "", context.sourceText));
    const groundedRecords = records.every((evidence) => context.knownRecordIds.has(evidence.recordId ?? ""));
    // The item kept as itself (a new kind's note, 14-082) records only what was sent: it needs no quote (14-085 found it rejected).
    const itself = op.capability === "note" && op.op === "create";
    const unevidenced = decision.source !== "reading" && !itself && quotes.length === 0 && records.length === 0 && context.sourceText !== null;
    if (!groundedQuotes || !groundedRecords || unevidenced) {
      verdicts.push({ status: "rejected", reason: "not_in_what_was_sent" });
      continue;
    }
    if (op.op !== "create") {
      if (!op.ref) {
        verdicts.push({ status: "unresolved", reason: "no_reference" });
        continue;
      }
      if (!context.knownRecordIds.has(op.ref)) {
        verdicts.push({ status: "rejected", reason: "unknown_reference" });
        continue;
      }
    }
    if (cap.safety === "action") {
      verdicts.push({ status: "needs_consent", safety: "action" });
      continue;
    }
    // Who a health document is for is never filled by a model (only a health filer's named member, resolved by WonderHome).
    if (cap.safety === "health" && op.forPerson && !context.healthFiler) {
      op.forPerson = null;
      dropped.push("forPerson");
    }
    verdicts.push({ status: "accepted", safety: cap.safety, dropped });
  }
  keepHealthPrivate(decision, operations, verdicts);
  const question = decision.question && decision.question.options.length <= 4 ? decision.question : null;
  return {
    ...decision,
    operations,
    question,
    verdicts,
    accepted: verdicts.flatMap((verdict, index) => (verdict.status === "accepted" ? [index] : [])),
  };
}

const CONFIDENCE = { high: 0.95, medium: 0.75, low: 0.5 } as const;

const DOMAIN_CAPABILITY: Record<string, CapabilityId> = { bill: "bill", school_item: "school_item", grocery_item: "to_buy" };

function compact(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null && value !== undefined && value !== ""));
}

/**
 * Today's reading expressed as a decision (no visible change, 14-081): the
 * kind and its per-kind special cases become operations over the registry,
 * so every item carries one decision whichever path read it.
 */
export function decisionFromReading(reading: IntakeExtraction, payment?: PaymentProof | null): HomeSendDecision {
  const confidence = CONFIDENCE[reading.confidence];
  const title = reading.title ?? reading.summary ?? "Something sent in";
  const quoteOf = (value: string | null | undefined) => (value ? [{ field: "title", quote: value, recordId: null }] : []);
  const operations: DecisionOperation[] = [];
  const op = (capabilityId: CapabilityId, fields: Record<string, unknown>, extra: Partial<DecisionOperation> = {}): DecisionOperation => ({
    op: "create", capability: capabilityId, ref: null, fields: compact(fields), forPerson: null, evidence: [], confidence, ...extra,
  });
  const headline = { title, notes: reading.notes ?? undefined };

  if (payment) {
    operations.push(op("payment", { title: payment.payee ? `Paid ${payment.payee}` : title, payee: payment.payee, amount: payment.amount, currency: payment.currency, paidOn: payment.paidOn }, { op: "attach" }));
  } else if ((reading.records ?? []).length >= 2) {
    // A document of several records (DDU 2.0): each is its own operation, below.
  } else if (reading.schedule && reading.schedule.rows.length > 0) {
    // A timetable: one exam per dated row, expanded by `timetable.ts` against the class on record.
    operations.push(op("exam", { ...headline, title: reading.schedule.title ?? title }));
  } else if (reading.syllabus) {
    // A syllabus or portion list is ABOUT an exam (`exam-match.ts` finds which).
    operations.push(op("exam_portion", { ...headline }, { op: "attach" }));
  } else {
    switch (reading.kind) {
      case "bill":
        operations.push(op("bill", { ...headline, payee: reading.payee, amount: reading.amount, currency: reading.currency, dueDate: reading.dueDate, billKind: reading.billKind }));
        break;
      case "receipt":
        operations.push(op("receipt", { ...headline, merchant: reading.merchant, amount: reading.amount, currency: reading.currency, documentDate: reading.documentDate }));
        break;
      case "school_item":
        operations.push(op(reading.schoolKind === "exam" ? "exam" : "school_item", { ...headline, schoolKind: reading.schoolKind, subject: reading.subject, dueDate: reading.dueDate, location: reading.location }));
        break;
      case "activity_item":
        operations.push(op("activity_item", { ...headline, subject: reading.subject, activityKind: reading.activityKind, dueDate: reading.dueDate, location: reading.location }));
        break;
      case "event":
        operations.push(op("event", { ...headline, dueDate: reading.dueDate, dateText: reading.dateText, location: reading.location }));
        break;
      case "grocery_item":
        operations.push(op("to_buy", { title, quantity: reading.quantity, unit: reading.unit, category: reading.category }));
        break;
      case "health_document":
        operations.push(op("health_record", { ...headline, healthRecordType: reading.healthRecordType, documentDate: reading.documentDate }, { forPerson: reading.subjectMemberName }));
        break;
      default:
        operations.push(op("note", { ...headline, facts: reading.facts.map((fact) => fact.statement) }));
    }
  }
  // The document's further records (DDU 2.0), each its own operation with where it was read.
  const records = !payment && !(reading.schedule && reading.schedule.rows.length > 0) && !reading.syllabus && (reading.records ?? []).length >= 2 ? reading.records ?? [] : [];
  for (const record of records) {
    const capabilityId = record.domain === "school_item" && record.schoolKind === "exam" ? "exam" : DOMAIN_CAPABILITY[record.domain];
    if (!capabilityId) continue;
    operations.push(op(capabilityId, {
      title: record.title, notes: record.notes, subject: record.subject, dueDate: record.dueDate, payee: record.payee, amount: record.amount,
      currency: record.currency, quantity: record.quantity, unit: record.unit, location: record.location,
      schoolKind: capabilityId === "school_item" ? record.schoolKind : undefined, billKind: record.billKind,
    }, { forPerson: record.person, evidence: quoteOf(record.evidence.quote) }));
  }
  for (const need of reading.needs ?? []) operations.push(op("to_buy", { title: need.title, notes: need.reason }));

  const nearestKind = operations[0]?.capability ?? "note";
  return {
    whatIs: reading.summary ?? title,
    nearestKind,
    newKind: null,
    operations,
    question: null,
    source: "reading",
  };
}

/** The capabilities a decision's accepted operations write to, for "Why?" and metrics. */
export function decidedCapabilities(decision: ValidatedDecision): CapabilityId[] {
  return [...new Set(decision.accepted.map((index) => decision.operations[index]?.capability as CapabilityId))].filter((id) => id in CAPABILITIES);
}

/**
 * The model's own decision (owner, 2026-12-09: "i want the homesend to use AI primarily"). The model
 * reads an item and says what to record from it, over the capability registry, for every kind:
 *
 *   - a known kind (a bill, a school notice, a party invitation): its operations, in the model's
 *     order. Each one the reading also gave as a structured record (`decisionFromReading`, the same
 *     model's fields) takes that record's fields — payee, amount, due day, subject — so nothing the
 *     reading read is lost; the model's quote stays its evidence;
 *   - a kind nobody anticipated (14-082): the notice kept as a household note, and each dated thing
 *     it names as an event or reminder.
 *
 * A payment operation stands only when the words proved it (`payment`, from `readPaymentProof`);
 * its amount and payee are those words', never the model's.
 *
 * A day is always WonderHome's, from the words the model copied (`groundDay`), never the model's
 * arithmetic. Null when the model decided nothing (no operations, an older reading, no model at
 * all): the rules' decision speaks for it then (`decisionFromReading`). `validateDecision` runs on
 * whatever comes back, and when nothing the model decided survives it the caller falls back too.
 */
export function decisionFromModel(reading: IntakeExtraction, groundDay: (dateText: string) => string | null, payment?: PaymentProof | null): HomeSendDecision | null {
  const newKind = reading.kind === "unknown" && reading.newKind ? reading.newKind : null;
  // A payment is only ever one the words prove (`readPaymentProof`): the model saying so is not enough.
  const said = (reading.operations ?? []).filter((op) => op.capability !== "payment" || Boolean(payment));
  // A new kind with nothing dated in it (a bank statement) is still its new kind: kept as a note (14-085).
  if (!newKind && said.length === 0) return null;
  // The reading's own structured records, matched to the model's operations by capability (and title where there are several).
  const structured = newKind ? [] : decisionFromReading(reading, payment).operations;
  const used = new Set<number>();
  const structuredFor = (capabilityId: string, title: string): DecisionOperation | null => {
    const same = structured.map((op, index) => ({ op, index })).filter(({ op, index }) => !used.has(index) && op.capability === capabilityId);
    const match = same.find(({ op }) => fold(String(op.fields.title ?? "")) === fold(title)) ?? (same.length === 1 ? same[0] : null);
    if (!match) return null;
    used.add(match.index);
    return match.op;
  };
  const operations: DecisionOperation[] = said.map((op) => {
    const dated = op.dateText && (op.capability === "event" || op.capability === "reminder" || op.capability === "task") ? groundDay(op.dateText) : null;
    const own = compact({ title: op.title, notes: op.notes, dateText: op.dateText, dueDate: dated, kindName: op.capability === "note" ? newKind : null });
    const read = structuredFor(op.capability, op.title);
    return {
      op: read?.op ?? (op.capability === "payment" || op.capability === "exam_portion" ? "attach" : "create"),
      capability: op.capability,
      ref: null,
      fields: read ? { ...own, ...read.fields } : own,
      forPerson: op.person ?? read?.forPerson ?? null,
      evidence: [{ field: "title", quote: op.quote, recordId: null }],
      confidence: CONFIDENCE[op.confidence],
    };
  });
  const whatIs = reading.whatIs ?? reading.summary ?? newKind ?? reading.title ?? "Something sent in";
  if (newKind) {
    // The item itself is always kept, as a note of its new kind.
    if (!operations.some((op) => op.capability === "note")) {
      const title = reading.title ?? reading.whatIs ?? newKind;
      operations.unshift({ op: "create", capability: "note", ref: null, fields: compact({ title, notes: reading.notes, kindName: newKind }), forPerson: null, evidence: [], confidence: CONFIDENCE[reading.confidence] });
    }
    return { whatIs, nearestKind: "note", newKind, operations, question: null, source: "model" };
  }
  return { whatIs, nearestKind: operations[0]?.capability ?? "note", newKind: null, operations, question: null, source: "model" };
}

/**
 * What a health document leads to besides its record — a review reminder, a follow-up visit — is
 * kept private to whoever sent it and names nobody (owner, 2026-12-10: "Keep, private, no name"; eval
 * HS-132, where a prescription for one child also produced a reminder "for" her). Its person is
 * dropped, and the name is taken out of its title and notes, whoever sent it; the health record
 * itself keeps the health-filer rule above.
 */
function keepHealthPrivate(decision: HomeSendDecision, operations: DecisionOperation[], verdicts: OperationVerdict[]): void {
  const fromHealth = decision.nearestKind === "health_record" || decision.operations.some((op) => capability(op.capability)?.safety === "health");
  if (!fromHealth) return;
  operations.forEach((op, index) => {
    const verdict = verdicts[index];
    if (!verdict || verdict.status === "rejected" || capability(op.capability)?.safety === "health") return;
    const name = op.forPerson;
    op.forPerson = null;
    op.privateToSender = true;
    if (name) {
      for (const field of ["title", "notes"] as const) if (typeof op.fields[field] === "string") op.fields[field] = withoutName(op.fields[field] as string, name);
      if (!op.fields.title) op.fields.title = "Health follow-up";
      if (verdict.status === "accepted" && !verdict.dropped.includes("forPerson")) verdict.dropped.push("forPerson");
    }
  });
}

/** "Asmi's review with Dr. Mehra for Asmi" without the name: "Review with Dr. Mehra". */
function withoutName(text: string, name: string): string {
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return text;
  const cleaned = text
    .replace(new RegExp(`\\s*\\b(?:for|of|to)\\s+${escaped}(?:['’]s)?\\b`, "gi"), "")
    .replace(new RegExp(`\\b${escaped}(?:['’]s)?\\s*`, "gi"), "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : cleaned;
}

/** Why the rules decided instead of the model, for "Why?" and metrics; null when the model's decision stood. */
export type DecisionFallback = "no_model_decision" | "nothing_accepted";

/**
 * AI first, the rules behind it (owner, 2026-12-09). The model's decision is validated; when the
 * model decided nothing, or `validateDecision` rejected everything it decided, the rules' decision over
 * the same reading is validated and used instead, and the fallback says why.
 */
export function decideItem(
  fromModel: HomeSendDecision | null,
  fromRules: () => HomeSendDecision,
  context: DecisionContext,
): ValidatedDecision {
  if (fromModel) {
    const validated = validateDecision(fromModel, context);
    // An attach waiting for the record WonderHome finds later (a payment's bill) or an action held for a yes still stands.
    if (validated.verdicts.some((verdict) => verdict.status !== "rejected")) return { ...validated, fallback: null };
    return { ...validateDecision(fromRules(), context), fallback: "nothing_accepted" };
  }
  return { ...validateDecision(fromRules(), context), fallback: "no_model_decision" };
}

/** The dated things a validated new-kind decision puts on the calendar: accepted event and reminder operations with a grounded day. */
export function datedOperations(decision: ValidatedDecision | null | undefined): { index: number; title: string; day: string; reminder: boolean }[] {
  if (!decision || !decision.newKind) return [];
  return decision.accepted.flatMap((index) => {
    const op = decision.operations[index];
    const day = op?.fields.dueDate;
    if (!op || (op.capability !== "event" && op.capability !== "reminder") || typeof day !== "string") return [];
    return [{ index, title: String(op.fields.title), day, reminder: op.capability === "reminder" }];
  });
}

/** "Water shutdown" reads "water shutdown" mid-sentence; "PTM" or "Diwali" stay as written. */
const softCase = (title: string) => (/^[A-Z][a-z]/.test(title) && !/^[A-Z][a-z]+(\s+[A-Z]|$)/.test(title) ? title.charAt(0).toLowerCase() + title.slice(1) : title);

const DAY_WORDS = dateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * What HomeSend says it did with a new kind, plainly (owner, 2026-11-22): "This looks like a society
 * maintenance notice. I added the 30 Nov water shutdown to the calendar and kept the notice as a note."
 */
export function newKindSentence(decision: ValidatedDecision, done: "will" | "did"): string {
  const what = decision.whatIs.replace(/^(a|an|the)\s+/i, "");
  const article = /^[aeiou]/i.test(what) ? "an" : "a";
  const dated = datedOperations(decision).map((op) => `the ${DAY_WORDS.format(new Date(`${op.day}T00:00:00Z`))} ${op.reminder ? "reminder to " : ""}${softCase(op.title)}`);
  const calendar = dated.length > 0 ? `${done === "did" ? "I added" : "I'll add"} ${dated.join(" and ")} to the calendar and ${done === "did" ? "kept" : "keep"}` : done === "did" ? "I kept" : "I'll keep";
  const noun = decision.newKind ?? "item";
  return `This looks like ${article} ${what}. ${calendar} the ${noun} as a note.`;
}
