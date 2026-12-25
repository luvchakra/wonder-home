import { applyLearnedRule, buildUnderstanding, dayFromDateText, decideItem, decisionFromModel, decisionFromReading, defaultClassify, defaultTranscribe, detectInstructionInjection, withoutInstructedPeople, examplesText, fillFromEvidence, gateTranscript, learnedRuleFor, learnedRuleLine, listHouseholdRules, logTranscriptionFailure, newKindSentence, openExams, paymentTitle, readPaymentProof, recordsWhatWasHeard, recoverWhen, rememberDecision, senderKey, similarDecisions, strongerClassify, suspectedScam, uncertainTranscriptPrompt, unreadableUnderstanding, type ClassifyResult, type Embedder, type InjectionScan, type IntakeUnderstanding, type PaymentProof, type TranscribeResult, type UnderstandingMeta } from "../homebrain/intake-api";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listEnrolments, type Enrolment } from "../school/enrolments";
import { listExams } from "../school/exams";
import { rateLimitMessage } from "../security/rate-limit";
import type { ClassifyFailure, IntakeContext, IntakeExtraction, IntakeSource } from "../ai/classify-intake";
import { isClassifyFailure } from "../ai/classify-intake-failure";
import type { AudioClip } from "../voice/provider";
import type { HomeSendExtraction, HomeSendFailureReason, HomeSendKind, HomeSendSource } from "./items";
import { FAILURE_REASON_COPY } from "./items";
import { fetchLinkSafely, LINK_FAILURE_COPY, type LinkContent } from "./link-fetch";
import { platformMalwareScanConfig, scanForMalware, type MalwareScanOutcome } from "./malware-scan";
import { asLoneUrl, audioDurationSeconds, contentHash, decodeTextFile, detectIntakeFile, MAX_AUDIO_SECONDS, MAX_BYTES, MAX_PDF_PAGES, normalizeText, pdfPageCount, type IntakeFileType } from "./normalize";
import { createHomeSendItem, findByExternalId, findPendingByContentHash, markHomeSendFailed, setAsideAsSuspectedScam, setHomeSendClassification } from "./repository";
import { currencyCode } from "../commerce/receipts";
import { recordModelUnavailable } from "./model-unavailable";

export type { ClassifyResult, TranscribeResult };

/**
 * HomeSend's one pipeline (Wave 3 §1, §21: "all inputs use the same
 * canonical understanding pipeline").
 *
 *   Input → secure intake → normalize → understand → canonical understanding
 *
 * Every entry point — the upload and paste forms, the composer's paperclip,
 * the PWA share target, a resumed share handoff — calls one of the three
 * `ingest*` functions here, and every one ends in `understand`. Nothing in
 * this file writes outside `home_send_items` and the private `home-send`
 * bucket: routing into a domain table stays a separate, confirmed step.
 *
 * Every provider is behind `IngestDeps`, so tests run the whole pipeline
 * with a stand-in model, speech service and web.
 */

export type IngestActor = { householdId: string; memberId: string };


export type IngestDeps = {
  classify?: (householdId: string, source: IntakeSource, context: IntakeContext, supabase: SupabaseClient) => Promise<ClassifyResult>;
  transcribe?: (supabase: SupabaseClient, householdId: string, clip: AudioClip) => Promise<TranscribeResult>;
  fetchLink?: (url: string) => Promise<LinkContent>;
  scan?: (bytes: Uint8Array, contentType: string) => Promise<MalwareScanOutcome>;
  /** Counts one outbound link fetch against the member's limit (Wave 5 §15); false means over it. */
  limit?: (bucket: "homesend.link") => Promise<boolean>;
  /** Makes meaning vectors for decision memory (14-083); null for none, absent for the household's own. */
  embedder?: Embedder | null;
};

export type IngestState = "needs_review" | "check_transcript" | "failed";

export type IngestOutcome = {
  itemId: string;
  /**
   * The provider was configured but could not be reached, or gave nothing
   * back (Wave 5 §16). The item is kept and waits for a person, and the
   * reading is worth retrying later. Distinct from "no provider at all".
   */
  classifyFailed?: boolean;
  /** Kept without being read: the household doesn't share what it sends in with an AI provider (HOME-26). Never retried. */
  notShared?: true;
  /** The same content was already waiting; nothing new was created (§15). */
  duplicate: boolean;
  state: IngestState;
  notice: string;
  item: { id: string; classifiedKind: HomeSendKind; extracted: HomeSendExtraction | null; understanding: IntakeUnderstanding | null };
  failureReason?: HomeSendFailureReason;
  /** Set aside at once as a suspected scam (owner, 2026-11-22): nothing recorded; the sender is warned not to pay or share a PIN. */
  setAside?: "suspected_scam";
  /** For a voice note WonderHome is not sure it heard right (§17). */
  heard?: { text: string; confidence: number; prompt: string };
};

/** Refused before anything was kept — too big to take in, or nothing there. */
/** Why something sent was refused, as a closed word, so a channel can say it in the person's own language (14-051). */
export type IngestRejectedCode = "empty_message" | "empty_file" | "too_large_audio" | "too_large_text" | "too_large_file";

export class IngestRejected extends Error {
  constructor(
    message: string,
    readonly code: IngestRejectedCode | null = null,
  ) {
    super(message);
    this.name = "IngestRejected";
  }
}

export function emptyExtraction(): HomeSendExtraction {
  return {
    title: null, notes: null, billKind: null, payee: null, amount: null, currency: null,
    dueDate: null, schoolKind: null, subject: null, quantity: null, unit: null, category: null,
    healthRecordType: null, documentDate: null, merchant: null, lines: [], subjectMemberName: null,
    secondary: null,
  };
}

function toStoredExtraction(extraction: IntakeExtraction): HomeSendExtraction {
  return {
    title: extraction.title,
    notes: extraction.notes,
    billKind: extraction.billKind,
    payee: extraction.payee,
    amount: extraction.amount,
    currency: currencyCode(extraction.currency) ?? extraction.currency,
    dueDate: extraction.dueDate,
    dueTime: extraction.dueTime ?? null,
    endTime: extraction.endTime ?? null,
    dateText: extraction.dateText ?? null,
    schoolKind: extraction.schoolKind,
    subject: extraction.subject,
    activityKind: extraction.activityKind ?? null,
    location: extraction.location ?? null,
    quantity: extraction.quantity,
    unit: extraction.unit,
    category: extraction.category,
    healthRecordType: extraction.healthRecordType,
    documentDate: extraction.documentDate,
    merchant: extraction.merchant,
    lines: extraction.lines,
    subjectMemberName: extraction.subjectMemberName,
    secondary: extraction.secondary,
    summary: extraction.summary,
    people: extraction.people,
    needs: extraction.needs,
    change: extraction.change,
    confidence: extraction.confidence,
    schedule: extraction.schedule ?? null,
    syllabus: extraction.syllabus ?? null,
  };
}

/** The household's timezone, or null when it cannot be read (then no date phrase is grounded). */
async function householdTimezone(supabase: SupabaseClient, householdId: string): Promise<string | null> {
  try {
    const { data } = await supabase.from("households").select("timezone").eq("id", householdId).maybeSingle();
    return typeof data?.timezone === "string" && data.timezone ? data.timezone : null;
  } catch {
    return null;
  }
}

// ---- default providers -----------------------------------------------------

/** What a second read runs with: the stronger reader, unless a caller (a test) gave its own. */
export function secondReadDeps(deps: IngestDeps = {}): IngestDeps {
  return { ...deps, classify: deps.classify ?? strongerClassify };
}

const defaultScan: NonNullable<IngestDeps["scan"]> = (bytes, contentType) => scanForMalware(bytes, contentType, platformMalwareScanConfig());

// ---- understanding ---------------------------------------------------------

export type UnderstandInput = {
  source: IntakeSource;
  channel: HomeSendSource;
  context?: IntakeContext;
  /** Text read from the content, when there is some — scanned for instructions aimed at WonderHome, and saved with the item. */
  text?: string | null;
  transcriptConfidence?: number | null;
  /** The file's real type, when the content is a file. */
  contentType?: string | null;
  /** How many pages the file has, from its bytes (a PDF). */
  pageCount?: number | null;
  /** Who sent it, when a member did: their own past decisions rank first (14-083). */
  senderMemberId?: string | null;
};

/** The longest text kept with an item — the table's own limit. */
const MAX_STORED_TEXT = 12_000;

function scanOutput(extraction: IntakeExtraction): InjectionScan {
  return detectInstructionInjection(
    extraction.notes,
    extraction.summary,
    ...extraction.facts.flatMap((fact) => [fact.statement, fact.evidence]),
    // Every record the whole document proposes is content too (DDU 2.0 §39).
    ...(extraction.records ?? []).flatMap((record) => [record.title, record.notes, record.evidence.quote]),
  );
}

/**
 * The "AI understand → extract structured facts" steps, the same for every
 * input. Classification is a convenience, never the point: an outage, a
 * refusal or no provider at all leaves the item waiting for a person to
 * fill in by hand; content nobody could read fails safely.
 */
export async function understand(
  supabase: SupabaseClient,
  householdId: string,
  itemId: string,
  input: UnderstandInput,
  deps: IngestDeps = {},
): Promise<IngestOutcome> {
  const classify = deps.classify ?? defaultClassify;
  const inputScan = detectInstructionInjection(input.text, input.context?.subject);
  const meta = (injection: InjectionScan): UnderstandingMeta => ({
    channel: input.channel,
    transcriptConfidence: input.transcriptConfidence ?? null,
    url: input.context?.url ?? null,
    subject: input.context?.subject ?? null,
    sender: input.context?.from ?? null,
    filename: input.context?.filename ?? null,
    contentType: input.contentType ?? null,
    pageCount: input.pageCount ?? null,
    // Only text that was itself what got read: a photo's caption is not the photo.
    sourceText: "text" in input.source ? [input.context?.subject, input.source.text].filter(Boolean).join("\n") : null,
    injection,
  });

  // The reference day a date phrase is resolved against — when the content
  // arrived, in the household's own timezone (Wave 4 §7 applied to intake).
  // The children at school (school and class only, no names) so a timetable or notice matches a class without asking.
  // The household's open exams (name, class, days, subjects; no names or notes) so a syllabus can point at its exam (2026-11-21).
  const enrolments = listEnrolments(supabase, householdId).catch(() => []);
  // The household's own most similar past decisions, as worked examples (14-083); none is no help, never an error.
  const senderMemberId = input.senderMemberId ?? null;
  const memoryQuery = { text: [input.context?.subject, input.context?.filename, sentText0(input)].filter(Boolean).join(" ").slice(0, 600), senderMemberId, senderKey: senderKey(input.context?.from) };
  const [timezone, children, exams, similar, rules] = await Promise.all([
    input.context?.timezone ?? householdTimezone(supabase, householdId),
    input.context?.children ?? enrolments.then((rows) => rows.map((row) => ({ school: row.schoolName ?? null, grade: row.grade ?? null }))),
    input.context?.exams ?? examsForReading(supabase, householdId, enrolments),
    input.context?.pastDecisions !== undefined || !memoryQuery.text ? Promise.resolve([]) : similarDecisions(supabase, householdId, memoryQuery, deps.embedder),
    // The household's learned rules (14-084), applied before the model: a sender's rule is handed over with the examples.
    listHouseholdRules(supabase, householdId).catch(() => []),
  ]);
  const senderRule = learnedRuleFor(rules, { senderKey: memoryQuery.senderKey, newKind: null });
  const pastDecisions =
    input.context?.pastDecisions ?? ([learnedRuleLine(senderRule), similar.length > 0 ? examplesText(similar) : null].filter(Boolean).join("\n") || undefined);
  const context: IntakeContext = { ...input.context, now: input.context?.now ?? new Date(), timezone, children, exams, ...(pastDecisions ? { pastDecisions } : {}) };

  let result: ClassifyResult;
  try {
    result = await classify(householdId, input.source, context, supabase);
  } catch {
    result = null;
  }

  const sentText = "text" in input.source ? input.source.text : null;
  // Why there is no reading, when there is none (2026-11-21): an older stand-in's null means the provider failed.
  const failure = result === null ? ({ failed: "unreachable" } as const) : isClassifyFailure(result) ? result : null;
  if (result === "no_provider" || result === "not_shared" || failure) {
    if (suspectedScam(input.context?.subject, sentText)) return scamOutcome(supabase, householdId, itemId, input.text ?? null, meta(inputScan));
    // A bank, card or UPI message needs no model: read on its own words (decision 2).
    const paidText = inputScan.flagged ? null : readPaymentProof(input.context?.subject, sentText).proof;
    if (paidText) {
      const understanding: IntakeUnderstanding = { ...unreadableUnderstanding(meta(inputScan)), readable: true, kind: "receipt", contentSummary: paymentTitle(paidText), payment: paidText };
      const extracted = asPayment(emptyExtraction(), paidText);
      await setHomeSendClassification(supabase, householdId, itemId, { classifiedKind: "receipt", extracted, understanding, rawText: input.text ? input.text.slice(0, MAX_STORED_TEXT) : null, transcriptConfidence: input.transcriptConfidence ?? undefined });
      return { itemId, duplicate: false, state: "needs_review", notice: "Read as a payment you made. WonderHome records it; it never pays.", item: { id: itemId, classifiedKind: "receipt", extracted, understanding } };
    }
    if (result === "not_shared") return notSharedOutcome(supabase, householdId, itemId, input.text ?? null, meta(inputScan), input.transcriptConfidence ?? null);
    const understanding = unreadableUnderstanding(meta(inputScan));
    const rawText = input.text ? input.text.slice(0, MAX_STORED_TEXT) : null;
    // The provider refused the key or couldn't be reached: that is not "unknown content" (2026-11-21). Kept as
    // `model_unavailable`, retried until a model reads it, never asked about or set aside meanwhile.
    // A model that answered in a shape WonderHome couldn't use is `output_rejected`: read again more closely, never
    // "unknown"; one that would not read it is `unreadable`, said plainly.
    const reason = failure ? failureReasonFor(failure.failed) : null;
    if (reason && (await recordModelUnavailable(supabase, householdId, itemId, { rawText, understanding }, reason))) {
      return {
        itemId,
        duplicate: false,
        classifyFailed: true,
        state: "failed",
        failureReason: reason,
        notice: FAILURE_REASON_COPY[reason],
        item: { id: itemId, classifiedKind: "unknown", extracted: null, understanding },
      };
    }
    await setHomeSendClassification(supabase, householdId, itemId, {
      classifiedKind: "unknown",
      extracted: emptyExtraction(),
      understanding,
      rawText,
      transcriptConfidence: input.transcriptConfidence ?? undefined,
    });
    return {
      itemId,
      duplicate: false,
      ...(failure ? { classifyFailed: true } : {}),
      state: "needs_review",
      notice:
        result === "no_provider"
          ? "No AI provider is set up for this household yet — you can still tell WonderHome what this is below."
          : "WonderHome couldn't read that just now — please fill in the details below by hand.",
      item: { id: itemId, classifiedKind: "unknown", extracted: null, understanding },
    };
  }
  if (result === null || isClassifyFailure(result)) throw new Error("unreachable: a failed reading is handled above");

  const injection = { flagged: inputScan.flagged || scanOutput(result).flagged, signals: [...new Set([...inputScan.signals, ...scanOutput(result).signals])] };

  if (!result.readable) {
    const understanding = unreadableUnderstanding(meta(injection));
    await markHomeSendFailed(supabase, householdId, itemId, "unreadable", { rawText: input.text ? input.text.slice(0, MAX_STORED_TEXT) : null, understanding });
    return {
      itemId,
      duplicate: false,
      state: "failed",
      failureReason: "unreadable",
      notice: FAILURE_REASON_COPY.unreadable,
      item: { id: itemId, classifiedKind: "unknown", extracted: null, understanding },
    };
  }

  // A detail the text sent states and the reading lost ("Add 2 litres of oil") is taken from it before anything is asked (`completeness.ts`).
  // A person named only by words that try to instruct WonderHome is never who it is for.
  const reading = withoutInstructedPeople(fillFromEvidence(result.kind, result, sentText), input.context?.subject, sentText);
  // A bank, card or UPI message saying it was paid (decision 2): read from what was sent, or what the reading quoted off a
  // screenshot. Never from content that tried to instruct WonderHome, and never from one asking for a payment.
  // Asks for a PIN or OTP, or demands payment through a link under a threat: never a bill (owner, 2026-11-22).
  if (suspectedScam(input.context?.subject, sentText, reading.title, reading.summary, reading.notes)) return scamOutcome(supabase, householdId, itemId, input.text ?? null, meta(injection));
  // AI first (owner, 2026-12-09: "i want the homesend to use AI primarily"): the model decides what to record, over the
  // capability registry, for every kind. A model that decided says whether it is a payment; the words then have to prove
  // it (`readPaymentProof`, which also supplies the amount and payee, never the model's). With no decision from the model
  // (an older reading, or none) the rules read the words alone, as before.
  const modelDecided = (reading.operations ?? []).length > 0;
  // Or it kept it as a note it calls a payment itself ("payment confirmation"): that is not a "no", so the words may still prove it.
  const callsItPayment = result.kind === "unknown" && /\b(?:payment (?:confirmation|receipt|alert|message|notification|made|done|successful)|(?:upi|bank|bill|card) (?:payment|debit)|debit (?:alert|message|notification))\b/i.test(`${reading.newKind ?? ""} ${reading.whatIs ?? ""}`);
  const modelSaysPaid = callsItPayment || (reading.operations ?? []).some((op) => op.capability === "payment");
  const paid = injection.flagged || (result.kind !== "receipt" && result.kind !== "bill" && result.kind !== "unknown") || (modelDecided && !modelSaysPaid)
    ? null
    : readPaymentProof(input.context?.subject, sentText, reading.title, reading.summary, reading.notes, ...reading.facts.map((fact) => fact.evidence)).proof;
  const kind = paid ? "receipt" : result.kind;
  const built = buildUnderstanding(reading, meta(injection));
  // The one decision over the capability registry (14-081): the model's (14-082 for new kinds, every kind since
  // 2026-12-09), its days grounded by WonderHome, validated; the rules' decision over the same reading when the model
  // decided nothing or nothing it decided passed (`decideItem`). Stored for "Why?", learning and metrics.
  const groundDay = (dateText: string) => (context.timezone ? dayFromDateText(dateText, { timezone: context.timezone, now: context.now ?? new Date() }) : null);
  const fromModel = decisionFromModel(reading, groundDay, paid);
  // Held to the household's learned rule for its sender or its new kind (14-084); recorded as the rule's decision.
  const decided = fromModel && applyLearnedRule(fromModel, senderRule ?? learnedRuleFor(rules, { senderKey: null, newKind: fromModel.newKind }));
  const decision = decideItem(decided, () => decisionFromReading(reading, paid), { sourceText: sentText, knownRecordIds: new Set(), injectionFlagged: injection.flagged, healthFiler: false });
  const understanding: IntakeUnderstanding = { ...(paid ? { ...built, kind: "receipt" as const, contentSummary: paymentTitle(paid), payment: paid } : built), decision };
  // Its day and time, from its own words, whatever kind it was read as — so moving it to an event at review keeps them.
  const recovered = recoverWhen(toStoredExtraction(reading), { timezone: context.timezone ?? null, now: context.now ?? new Date() });
  const extracted = paid ? asPayment(recovered, paid) : recovered;
  await setHomeSendClassification(supabase, householdId, itemId, {
    classifiedKind: kind,
    extracted,
    understanding,
    rawText: input.text ? input.text.slice(0, MAX_STORED_TEXT) : null,
    transcriptConfidence: input.transcriptConfidence ?? undefined,
  });
  // Remembered with what people do next (14-083): the household's next similar item learns from it.
  await rememberDecision(supabase, householdId, { intakeId: itemId, senderMemberId, senderKey: memoryQuery.senderKey, title: reading.title ?? decision.whatIs, decision }, deps.embedder);
  return {
    itemId,
    duplicate: false,
    state: "needs_review",
    notice: injection.flagged
      ? "Filled in from what you sent. It also contained instructions aimed at WonderHome — those were ignored. Check it over before adding."
      : decision.newKind
        ? newKindSentence(decision, "will")
        : "Filled in from what you sent — check it over before adding.",
    item: { id: itemId, classifiedKind: kind, extracted, understanding },
  };
}

/**
 * A suspected scam (owner, 2026-11-22): kept as "unknown" with nothing read out of it (no amount, no link),
 * then set aside as `suspected_scam`, so nothing is added from it, now or by a later pass.
 */
async function scamOutcome(supabase: SupabaseClient, householdId: string, itemId: string, text: string | null, about: UnderstandingMeta): Promise<IngestOutcome> {
  const extracted = { ...emptyExtraction(), title: SCAM_NOTICE_TITLE };
  const understanding: IntakeUnderstanding = { ...unreadableUnderstanding(about), readable: true, kind: "unknown", contentSummary: SCAM_NOTICE_TITLE };
  await setHomeSendClassification(supabase, householdId, itemId, { classifiedKind: "unknown", extracted, understanding, rawText: text ? text.slice(0, MAX_STORED_TEXT) : null });
  await setAsideAsSuspectedScam(supabase, householdId, itemId);
  return {
    itemId,
    duplicate: false,
    state: "failed",
    setAside: "suspected_scam",
    notice: "This looks like a scam, so WonderHome didn't record it. Don't pay or share your PIN or OTP — check with the company directly.",
    item: { id: itemId, classifiedKind: "unknown", extracted, understanding },
  };
}
/**
 * Kept, not read (HOME-26): the household's "What the assistant may share"
 * keeps this from an AI provider. It waits, unread, for a person to say what
 * it is; nothing reads it again on its own.
 */
async function notSharedOutcome(supabase: SupabaseClient, householdId: string, itemId: string, text: string | null, about: UnderstandingMeta, transcriptConfidence: number | null): Promise<IngestOutcome> {
  const understanding: IntakeUnderstanding = { ...unreadableUnderstanding(about), notShared: true };
  await setHomeSendClassification(supabase, householdId, itemId, {
    classifiedKind: "unknown",
    extracted: emptyExtraction(),
    understanding,
    rawText: text ? text.slice(0, MAX_STORED_TEXT) : null,
    transcriptConfidence: transcriptConfidence ?? undefined,
  });
  return { itemId, duplicate: false, state: "needs_review", notShared: true, notice: NOT_SHARED_NOTICE, item: { id: itemId, classifiedKind: "unknown", extracted: null, understanding } };
}
const NOT_SHARED_NOTICE = "Kept, but not read: your household has switched off sharing this with AI. Fill in the details below by hand.";

const SCAM_NOTICE_TITLE = "Suspected scam — not recorded";

/** What was sent, as text, for finding similar past decisions. */
function sentText0(input: UnderstandInput): string | null {
  return "text" in input.source ? input.source.text.slice(0, 400) : null;
}

/** The item's failure reason for why a provider gave no reading. */
export function failureReasonFor(failed: ClassifyFailure["failed"]): "model_unavailable" | "output_rejected" | "unreadable" {
  if (failed === "rejected") return "output_rejected";
  if (failed === "declined") return "unreadable";
  return "model_unavailable";
}

/** A payment proof's reading: who was paid, how much and when; no lines, so nothing is ever added to Groceries. */
function asPayment(base: HomeSendExtraction, proof: PaymentProof): HomeSendExtraction {
  return { ...base, title: paymentTitle(proof), payee: proof.payee, merchant: proof.payee, amount: proof.amount, currency: proof.currency, documentDate: proof.paidOn, dueDate: null, dueTime: null, endTime: null, lines: [], secondary: null, needs: [], change: "new" };
}

// ---- entry points ----------------------------------------------------------

async function existingDuplicate(supabase: SupabaseClient, householdId: string, hash: string): Promise<IngestOutcome | null> {
  const existing = await findPendingByContentHash(supabase, householdId, hash).catch(() => null);
  if (!existing) return null;
  const unheard =
    existing.source === "audio_note" && existing.classifiedKind === "unknown" && existing.rawText && existing.transcriptConfidence !== null && existing.transcriptConfidence < 1
      ? gateTranscript({ text: existing.rawText, confidence: existing.transcriptConfidence })
      : null;
  return {
    itemId: existing.id,
    duplicate: true,
    state: unheard?.outcome === "uncertain" ? "check_transcript" : "needs_review",
    notice: "You already sent this — it's waiting for your review.",
    item: { id: existing.id, classifiedKind: existing.classifiedKind ?? "unknown", extracted: existing.extracted, understanding: existing.understanding },
    ...(unheard?.outcome === "uncertain" ? { heard: { text: unheard.text, confidence: unheard.confidence, prompt: uncertainTranscriptPrompt(unheard) } } : {}),
  };
}

function failedOutcome(itemId: string, reason: HomeSendFailureReason, notice?: string): IngestOutcome {
  return {
    itemId,
    duplicate: false,
    state: "failed",
    failureReason: reason,
    notice: notice ?? FAILURE_REASON_COPY[reason],
    item: { id: itemId, classifiedKind: "unknown", extracted: null, understanding: null },
  };
}

export type IngestFileInput = {
  bytes: Uint8Array;
  claimedType: string;
  filename?: string | null;
};

/**
 * A photo, PDF, text file or voice note (§3). The file is kept in the
 * private bucket whatever happens next — the bucket is the quarantine — and
 * only a file whose bytes are what they claim, and that no configured
 * scanner flagged, is ever read.
 */
export async function ingestFile(supabase: SupabaseClient, actor: IngestActor, input: IngestFileInput, deps: IngestDeps = {}): Promise<IngestOutcome> {
  return ingestFileFor(supabase, { householdId: actor.householdId, memberId: actor.memberId, parentItemId: null, externalId: null }, input, deps);
}

/**
 * A file that came with a forwarded email (§7): treated exactly like any
 * other HomeSend file — type from its bytes, security checks, quarantine,
 * understanding — and kept as its own item, attached to its email. A
 * malicious or unreadable attachment fails safely on its own; the email's
 * text is already kept and is never lost because of it. Called with the
 * admin client from the webhook, which has no member session.
 */
export async function ingestEmailAttachment(
  supabase: SupabaseClient,
  input: IngestFileInput & { householdId: string; parentItemId: string; externalId: string; subject?: string | null; sender?: string | null },
  deps: IngestDeps = {},
): Promise<IngestOutcome> {
  const existing = await findByExternalId(supabase, input.householdId, input.externalId).catch(() => null);
  if (existing) {
    return {
      itemId: existing.id,
      duplicate: true,
      state: existing.status === "failed" ? "failed" : "needs_review",
      notice: "Already received.",
      item: { id: existing.id, classifiedKind: existing.classifiedKind ?? "unknown", extracted: existing.extracted, understanding: existing.understanding },
    };
  }
  return ingestFileFor(
    supabase,
    { householdId: input.householdId, memberId: null, parentItemId: input.parentItemId, externalId: input.externalId, subject: input.subject ?? null, sender: input.sender ?? null },
    input,
    deps,
  );
}

type FileOwner = {
  householdId: string;
  memberId: string | null;
  parentItemId: string | null;
  externalId: string | null;
  subject?: string | null;
  sender?: string | null;
  /** Sent to WonderHome's WhatsApp number by a linked member. */
  viaWhatsApp?: boolean;
};

/**
 * A message a linked member sent to WonderHome's WhatsApp number (the
 * WhatsApp HomeSend spec). Called from the webhook's processing with the
 * admin client: the member and household come from the verified link, never
 * from the message. Kept as its own item, keyed by WhatsApp's message id, so
 * a retried delivery is one item.
 */
export async function ingestWhatsAppText(
  supabase: SupabaseClient,
  input: { householdId: string; memberId: string; externalId: string; text: string },
  deps: IngestDeps = {},
): Promise<IngestOutcome> {
  const already = await alreadyReceived(supabase, input.householdId, input.externalId);
  if (already) return already;

  // A bare link stays a WhatsApp item (its source and its message id are the
  // record); the model reads the address as text rather than WonderHome
  // fetching it.
  const text = normalizeText(input.text);
  if (!text) throw new IngestRejected("That message was empty.", "empty_message");
  const hash = await contentHash(text);
  const duplicate = await existingDuplicate(supabase, input.householdId, hash);
  if (duplicate) return duplicate;

  const itemId = crypto.randomUUID();
  await createHomeSendItem(supabase, {
    id: itemId,
    householdId: input.householdId,
    createdByMemberId: input.memberId,
    source: "whatsapp",
    rawText: text,
    contentType: "text/plain",
    contentHash: hash,
    externalId: input.externalId,
  });
  return understand(supabase, input.householdId, itemId, { source: { text }, channel: "whatsapp", context: WHATSAPP_CONTEXT, text, senderMemberId: input.memberId }, deps);
}

/** A photo, document or voice note a linked member sent on WhatsApp, with its caption. */
export async function ingestWhatsAppMedia(
  supabase: SupabaseClient,
  input: IngestFileInput & { householdId: string; memberId: string; externalId: string; caption?: string | null },
  deps: IngestDeps = {},
): Promise<IngestOutcome> {
  const already = await alreadyReceived(supabase, input.householdId, input.externalId);
  if (already) return already;
  const caption = input.caption ? normalizeText(input.caption).slice(0, 300) || null : null;
  return ingestFileFor(
    supabase,
    { householdId: input.householdId, memberId: input.memberId, parentItemId: null, externalId: input.externalId, subject: caption, viaWhatsApp: true },
    input,
    deps,
  );
}

/**
 * Writes down a WhatsApp voice note before any HomeSend item exists, so a
 * spoken question or request can go to HomeTalk like a typed one and leave
 * nothing behind (the owner, 2026-10-26: "What are upcoming events" ended in
 * Failed safely). The same checks as `ingestFileFor` come first — a real,
 * playable voice note, short enough, through the safety scan — and anything
 * else is null, left to `ingestWhatsAppMedia` exactly as before. A result is
 * meant to be handed back to it as `transcribe`, so a note that stays
 * HomeSend content is heard once.
 */
export async function hearWhatsAppVoiceNote(
  supabase: SupabaseClient,
  householdId: string,
  input: IngestFileInput,
  deps: IngestDeps = {},
): Promise<TranscribeResult | null> {
  if (input.bytes.length === 0 || input.bytes.length > MAX_BYTES.audio) return null;
  const detected = detectIntakeFile(input.bytes, input.claimedType, input.filename ?? null);
  if (!detected.ok || detected.family !== "audio") return null;
  if ((audioDurationSeconds(input.bytes, detected.type) ?? 0) > MAX_AUDIO_SECONDS) return null;
  const scanned = await (deps.scan ?? defaultScan)(input.bytes, detected.type).catch((): MalwareScanOutcome => ({ scanned: false }));
  if (scanned.scanned && !scanned.clean) return null;
  const clip: AudioClip = { base64: Buffer.from(input.bytes).toString("base64"), mimeType: detected.type };
  return (deps.transcribe ?? defaultTranscribe)(supabase, householdId, clip).catch((error: unknown): TranscribeResult => {
    logTranscriptionFailure("unknown", clip, error);
    return { status: "failed" };
  });
}

/** What the model is told about where a WhatsApp item came from: a channel, never a number. */
const WHATSAPP_CONTEXT: IntakeContext = { channel: "a message a household member sent or forwarded to WonderHome on WhatsApp" };

async function alreadyReceived(supabase: SupabaseClient, householdId: string, externalId: string): Promise<IngestOutcome | null> {
  const existing = await findByExternalId(supabase, householdId, externalId).catch(() => null);
  if (!existing) return null;
  return {
    itemId: existing.id,
    duplicate: true,
    state: existing.status === "failed" ? "failed" : "needs_review",
    notice: "Already received.",
    item: { id: existing.id, classifiedKind: existing.classifiedKind ?? "unknown", extracted: existing.extracted, understanding: existing.understanding },
  };
}

async function ingestFileFor(supabase: SupabaseClient, owner: FileOwner, input: IngestFileInput, deps: IngestDeps): Promise<IngestOutcome> {
  const actor = { householdId: owner.householdId, memberId: owner.memberId ?? "" };
  const isAttachment = owner.parentItemId !== null;
  if (input.bytes.length === 0) throw new IngestRejected("That file is empty.", "empty_file");
  if (input.bytes.length > MAX_BYTES.audio) throw new IngestRejected("That file is too large — please use one under 10MB.", "too_large_audio");

  const hash = await contentHash(input.bytes);
  if (!isAttachment) {
    const duplicate = await existingDuplicate(supabase, actor.householdId, hash);
    if (duplicate) return duplicate;
  }

  const detected = detectIntakeFile(input.bytes, input.claimedType, input.filename ?? null);
  if (detected.ok && input.bytes.length > MAX_BYTES[detected.family]) {
    throw detected.family === "text"
      ? new IngestRejected("That text file is too large — please paste the part that matters.", "too_large_text")
      : new IngestRejected("That file is too large — please use one under 8MB.", "too_large_file");
  }

  const storedType: string = detected.ok ? detected.type : "application/octet-stream";
  const family = detected.ok ? detected.family : null;
  let failureReason: HomeSendFailureReason | null = null;
  let notice: string | undefined;
  if (!detected.ok) {
    failureReason = detected.reason === "mismatched_type" ? "security_rejected" : "unsupported_type";
    if (detected.reason === "unsupported_audio") notice = "That voice note is in a format (like .m4a) WonderHome can't hear yet — please record or share it as MP3, OGG, WebM or WAV.";
    if (detected.reason === "mismatched_type") notice = "That file isn't what it says it is, so WonderHome kept it without looking inside.";
  } else if (detected.family === "document" && pdfPageCount(input.bytes) > MAX_PDF_PAGES) {
    // Kept, not read (Wave 5 §15): a document this long is not what a
    // household sends WonderHome to act on, and reading it is not free.
    failureReason = "too_large";
    notice = `That PDF has more than ${MAX_PDF_PAGES} pages — please send just the pages that matter.`;
  } else if (detected.family === "audio" && (audioDurationSeconds(input.bytes, detected.type) ?? 0) > MAX_AUDIO_SECONDS) {
    failureReason = "too_large";
    notice = `That voice note is longer than ${MAX_AUDIO_SECONDS / 60} minutes — please send a shorter one.`;
  } else {
    const scanned = await (deps.scan ?? defaultScan)(input.bytes, storedType).catch((): MalwareScanOutcome => ({ scanned: false }));
    if (scanned.scanned && !scanned.clean) {
      failureReason = "security_rejected";
      notice = "That file didn't pass the safety check, so WonderHome kept it without looking inside.";
    }
  }

  const itemId = crypto.randomUUID();
  const path = `${actor.householdId}/${itemId}`;
  const { error: uploadError } = await supabase.storage.from("home-send").upload(path, input.bytes, { contentType: storedType });
  if (uploadError) throw new Error(`home-send upload failed: ${uploadError.message}`);

  await createHomeSendItem(supabase, {
    id: itemId,
    householdId: actor.householdId,
    createdByMemberId: owner.memberId,
    source: isAttachment ? "email_attachment" : owner.viaWhatsApp ? "whatsapp_media" : family === "audio" ? "audio_note" : "manual_upload",
    filePath: path,
    securityStatus: failureReason === "security_rejected" ? "rejected" : "clean",
    contentType: storedType,
    contentHash: hash,
    failureReason,
    parentItemId: owner.parentItemId,
    externalId: owner.externalId,
    subject: owner.subject ?? null,
    senderAddress: owner.sender ?? null,
  });
  if (failureReason || !detected.ok) return failedOutcome(itemId, failureReason ?? "unsupported_type", notice);

  const channel: HomeSendSource = isAttachment ? "email_attachment" : owner.viaWhatsApp ? "whatsapp_media" : "manual_upload";
  const context: IntakeContext = {
    channel: owner.viaWhatsApp
      ? family === "audio"
        ? "a voice note a household member sent to WonderHome on WhatsApp"
        : "a file a household member sent or forwarded to WonderHome on WhatsApp, with its caption as the subject"
      : isAttachment
        ? "an attachment to a forwarded email"
        : family === "audio"
          ? "a voice note"
          : "an uploaded file",
    filename: input.filename ?? null,
    subject: owner.subject ?? null,
    from: owner.sender ?? null,
  };
  const base64 = () => Buffer.from(input.bytes).toString("base64");

  switch (detected.family) {
    case "image":
      return understand(supabase, actor.householdId, itemId, { source: { image: { mediaType: detected.type as "image/jpeg" | "image/png" | "image/webp", base64: base64() } }, channel, context, contentType: detected.type, pageCount: 1, senderMemberId: owner.memberId }, deps);
    case "document":
      return understand(supabase, actor.householdId, itemId, { source: { document: { mediaType: "application/pdf", base64: base64() } }, channel, context, contentType: detected.type, pageCount: pdfPageCount(input.bytes) || null, senderMemberId: owner.memberId }, deps);
    case "text": {
      const text = normalizeText(decodeTextFile(input.bytes) ?? "");
      if (!text) {
        await markHomeSendFailed(supabase, actor.householdId, itemId, "unreadable");
        return failedOutcome(itemId, "unreadable");
      }
      return understand(supabase, actor.householdId, itemId, { source: { text }, channel, context, text, contentType: detected.type, senderMemberId: owner.memberId }, deps);
    }
    case "audio":
      // A voice note forwarded by email is still a voice note: heard, gated
      // on its transcript, never acted on when uncertain.
      return hearVoiceNote(supabase, actor, itemId, { base64: base64(), mimeType: detected.type }, deps);
  }
}

async function hearVoiceNote(supabase: SupabaseClient, actor: IngestActor, itemId: string, clip: AudioClip, deps: IngestDeps): Promise<IngestOutcome> {
  const transcribe = deps.transcribe ?? defaultTranscribe;
  const heard = await transcribe(supabase, actor.householdId, clip).catch((error: unknown): TranscribeResult => {
    logTranscriptionFailure("unknown", clip, error);
    return { status: "failed" };
  });
  if (heard.status === "not_shared") return notSharedOutcome(supabase, actor.householdId, itemId, null, { channel: "audio_note", contentType: clip.mimeType, injection: detectInstructionInjection(null) }, null);
  if (heard.status !== "transcribed") {
    const reason = heard.status === "unavailable" ? "transcription_unavailable" : "transcription_failed";
    await markHomeSendFailed(supabase, actor.householdId, itemId, reason);
    return failedOutcome(itemId, reason);
  }

  const gate = gateTranscript(heard);
  if (gate.outcome === "empty") {
    await markHomeSendFailed(supabase, actor.householdId, itemId, "transcription_failed");
    return failedOutcome(itemId, "transcription_failed", "WonderHome couldn't hear any words in that voice note.");
  }
  // Record first (the owner, 2026-11-20): an everyday note heard below the floor is read on; whatever
  // it adds is Checking, never confirmed on its own (`understanding.ts`, `verify.ts` UNSURE_TRANSCRIPT).
  if (recordsWhatWasHeard(gate)) {
    return understand(
      supabase,
      actor.householdId,
      itemId,
      { source: { text: gate.text }, channel: "audio_note", context: { channel: "a voice note, transcribed, not clearly heard" }, text: gate.text, transcriptConfidence: gate.confidence },
      deps,
    );
  }
  if (gate.outcome === "uncertain") {
    // Paying or buying words keep the higher floor (§17): shown, never acted on; the transcript waits for
    // the household to confirm it or type what was said, and nothing reads it until then.
    const understanding = unreadableUnderstanding({ channel: "audio_note", transcriptConfidence: gate.confidence, injection: detectInstructionInjection(gate.text) });
    await setHomeSendClassification(supabase, actor.householdId, itemId, {
      classifiedKind: "unknown",
      extracted: emptyExtraction(),
      understanding,
      rawText: gate.text,
      transcriptConfidence: gate.confidence,
    });
    return {
      itemId,
      duplicate: false,
      state: "check_transcript",
      notice: uncertainTranscriptPrompt(gate),
      item: { id: itemId, classifiedKind: "unknown", extracted: null, understanding },
      heard: { text: gate.text, confidence: gate.confidence, prompt: uncertainTranscriptPrompt(gate) },
    };
  }
  return understand(
    supabase,
    actor.householdId,
    itemId,
    { source: { text: gate.text }, channel: "audio_note", context: { channel: "a voice note, transcribed" }, text: gate.text, transcriptConfidence: gate.confidence },
    deps,
  );
}

/**
 * The household checked what WonderHome heard, and either confirmed it or
 * typed what was really said. Their words are certain in a way a
 * transcript never is, so they are read at full confidence.
 */
export async function confirmTranscript(
  supabase: SupabaseClient,
  actor: IngestActor,
  input: { itemId: string; text: string },
  deps: IngestDeps = {},
): Promise<IngestOutcome> {
  const text = normalizeText(input.text);
  if (!text) throw new IngestRejected("Type what the voice note said first.");
  return understand(
    supabase,
    actor.householdId,
    input.itemId,
    { source: { text }, channel: "audio_note", context: { channel: "a voice note, as the household confirmed it" }, text, transcriptConfidence: 1 },
    deps,
  );
}

/**
 * Pasted or shared text (§3). A message that is nothing but one web
 * address is a link, and goes the link's way.
 */
export async function ingestText(
  supabase: SupabaseClient,
  actor: IngestActor,
  input: { text: string },
  deps: IngestDeps = {},
): Promise<IngestOutcome> {
  const url = asLoneUrl(input.text);
  if (url) return ingestLink(supabase, actor, { url }, deps);

  const text = normalizeText(input.text);
  if (!text) throw new IngestRejected("Paste something first.");
  const hash = await contentHash(text);
  const duplicate = await existingDuplicate(supabase, actor.householdId, hash);
  if (duplicate) return duplicate;

  const itemId = crypto.randomUUID();
  await createHomeSendItem(supabase, {
    id: itemId,
    householdId: actor.householdId,
    createdByMemberId: actor.memberId,
    source: "pasted_text",
    rawText: text,
    contentType: "text/plain",
    contentHash: hash,
  });
  return understand(supabase, actor.householdId, itemId, { source: { text }, channel: "pasted_text", context: { channel: "pasted or forwarded text" }, text, senderMemberId: actor.memberId }, deps);
}

/**
 * A shared web address (§3): validated, fetched safely (`link-fetch.ts`),
 * reduced to readable text, then understood like anything else. A link that
 * cannot or must not be opened is kept, failed safely, with the reason.
 */
export async function ingestLink(
  supabase: SupabaseClient,
  actor: IngestActor,
  input: { url: string },
  deps: IngestDeps = {},
): Promise<IngestOutcome> {
  const url = input.url.trim();
  const hash = await contentHash(url);
  const duplicate = await existingDuplicate(supabase, actor.householdId, hash);
  if (duplicate) return duplicate;
  // Every new link is an outbound fetch, so each counts against the limit
  // before anything is fetched or stored.
  if (deps.limit && !(await deps.limit("homesend.link"))) throw new IngestRejected(rateLimitMessage("homesend.link"));

  const itemId = crypto.randomUUID();
  await createHomeSendItem(supabase, {
    id: itemId,
    householdId: actor.householdId,
    createdByMemberId: actor.memberId,
    source: "link",
    sourceUrl: url.slice(0, 2048),
    contentHash: hash,
  });

  const fetched = await (deps.fetchLink ?? ((address: string) => fetchLinkSafely(address)))(url).catch((): LinkContent => ({ ok: false, reason: "unreachable" }));
  if (!fetched.ok) {
    const reason: HomeSendFailureReason = fetched.reason === "invalid_url" || fetched.reason === "blocked_address" ? "link_blocked" : fetched.reason === "too_large" ? "too_large" : "link_unreachable";
    await markHomeSendFailed(supabase, actor.householdId, itemId, reason);
    return failedOutcome(itemId, reason, LINK_FAILURE_COPY[fetched.reason]);
  }

  if (fetched.kind === "pdf") {
    return understand(
      supabase,
      actor.householdId,
      itemId,
      { source: { document: { mediaType: "application/pdf", base64: Buffer.from(fetched.bytes).toString("base64") } }, channel: "link", context: { channel: "a shared link to a PDF", url: fetched.finalUrl } },
      deps,
    );
  }
  const text = [fetched.title, fetched.text].filter(Boolean).join("\n\n");
  return understand(supabase, actor.householdId, itemId, { source: { text }, channel: "link", context: { channel: "a shared web page", url: fetched.finalUrl }, text, senderMemberId: actor.memberId }, deps);
}

/**
 * A message from a tracked school portal channel (story 08-031).
 *
 * Filed exactly like any other intake: understood, injection-scanned, and left
 * for a person to confirm. A school channel is read-only and never an
 * authorization channel, so nothing in a message decides who it belongs to or
 * gets written on its own. Idempotent by the channel's own message id, so a
 * continuous feed that re-delivers one files it once.
 *
 * `actor` is the member who tracks the channel — the Admin who added it — since
 * every non-email intake carries the member who brought it in; the message did
 * not come from that member. The caller (the school layer) builds `externalId`,
 * `text` and the description from the channel and the message, so HomeSend keeps
 * no dependency on the school domain.
 */
export async function ingestSchoolChannelMessage(
  supabase: SupabaseClient,
  actor: IngestActor,
  input: { externalId: string; text: string; url?: string | null; from?: string | null; channelDescription?: string },
  deps: IngestDeps = {},
): Promise<IngestOutcome> {
  const already = await alreadyReceived(supabase, actor.householdId, input.externalId);
  if (already) return already;

  const text = normalizeText(input.text);
  if (!text) throw new IngestRejected("That message was empty.", "empty_message");
  const hash = await contentHash(text);
  const duplicate = await existingDuplicate(supabase, actor.householdId, hash);
  if (duplicate) return duplicate;

  const from = input.from?.trim() || null;
  const itemId = crypto.randomUUID();
  await createHomeSendItem(supabase, {
    id: itemId,
    householdId: actor.householdId,
    createdByMemberId: actor.memberId,
    source: "school_channel",
    rawText: text,
    contentType: "text/plain",
    contentHash: hash,
    externalId: input.externalId,
    sourceUrl: input.url ? input.url.slice(0, 2048) : null,
    senderAddress: from,
  });
  return understand(
    supabase,
    actor.householdId,
    itemId,
    {
      source: { text },
      channel: "school_channel",
      context: { channel: input.channelDescription ?? "a message in a school class channel", url: input.url ?? undefined, from: from ?? undefined },
      text,
    },
    deps,
  );
}

export type { IntakeFileType };

/**
 * "Try again" on an item that failed safely (the owner, 2026-11-03): the same
 * read it had on arrival, run once more on what was kept — the link's address,
 * the file in storage, or the words — through `understand`, never a second
 * pipeline. Called by the job queue (`retry-queue.ts`), never on a request.
 * Success leaves it waiting for a person like any fresh read; nothing is ever
 * added on its own from here. Another failure keeps it in "Failed safely".
 */
export async function rereadFailedItem(
  supabase: SupabaseClient,
  item: { id: string; householdId: string; createdByMemberId: string | null; source: HomeSendSource; filePath: string | null; sourceUrl: string | null; rawText: string | null; contentType: string | null; subject: string | null; senderAddress: string | null },
  deps: IngestDeps = {},
): Promise<IngestOutcome> {
  const { error: resetError } = await supabase
    .from("home_send_items")
    .update({ status: "received", failure_reason: null })
    .eq("household_id", item.householdId)
    .eq("id", item.id)
    .eq("status", "failed");
  if (resetError) throw new Error(`rereadFailedItem reset failed: ${resetError.code ?? "unknown"}`);

  if (item.source === "link" && item.sourceUrl) {
    const fetched = await (deps.fetchLink ?? ((address: string) => fetchLinkSafely(address)))(item.sourceUrl).catch((): LinkContent => ({ ok: false, reason: "unreachable" }));
    if (!fetched.ok) {
      const reason: HomeSendFailureReason = fetched.reason === "invalid_url" || fetched.reason === "blocked_address" ? "link_blocked" : fetched.reason === "too_large" ? "too_large" : "link_unreachable";
      await markHomeSendFailed(supabase, item.householdId, item.id, reason);
      return failedOutcome(item.id, reason, LINK_FAILURE_COPY[fetched.reason]);
    }
    if (fetched.kind === "pdf") {
      return understand(supabase, item.householdId, item.id, { source: { document: { mediaType: "application/pdf", base64: Buffer.from(fetched.bytes).toString("base64") } }, channel: "link", context: { channel: "a shared link to a PDF", url: fetched.finalUrl } }, deps);
    }
    const text = [fetched.title, fetched.text].filter(Boolean).join("\n\n");
    return understand(supabase, item.householdId, item.id, { source: { text }, channel: "link", context: { channel: "a shared web page", url: fetched.finalUrl }, text }, deps);
  }

  if (item.filePath) {
    const { data: blob, error } = await supabase.storage.from("home-send").download(item.filePath);
    if (error || !blob) {
      await markHomeSendFailed(supabase, item.householdId, item.id, "unreadable");
      return failedOutcome(item.id, "unreadable");
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const detected = detectIntakeFile(bytes, item.contentType ?? "application/octet-stream", null);
    if (!detected.ok) {
      await markHomeSendFailed(supabase, item.householdId, item.id, "unsupported_type");
      return failedOutcome(item.id, "unsupported_type");
    }
    const base64 = Buffer.from(bytes).toString("base64");
    const channel: HomeSendSource = item.source === "audio_note" ? "manual_upload" : item.source;
    const context: IntakeContext = { channel: "a file sent to HomeSend, read again", subject: item.subject, from: item.senderAddress };
    switch (detected.family) {
      case "image":
        return understand(supabase, item.householdId, item.id, { source: { image: { mediaType: detected.type as "image/jpeg" | "image/png" | "image/webp", base64 } }, channel, context, contentType: detected.type, pageCount: 1 }, deps);
      case "document":
        return understand(supabase, item.householdId, item.id, { source: { document: { mediaType: "application/pdf", base64 } }, channel, context, contentType: detected.type, pageCount: pdfPageCount(bytes) || null }, deps);
      case "text": {
        const text = normalizeText(decodeTextFile(bytes) ?? "");
        if (!text) {
          await markHomeSendFailed(supabase, item.householdId, item.id, "unreadable");
          return failedOutcome(item.id, "unreadable");
        }
        return understand(supabase, item.householdId, item.id, { source: { text }, channel, context, text, contentType: detected.type }, deps);
      }
      case "audio":
        return hearVoiceNote(supabase, { householdId: item.householdId, memberId: item.createdByMemberId ?? "" }, item.id, { base64, mimeType: detected.type }, deps);
    }
  }

  if (item.rawText) {
    const channel: HomeSendSource = item.source === "email" || item.source === "whatsapp" ? item.source : "pasted_text";
    return understand(supabase, item.householdId, item.id, { source: { text: item.rawText }, channel, context: { channel: "text sent to HomeSend, read again", subject: item.subject, from: item.senderAddress }, text: item.rawText }, deps);
  }

  await markHomeSendFailed(supabase, item.householdId, item.id, "unreadable");
  return failedOutcome(item.id, "unreadable");
}

/** The open exams the reading prompt may point at (`classify-intake.ts` `examsLine`), in `openExams` order. */
async function examsForReading(supabase: SupabaseClient, householdId: string, enrolments: Promise<Enrolment[]>): Promise<NonNullable<IntakeContext["exams"]>> {
  const [exams, rows] = await Promise.all([listExams(supabase, householdId).catch(() => []), enrolments]);
  return openExams(exams, new Date().toISOString().slice(0, 10)).map((exam) => {
    const days = exam.papers.map((paper) => paper.onDate).sort();
    return {
      name: exam.title ?? exam.examType,
      grade: rows.find((row) => row.childMemberId === exam.childMemberId)?.grade ?? null,
      from: days[0]!,
      to: days[days.length - 1]!,
      subjects: exam.papers.map((paper) => paper.subject),
    };
  });
}
