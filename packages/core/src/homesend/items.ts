import type { IntakeChangeReceipt } from "./apply";
import type { IntakeUnderstanding } from "../homebrain/intake-api";
import { dateTimeFormat } from "../lib/intl";

/**
 * HomeSend as WonderHome models it (Phase C).
 *
 * Shapes only — the DB round trip lives in `repository.ts`. Kept as its own
 * file the same way `school/items.ts` is split from `school/repository.ts`.
 */

export const HOME_SEND_SOURCES = ["manual_upload", "pasted_text", "email", "audio_note", "link", "email_attachment", "whatsapp", "whatsapp_media", "school_channel"] as const;
export type HomeSendSource = (typeof HOME_SEND_SOURCES)[number];

export const HOME_SEND_STATUSES = ["received", "classified", "routed", "dismissed", "undone", "failed", "archived"] as const;
export type HomeSendStatus = (typeof HOME_SEND_STATUSES)[number];

/** Why an item failed safely (Wave 3 §14): kept, never classified, and listed under "Failed safely". */
export const HOME_SEND_FAILURE_REASONS = [
  "security_rejected",
  "unsupported_type",
  "unreadable",
  "too_large",
  "link_blocked",
  "link_unreachable",
  "transcription_unavailable",
  "transcription_failed",
  /** The provider refused the key or could not be reached: kept, read again until a model reads it (2026-11-21). */
  "model_unavailable",
  /** A model answered, but in a shape WonderHome couldn't use: read again more closely, then said plainly (2026-11-21). */
  "output_rejected",
] as const;
export type HomeSendFailureReason = (typeof HOME_SEND_FAILURE_REASONS)[number];

/** What the inbox says for each — plain, and never which internal check tripped beyond what helps. */
export const FAILURE_REASON_COPY: Record<HomeSendFailureReason, string> = {
  security_rejected: "Didn't pass the safety check, so WonderHome kept it without looking inside.",
  unsupported_type: "WonderHome can't read this kind of file yet.",
  unreadable: "WonderHome couldn't read anything in it.",
  too_large: "Too large to read.",
  link_blocked: "That link isn't a public web page, so WonderHome didn't open it.",
  link_unreachable: "That link couldn't be opened.",
  transcription_unavailable: "Voice notes need a speech service, and none is set up yet.",
  transcription_failed: "WonderHome couldn't make out the voice note.",
  model_unavailable: "Kept. WonderHome can't read it right now; it will read it as soon as it can and tell you what it did.",
  output_rejected: "Kept. WonderHome read it but couldn't turn it into entries yet; it will read it again more closely and tell you what it did.",
};

export const HOME_SEND_KINDS = ["bill", "school_item", "activity_item", "event", "grocery_item", "health_document", "receipt", "unknown"] as const;
export type HomeSendKind = (typeof HOME_SEND_KINDS)[number];

/** Whether a manual_upload's bytes actually matched the content type it claimed. Pasted text has no file, so it is always not_applicable. */
export const HOME_SEND_SECURITY_STATUSES = ["not_applicable", "clean", "rejected"] as const;
export type HomeSendSecurityStatus = (typeof HOME_SEND_SECURITY_STATUSES)[number];

/**
 * What a HomeSend confirm may write: a bill, school work, a class's exam or
 * event (`activity_item`, with `activity` for a class added in the same
 * step), a family event, a grocery item, a health record or a purchase.
 */
export const HOME_SEND_CHANGE_DOMAINS = ["bill", "school_item", "activity_item", "activity", "event", "grocery_item", "health_document", "purchase", "school_exam"] as const;
export type HomeSendChangeDomain = (typeof HOME_SEND_CHANGE_DOMAINS)[number];

/** A second, different-domain need the same content also implies — see `ai/classify-intake.ts`'s `SecondaryProposalSchema`. Always a grocery suggestion; never written until the household confirms it too. */
export type HomeSendSecondaryExtraction = {
  reason: string;
  title: string;
};

/** Whatever the classifier read — the confirm screen's prefill, never written to a domain table directly. */
export type HomeSendExtraction = {
  title: string | null;
  notes: string | null;
  billKind: string | null;
  payee: string | null;
  amount: number | null;
  currency: string | null;
  dueDate: string | null;
  /** A school item's local start and end ("HH:MM"), read from the notice's own words (14-014). Absent on items read before it. */
  dueTime?: string | null;
  endTime?: string | null;
  /** The words the content used for its day, kept whatever the kind, so a reading moved to an event at review still has them. Absent on items read before it. */
  dateText?: string | null;
  schoolKind: string | null;
  subject: string | null;
  /** What a class outside school has on the day (exam, competition, event, note), and where a day-shaped item happens. Absent on items read before them. */
  activityKind?: string | null;
  location?: string | null;
  quantity: number | null;
  unit: string | null;
  category: string | null;
  healthRecordType: string | null;
  documentDate: string | null;
  subjectMemberName: string | null;
  /** A receipt's shop and lines (09-009). Absent on items read before it. */
  merchant?: string | null;
  lines?: { name: string; quantity: number | null; unit: string | null; lineTotal: number | null }[];
  secondary: HomeSendSecondaryExtraction | null;
  // Wave 3 (§8). Optional: items classified before it carry none of these.
  summary?: string | null;
  people?: string[];
  needs?: HomeSendSecondaryExtraction[];
  change?: "new" | "update" | "cancellation";
  confidence?: "high" | "medium" | "low";
  /** A dated table by class (an exam timetable), as read; each child's column is picked by `timetable.ts`. */
  schedule?: import("../ai/classify-intake").IntakeSchedule | null;
  /** A syllabus by subject (2026-11-21): which exam it updates is decided by `homesend/syllabus-apply.ts`. */
  syllabus?: import("../ai/classify-intake").IntakeSyllabus | null;
};

/**
 * What a person decided at review (Wave 3 §13), kept on the item so HomeSend
 * can be judged by household outcomes (§19). `auto_added` is the one decision
 * no person made at the time: the household's own autonomy setting let it
 * apply (§12).
 */
export const HOME_SEND_REVIEW_DECISIONS = ["added", "updated", "cancelled", "kept_existing", "dismissed", "auto_added"] as const;
export type HomeSendReviewDecision = (typeof HOME_SEND_REVIEW_DECISIONS)[number];
export const HOME_SEND_REVIEW_PROPOSALS = ["duplicate", "update", "cancellation", "conflict"] as const;
export type HomeSendReviewProposal = (typeof HOME_SEND_REVIEW_PROPOSALS)[number];
export const HOME_SEND_REVIEW_SUBJECTS = ["resolved", "asked", "not_needed"] as const;
export type HomeSendReviewSubject = (typeof HOME_SEND_REVIEW_SUBJECTS)[number];

/** The review outcome, recorded when an item is routed or set aside. Closed words only — never content. */
export type HomeSendReviewOutcome = {
  decision: HomeSendReviewDecision;
  proposal?: HomeSendReviewProposal | null;
  subject?: HomeSendReviewSubject | null;
  corrected?: boolean | null;
};

export type HomeSendItem = {
  id: string;
  householdId: string;
  /** Null only for `source: "email"` — nobody in the household typed this in. */
  createdByMemberId: string | null;
  source: HomeSendSource;
  filePath: string | null;
  rawText: string | null;
  status: HomeSendStatus;
  classifiedKind: HomeSendKind | null;
  extracted: HomeSendExtraction | null;
  routedTable: string | null;
  routedId: string | null;
  securityStatus: HomeSendSecurityStatus;
  /** The provider's own message id, for idempotent re-delivery. Only set for `source: "email"`. */
  externalId: string | null;
  /** Who sent it in, for an email. Never a household member's own address by design. */
  senderAddress: string | null;
  /** What kind of file it really is, decided from its bytes. */
  contentType: string | null;
  contentHash: string | null;
  /** The address a link item was sent as. */
  sourceUrl: string | null;
  /** An email's subject line. */
  subject: string | null;
  /** The email an attachment came with. */
  parentItemId: string | null;
  /** The canonical reading (`understanding.ts`), null until understood. */
  understanding: IntakeUnderstanding | null;
  transcriptConfidence: number | null;
  failureReason: HomeSendFailureReason | null;
  /** What was decided at review (§19); null until reviewed. */
  reviewDecision?: HomeSendReviewDecision | null;
  reviewedAt?: string | null;
  /** What applying a document's plan did, record by record (DDU 2.0 §44); null for anything not applied as a plan. */
  receipt?: IntakeChangeReceipt | null;
  /** Kept as a household note: HomeSend couldn't tell what it is, so HomeTalk finds it when asked (2026-11-14). */
  householdNote?: boolean;
  createdAt: string;
};

export const HOME_SEND_ADDRESS_STATUSES = ["active", "revoked"] as const;
export type HomeSendAddressStatus = (typeof HOME_SEND_ADDRESS_STATUSES)[number];

/** The household's own inbound HomeSend email address. */
export type HomeSendAddress = {
  id: string;
  householdId: string;
  address: string;
  status: HomeSendAddressStatus;
  createdAt: string;
  rotatedAt: string | null;
  revokedAt: string | null;
};

/** What routing did to a domain record (Wave 3 §10): made a new one, or updated or cancelled one already on record. */
export const HOME_SEND_CHANGE_TYPES = ["created", "updated", "cancelled"] as const;
export type HomeSendChangeType = (typeof HOME_SEND_CHANGE_TYPES)[number];

/** What routing an item actually wrote — the record undo reverses. */
export type HomeSendChange = {
  id: string;
  householdId: string;
  intakeId: string;
  domain: HomeSendChangeDomain;
  entityId: string;
  createdByMemberId: string;
  createdAt: string;
  undoneAt: string | null;
  undoneByMemberId: string | null;
  changeType: HomeSendChangeType;
  /** For an update or a cancellation: the fields as they were, which undo restores. */
  previous: Record<string, unknown> | null;
  /** Which record of the document it was, when it came from a document plan (DDU 2.0). */
  planKey?: string | null;
  /** The fields it changed, as the household was shown them (DDU 2.0 §25). */
  fields?: { field: string; label: string; before: string | null; after: string }[] | null;
  /** Where in the document it came from. */
  evidence?: { page: number | null; section: string | null; quote: string } | null;
  /**
   * Added below the household's bar and still being checked ("Checking", its
   * reminders held), or confirmed (the owner, 2026-11-03, `unconfirmed.ts`).
   * "confirmed" whenever it can't be read.
   */
  confirmationState?: HomeSendConfirmationState;
  /** How sure HomeSend was, 0..1, when it scored the reading. */
  confidence?: number | null;
};

/** Whether an entry HomeSend added is still being checked (the owner, 2026-11-03). */
export const HOME_SEND_CONFIRMATION_STATES = ["unconfirmed", "confirmed"] as const;
export type HomeSendConfirmationState = (typeof HOME_SEND_CONFIRMATION_STATES)[number];

/** How many times a person may ask HomeSend to read a failed item again — the job queue's own cap. */
export const RETRY_CAP = 5;

/** Whole days between two instants, counted on the household's own calendar. */
export function daysBetween(from: Date, to: Date, timeZone: string): number {
  const day = (at: Date) => {
    try {
      return dateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
    } catch {
      return at.toISOString().slice(0, 10);
    }
  };
  return Math.round((Date.parse(day(to)) - Date.parse(day(from))) / 86_400_000);
}
