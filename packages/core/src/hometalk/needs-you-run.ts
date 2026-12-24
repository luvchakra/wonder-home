import { recordDecisionOutcome } from "../homebrain/learning/decision-memory";
import { recordNewKindDays } from "../homesend/new-kind";
import type { SupabaseClient } from "@supabase/supabase-js";

import { auditChange } from "../api/audit";
import type { NeedsYouItem } from "./needs-you";
import { applyNeedsYouAnswer } from "./needs-you-answer";
import { askNeedsYou, needsYouReady } from "./needs-you-repository";
import { loadNothingWaits } from "../household/nothing-waits-repository";
import { sweepNotices } from "../notifications/notices-sweep";
import { localMoment } from "../notifications/timing";
import { log } from "../observability/logger";
import { addQuestion, ADD_SOURCE, HEALTH_FOR_SOURCE, healthForQuestion, AMOUNT_SOURCE, amountQuestion, checkQuestion, endingFor, resendQuestion, RETIRED_SOURCES, UPDATE_SOURCE, updateQuestion, type Ending, type EndingInput, type HomeSendQuestion } from "../homesend/deadlines";
import type { HomeSendExtraction, HomeSendFailureReason, HomeSendKind, HomeSendStatus } from "../homesend/items";
import { addWaitingItem } from "../homesend/add-default";
import { canAdd } from "../homebrain/intake/can-add";
import { healthFiledFor, healthSubjectFor, type HealthMember } from "../homebrain/intake/health-filers";
import { amountInDoubt, readCheckingState } from "../homebrain/intake/checking";
import { endChecking } from "../homesend/needs-you";
import type { CompletenessReading } from "../homebrain/intake/completeness";
import type { ReadingCheck } from "../homebrain/intake/verify";
import { shownValue } from "./checking-questions";
import { applyMatchedUpdate, AT_ONCE_SOURCE, recordWaitingBill } from "../homesend/matched-update";
import { canRecordBill, matchOnRecord } from "../homebrain/intake/bill-match";
import { settlePaymentProof } from "../homesend/payment-apply";
import type { Judge } from "../homebrain/judge";
import { judgeForIntake } from "../homebrain/judge-household";
import { judgeHouseholdInformation } from "../homebrain/intake-api";
import { loadHealthFilers, loadRecordFirst } from "../household/direct-add-repository";
import { enqueueClassifyRetry, enqueueReread } from "../homesend/retry-queue";

/**
 * "Nothing waits", run (the owner, 2026-11-14; decision 4). A background step
 * on the jobs runner (`clock.homesend-deadlines`: the GitHub clock every ten
 * minutes, the Vercel delivery tick taking it back when its heartbeat goes
 * stale; docs/background-jobs.md). Each pass:
 *
 *   1. applies every due default (`needs_you_items.default_at` passed),
 *      through the same answer a person's tap gives (`applyNeedsYouAnswer`),
 *      audited `needs_you.defaulted`; anything still open at `expires_at` is
 *      closed `expired` — nothing stays in "Needs you" past 48 hours;
 *   2. closes HomeTalk proposals still waiting after 48 hours as not done
 *      (never approved);
 *   3. makes every waiting or failed HomeSend item end as something
 *      (`deadlines.ts` `endingFor`): set aside with its reason, kept as a
 *      household note, read again once, added as Checking, or — only for a
 *      matched bill, or under the Admin's "Wait for review" — asked about once,
 *      with a default;
 *   4. asks about an entry still Checking only when its money amount was read
 *      with doubt ("homesend_amount", default: keep Checking). "Looks right?"
 *      for every Checking entry returns only when an Admin turned on "Ask me
 *      to confirm entries still Checking" (the owner, 2026-11-20: "as
 *      autonomous as possible"; 8 of 9 questions asked since 14 Nov went
 *      unanswered). Open rows of retired sources are withdrawn.
 *
 * A waiting bill or health document that matches one already on record is
 * asked about too (the owner, 2026-11-20): "Update the existing bill?",
 * default Update, marked Checking; the same one again, default "already on
 * record". Record first never adds those, so without this they waited forever.
 *
 * Idempotent: one open question per thing per source, and every write is a
 * compare-and-swap on what was read. Bounded per call. Never throws for one
 * household. Questions are asked from when the thing was sent, so the first
 * pass after this shipped settled what was already older than a day (the
 * one-time pass, with an audit row each and Undo or Restore for all of it).
 */

type Row = Record<string, unknown>;

/** Due defaults applied per call. */
const DEFAULTS_PER_RUN = 200;
/** Items read per household per call. */
const ITEMS_PER_HOUSEHOLD = 300;
/** Waiting bills and health documents checked against what is on record, per household per call. */
const MATCHES_PER_HOUSEHOLD = 40;
/** The kinds record first leaves waiting when they match a record on file. */
const MATCHED_KINDS: ReadonlySet<string> = new Set(["bill", "health_document"]);

export type DeadlinesResult = {
  ready: boolean;
  defaulted: number;
  expired: number;
  proposalsClosed: number;
  setAside: number;
  notes: number;
  readAgain: number;
  asked: number;
  /** Waiting bills recorded as Checking (sent before record first, matching nothing on record). */
  recorded: number;
  /** Bills, receipts and health documents added as Checking at once, without "Add this bill?" (2026-11-20). */
  added: number;
  /** Open questions of retired sources withdrawn (2026-11-20). */
  withdrawn: number;
  /** Payment proofs settled: a bill marked paid, or the payment recorded on its own (2026-11-20 review). */
  payments: number;
  /** Matched bills updated at once, and documents' several bills added at once (2026-11-20 review). */
  appliedNow: number;
  households: number;
};

export type DeadlinesOptions = {
  now?: Date;
  limit?: number;
  householdIds?: readonly string[];
  sweep?: boolean;
  /** Each household's model for matching a bill or a payment (plan "AI for every decision", phase 1); left out, it is looked up once per household. */
  judgeFor?: (householdId: string) => Promise<Judge | null>;
};

const EMPTY: DeadlinesResult = { ready: false, defaulted: 0, expired: 0, proposalsClosed: 0, setAside: 0, notes: 0, readAgain: 0, asked: 0, recorded: 0, added: 0, withdrawn: 0, payments: 0, appliedNow: 0, households: 0 };

export async function runNeedsYouDeadlines(admin: SupabaseClient, options: DeadlinesOptions = {}): Promise<DeadlinesResult> {
  const now = options.now ?? new Date();
  if (!(await needsYouReady(admin))) return EMPTY;
  const result: DeadlinesResult = { ...EMPTY, ready: true };
  const touched = new Set<string>();

  // 1–2. Due defaults and the 48-hour close, across households.
  await applyDueDefaults(admin, now, result, touched, options.householdIds);
  result.proposalsClosed = await closeStaleProposals(admin, now, options.householdIds);

  // 3–4. Every waiting item ends as something; every Checking entry is asked about once.
  const ids = options.householdIds ? [...options.householdIds] : await candidateHouseholds(admin);
  for (const householdId of ids.slice(0, Math.max(1, options.limit ?? 25))) {
    try {
      const changed = await endHouseholdItems(admin, householdId, now, result, options.judgeFor);
      if (changed) touched.add(householdId);
      result.households += 1;
    } catch (thrown) {
      log.warn("needs-you deadlines failed for a household", { reason: thrown instanceof Error ? thrown.message.slice(0, 80) : "unknown" });
    }
  }
  // A question asked now is due 24 hours after the thing was sent: an old one is settled in the same pass.
  if (result.asked > 0) await applyDueDefaults(admin, now, result, touched, options.householdIds);

  if (options.sweep !== false) for (const householdId of touched) await sweepNotices(admin, householdId, now).catch(() => undefined);
  return result;
}

const NEEDS_COLUMNS = "id, household_id, source, subject_table, subject_id, recipient_member_id, prompt, answers, default_answer, default_at, expires_at, consequence, due_on, created_at";

function needsFromRow(row: Row): NeedsYouItem {
  return {
    id: row.id as string,
    householdId: row.household_id as string,
    source: row.source as string,
    subjectTable: row.subject_table as string,
    subjectId: row.subject_id as string,
    recipientMemberId: (row.recipient_member_id as string | null) ?? null,
    prompt: (row.prompt as NeedsYouItem["prompt"]) ?? { code: "unknown" },
    answers: (row.answers as NeedsYouItem["answers"]) ?? [],
    defaultAnswer: row.default_answer as string,
    defaultAt: row.default_at as string,
    expiresAt: row.expires_at as string,
    consequence: Number(row.consequence ?? 0) as NeedsYouItem["consequence"],
    dueOn: (row.due_on as string | null) ?? null,
    createdAt: row.created_at as string,
    answeredInPlace: true,
  };
}

async function applyDueDefaults(admin: SupabaseClient, now: Date, result: DeadlinesResult, touched: Set<string>, householdIds?: readonly string[]): Promise<void> {
  let query = admin.from("needs_you_items").select(NEEDS_COLUMNS).eq("status", "open").lte("default_at", now.toISOString()).order("default_at", { ascending: true }).limit(DEFAULTS_PER_RUN);
  if (householdIds) query = query.in("household_id", [...householdIds]);
  const { data, error } = await query;
  if (error) return;
  // An Admin may switch decision 4 back: then nothing is applied, and a question closes at 48 hours with nothing done.
  const switches = new Map<string, Promise<boolean | null>>();
  const appliesDefaults = (householdId: string) => {
    if (!switches.has(householdId)) switches.set(householdId, loadNothingWaits(admin, householdId).then((value) => value.applyDefaults));
    return switches.get(householdId)!;
  };
  for (const item of ((data ?? []) as Row[]).map(needsFromRow)) {
    let outcome: Awaited<ReturnType<typeof applyNeedsYouAnswer>> | "off";
    const allowed = await appliesDefaults(item.householdId);
    // Not readable this pass: the careful answer is to apply nothing now.
    if (allowed === null) continue;
    if (allowed === false) outcome = "off";
    else {
      try {
        outcome = await applyNeedsYouAnswer(admin, item, item.defaultAnswer, { byDefault: true, actor: { householdId: item.householdId, memberId: null }, now });
      } catch {
        outcome = "unhandled";
      }
    }
    let status: "defaulted" | "withdrawn" | "expired" | null;
    if (outcome === "done") status = "defaulted";
    else if (outcome === "settled" || outcome === "undo") status = "withdrawn";
    // Switched off, or a part's own source with no handler here: closed at 48 hours, never left open.
    else status = Date.parse(item.expiresAt) <= now.getTime() ? "expired" : null;
    if (!status) continue;
    const { data: closed } = await admin
      .from("needs_you_items")
      .update({ status, answer: status === "defaulted" ? item.defaultAnswer : null, resolved_at: now.toISOString() })
      .eq("id", item.id)
      .eq("status", "open")
      .select("id");
    if ((closed ?? []).length === 0) continue;
    touched.add(item.householdId);
    if (status === "defaulted") {
      result.defaulted += 1;
      await auditChange({
        householdId: item.householdId,
        eventType: "needs_you.defaulted",
        targetTable: item.subjectTable,
        targetId: item.subjectId,
        metadata: { source: item.source, answer: item.defaultAnswer, question: item.id },
      });
    } else if (status === "expired") result.expired += 1;
  }
}

/** HomeTalk proposals waiting for a yes for 48 hours close as not done; never approved by waiting. */
async function closeStaleProposals(admin: SupabaseClient, now: Date, householdIds?: readonly string[]): Promise<number> {
  const before = new Date(now.getTime() - 48 * 3_600_000).toISOString();
  let query = admin.from("conversation_actions").update({ approval_status: "expired" }).eq("approval_status", "proposed").lt("created_at", before);
  if (householdIds) query = query.in("household_id", [...householdIds]);
  const { data, error } = await query.select("id");
  return error ? 0 : (data ?? []).length;
}

async function candidateHouseholds(admin: SupabaseClient): Promise<string[]> {
  const [waiting, checking] = await Promise.all([
    admin.from("home_send_items").select("household_id").in("status", ["received", "classified", "failed"]).order("updated_at", { ascending: true }).limit(2000),
    admin.from("homesend_changes").select("household_id").eq("confirmation_state", "unconfirmed").is("undone_at", null).limit(2000),
  ]);
  return [...new Set([...((waiting.data ?? []) as Row[]), ...((checking.data ?? []) as Row[])].map((row) => row.household_id as string))];
}

const ITEM_COLUMNS =
  "id, status, classified_kind, raw_text, file_path, source_url, failure_reason, retry_count, retry_requested_at, created_by_member_id, created_at, updated_at, title:extracted->>title, due:extracted->>dueDate, document_date:extracted->>documentDate, readable:understanding->readable, not_shared:understanding->notShared, extracted, change:understanding->>change, records:understanding->document->records, payment:understanding->payment";

/** What a domain table's entry is, for its question's words and ranking. */
const DOMAIN_KIND: Record<string, string> = {
  bill: "bill",
  purchase: "purchase",
  health_document: "health_document",
  grocery_item: "grocery_item",
  school_item: "school_item",
  activity_item: "activity_item",
  activity: "activity_item",
  event: "event",
};

async function endHouseholdItems(admin: SupabaseClient, householdId: string, now: Date, result: DeadlinesResult, judgeFor: (householdId: string) => Promise<Judge | null> = (id) => judgeForIntake(admin, id)): Promise<boolean> {
  // Looked up once for the household, only when an item needs it.
  let judged: Promise<Judge | null> | null = null;
  const judge = () => (judged ??= judgeFor(householdId).catch(() => null));
  const [household, members, waiting, unconfirmed, roles, switches] = await Promise.all([
    admin.from("households").select("timezone").eq("id", householdId).maybeSingle(),
    admin.from("household_members").select("id, member_type, status, profile_id, display_name").eq("household_id", householdId).limit(200),
    admin.from("home_send_items").select(ITEM_COLUMNS).eq("household_id", householdId).in("status", ["received", "classified", "failed"]).order("created_at", { ascending: true }).limit(ITEMS_PER_HOUSEHOLD),
    admin.from("homesend_changes").select("intake_id, domain, created_at").eq("household_id", householdId).eq("confirmation_state", "unconfirmed").is("undone_at", null).order("created_at", { ascending: true }).limit(ITEMS_PER_HOUSEHOLD),
    admin.from("household_roles").select("member_id").eq("household_id", householdId).in("role", ["head", "administrator"]).limit(50),
    loadNothingWaits(admin, householdId),
  ]);
  // "Ask me to confirm entries still Checking" (2026-11-20): off unless an Admin turned it on.
  const askChecking = switches.askChecking === true;
  if (waiting.error) throw new Error(`deadlines read failed: ${waiting.error.code ?? "unknown"}`);
  const timeZone = ((household.data?.timezone as string | null) || "UTC") as string;
  const today = localMoment(now, timeZone).dateKey;
  // Who may be asked by name: an active adult with an account. Anyone else's question goes to the Admins.
  const adults = new Set(((members.data ?? []) as Row[]).filter((row) => row.member_type === "adult" && row.status === "active" && row.profile_id).map((row) => row.id as string));
  const askable = (memberId: string | null) => (memberId && adults.has(memberId) ? memberId : null);
  // Only an Admin can change a bill (Bills' own rule), so "Update the existing bill?" goes to its sender only when they are one.
  const admins = new Set(((roles.data ?? []) as Row[]).map((row) => row.member_id as string));
  const askableAdmin = (memberId: string | null) => (askable(memberId) && admins.has(memberId!) ? memberId : null);

  const waitingRows = (waiting.data ?? []) as Row[];
  const checkRows = (unconfirmed.data ?? []) as Row[];
  const subjects = [...new Set([...waitingRows.map((row) => row.id as string), ...checkRows.map((row) => row.intake_id as string)])];
  const asked = new Map<string, Set<string>>();
  for (let start = 0; start < subjects.length; start += 200) {
    const { data } = await admin.from("needs_you_items").select("source, subject_id, status").eq("household_id", householdId).in("subject_id", subjects.slice(start, start + 200)).limit(1000);
    for (const row of (data ?? []) as Row[]) {
      // A question still open is marked too: an item waiting on it is not ended under it (`deadlines.ts` `CLASS_OPEN`).
      const marks = [row.source as string, ...(row.status === "open" ? [`${row.source as string}:open`] : [])];
      asked.set(row.subject_id as string, new Set([...(asked.get(row.subject_id as string) ?? []), ...marks]));
    }
  }
  let changed = false;

  // A question whose thing was settled elsewhere (confirmed by an edit or "Mark paid", added, removed) is withdrawn.
  const stillWaiting = new Set(waitingRows.map((row) => row.id as string));
  const stillChecking = new Set(checkRows.map((row) => row.intake_id as string));
  const { data: openRows } = await admin.from("needs_you_items").select("id, source, subject_id").eq("household_id", householdId).eq("status", "open").in("source", ["homesend_check", AMOUNT_SOURCE, ...RETIRED_SOURCES, UPDATE_SOURCE, ADD_SOURCE, HEALTH_FOR_SOURCE]).limit(500);
  // Also withdrawn: questions no longer asked (2026-11-20) — "send it again?", a waiting item's question, and
  // "Looks right?" while the Admin's switch is off. What they asked about ends below as their default would have.
  const retired = (source: string) => RETIRED_SOURCES.includes(source) || (source === "homesend_check" && !askChecking);
  const settled = ((openRows ?? []) as Row[]).filter((row) =>
    retired(row.source as string) || (row.source === "homesend_check" || row.source === AMOUNT_SOURCE ? !stillChecking.has(row.subject_id as string) : !stillWaiting.has(row.subject_id as string)),
  );
  if (settled.length > 0) {
    const { data: withdrawn } = await admin.from("needs_you_items").update({ status: "withdrawn", resolved_at: now.toISOString() }).in("id", settled.map((row) => row.id as string)).eq("status", "open").select("id");
    if ((withdrawn ?? []).length > 0) changed = true;
    result.withdrawn += ((withdrawn ?? []) as Row[]).filter((row) => retired((settled.find((one) => one.id === row.id)?.source as string) ?? "")).length;
  }

  let matched = 0;
  // Whether this household records bills directly (record first's "Money and health entries"); read once, and only when a bill waits.
  // "Who may file health records for others" (the owner, 2026-11-20): read once, and only when a health document waits.
  let filersRead: Promise<string[]> | null = null;
  const healthFilers = () => (filersRead ??= loadHealthFilers(admin, householdId).catch(() => []));
  const memberRows = ((members.data ?? []) as Row[]);
  const healthMembers: HealthMember[] = memberRows.map((row) => ({ id: row.id as string, displayName: String(row.display_name ?? ""), memberType: (row.member_type as string | null) ?? null, status: (row.status as string | null) ?? null }));
  const typeOf = (memberId: string | null) => (memberId ? ((memberRows.find((row) => row.id === memberId)?.member_type as string | undefined) ?? null) : null);
  let recordFirst: Promise<{ money: boolean; health: boolean } | null> | null = null;
  const directAdd = () => (recordFirst ??= loadRecordFirst(admin, householdId).then((settings) => settings.directAdd).catch(() => null));
  const billsRecorded = () => directAdd().then((value) => value?.money === true);
  // "Wait for review" on the item's area (money for a bill or receipt, health for a health document); unknown: wait.
  const waitsForReview = async (kind: string | null) => {
    const value = await directAdd();
    if (!value) return true;
    return kind === "health_document" ? !value.health : !value.money;
  };
  // Who is in HomeTalk right now (a turn in the last few minutes): only they are asked to send something again. Read once, when needed.
  let activeNow: Promise<Set<string>> | null = null;
  const inHomeTalk = (memberId: string | null) => (memberId ? (activeNow ??= membersInHomeTalk(admin, householdId, now)).then((active) => active.has(memberId)) : Promise.resolve(false));
  for (const row of waitingRows) {
    const id = row.id as string;
    const kind = (row.classified_kind as HomeSendKind | null) ?? null;
    // A bank, card or UPI payment message (2026-11-20 review): the bill it paid is marked paid, else it is recorded on its own.
    if (row.status === "classified" && row.payment && typeof row.payment === "object") {
      try {
        if ((await settlePaymentProof(admin, householdId, id, now, await judge())) !== "settled") {
          result.payments += 1;
          changed = true;
        }
      } catch {
        // Not written: it stays waiting, and the next pass tries again.
      }
      continue;
    }
    // Undefined: not looked; null: looked, nothing on record.
    let match: EndingInput["match"] = undefined;
    let ambiguous = false;
    // Only what record first leaves waiting, not yet asked about: is it already on record?
    const alreadyAsked = asked.get(id);
    if (kind && MATCHED_KINDS.has(kind) && row.status === "classified" && row.readable !== false && !alreadyAsked?.has(UPDATE_SOURCE) && !alreadyAsked?.has(ADD_SOURCE) && !alreadyAsked?.has("homesend_waiting") && matched < MATCHES_PER_HOUSEHOLD) {
      matched += 1;
      try {
        const found = await matchOnRecord(admin, householdId, { kind, extracted: (row.extracted as Partial<HomeSendExtraction> | null) ?? null, change: (row.change as string | null) ?? null, createdAt: row.created_at as string }, { timezone: timeZone, now, judge: await judge() });
        const type = found?.proposal.type;
        match = type === "update" || type === "cancellation" || type === "duplicate" ? type : null;
        ambiguous = found?.ambiguous === true;
        if (found && !match) match = undefined;
      } catch {
        // Not able to check is never "on record": it waits for the next pass.
      }
    }
    // A receipt has nothing on record to match (09-009): looked, nothing.
    if (kind === "receipt" && row.status === "classified" && row.readable !== false) match = null;
    const extracted = (row.extracted as Partial<HomeSendExtraction> | null) ?? null;
    const records = Array.isArray(row.records) ? (row.records as unknown[]) : null;
    const senderId = (row.created_by_member_id as string | null) ?? null;
    const filedFor = kind === "health_document" && match === null && senderId
      ? healthFiledFor({ kind, sender: { memberId: senderId, memberType: typeOf(senderId) }, filers: await healthFilers(), names: [extracted?.subjectMemberName, ...(extracted?.people ?? [])], members: healthMembers })
      : null;
    // A sender not on that list: whose it is, from its own words; only "sender" is added on its own (2026-11-20).
    const healthSubject = kind === "health_document" && !filedFor ? healthSubjectFor({ senderMemberId: senderId, names: [extracted?.subjectMemberName, ...(extracted?.people ?? [])], members: healthMembers }) : undefined;
    const addable = match === null && canAdd({ kind, senderMemberId: (row.created_by_member_id as string | null) ?? null, extracted, records });
    const sender = askable((row.created_by_member_id as string | null) ?? null);
    const unread = row.status === "failed" || row.readable === false;
    // Whether an unread or unplaced item is the household's own, with its model first (plan "AI for every decision", S14).
    const rawText = (row.raw_text as string | null) ?? null;
    const placeless = unread || !kind || kind === "unknown";
    const keptForModel = row.failure_reason === "model_unavailable" || row.failure_reason === "output_rejected";
    const notHousehold = placeless && rawText && !keptForModel && ["received", "classified", "failed"].includes(row.status as string) ? await judgeHouseholdInformation(rawText, await judge()) : null;
    const several = kind === "bill" && match === null && (records ?? []).filter((record) => (record as { domain?: string } | null)?.domain === "bill").length > 1;
    const ending: Ending = endingFor({
      filedFor,
      healthSubject,
      match,
      ambiguous,
      severalNow: several ? await billsRecorded() : false,
      notHousehold,
      senderActive: unread && Number(row.retry_count ?? 0) > 0 ? await inHomeTalk(sender).catch(() => false) : false,
      recordable: kind === "bill" && match === null && canRecordBill(extracted, records) ? await billsRecorded() : false,
      addable,
      waitForReview: addable ? await waitsForReview(kind) : undefined,
      status: row.status as HomeSendStatus,
      kind: (row.classified_kind as HomeSendKind | null) ?? null,
      readable: typeof row.readable === "boolean" ? row.readable : null,
      notShared: row.not_shared === true,
      failureReason: (row.failure_reason as HomeSendFailureReason | null) ?? null,
      rawText: (row.raw_text as string | null) ?? null,
      retryCount: Number(row.retry_count ?? 0) || 0,
      retryRequestedAt: (row.retry_requested_at as string | null) ?? null,
      canReadAgain: Boolean(row.raw_text || row.file_path || row.source_url),
      senderMemberId: sender,
      asked: asked.get(id) ?? new Set(),
      minutesSinceTouched: Math.floor((now.getTime() - Date.parse(row.updated_at as string)) / 60_000),
    });
    const title = (row.title as string | null) ?? null;
    if (ending.action === "set_aside" || ending.action === "note" || ending.action === "already_recorded") {
      const reason = ending.action === "note" ? "kept_as_note" : ending.action === "already_recorded" ? "already_recorded" : ending.reason;
      // A kind nobody anticipated (14-082): its dated things go on the calendar, with Undo, before the notice is kept as a note.
      if (ending.action === "note") await recordNewKindDays(admin, householdId, id, timeZone).catch(() => null);
      if (await archive(admin, householdId, row, reason, now)) {
        if (ending.action === "note") await recordDecisionOutcome(admin, householdId, id, "kept");
        changed = true;
        if (ending.action === "note") result.notes += 1;
        else result.setAside += 1;
      }
    } else if (ending.action === "add") {
      try {
        if ((await addWaitingItem(admin, householdId, id, { byDefault: true, byRule: true, memberId: null, now })) === "done") {
          result.added += 1;
          changed = true;
        }
      } catch {
        // Not written: it stays waiting, and the next pass tries again.
      }
    } else if (ending.action === "record") {
      try {
        if ((await recordWaitingBill(admin, householdId, id, now)) === "done") {
          result.recorded += 1;
          changed = true;
        }
      } catch {
        // Not written: it stays waiting, and the next pass tries again.
      }
    } else if (ending.action === "file_for") {
      try {
        if ((await addWaitingItem(admin, householdId, id, { byDefault: false, memberId: senderId, now, healthFor: ending.memberId })) === "done") {
          result.recorded += 1;
          changed = true;
        }
      } catch {
        // Not written: it stays waiting, and the next pass tries again.
      }
    } else if (ending.action === "update_now" || ending.action === "add_now") {
      try {
        const done = ending.action === "update_now"
          ? await applyMatchedUpdate(admin, householdId, id, { mode: "update", checking: true, byDefault: true, memberId: null, now, source: AT_ONCE_SOURCE, judge: await judge() })
          : await addWaitingItem(admin, householdId, id, { byDefault: true, memberId: null, now });
        if (done === "done") {
          result.appliedNow += 1;
          changed = true;
        }
      } catch {
        // Not written: it stays waiting, and the next pass tries again.
      }
    } else if (ending.action === "read_again") {
      if (await readAgain(admin, householdId, row, now)) {
        result.readAgain += 1;
        changed = true;
      }
    } else if (ending.action === "ask_resend" || ending.action === "ask_update" || ending.action === "ask_add" || ending.action === "ask_health_for") {
      const dueOn = dayOf(row.due ?? row.document_date);
      const question = ending.action === "ask_resend"
        ? resendQuestion({ title })
        : ending.action === "ask_update"
          ? updateQuestion({ kind, title, dueOn, today, cancel: ending.cancel })
          : ending.action === "ask_health_for"
            ? healthForQuestion({ title, dueOn, today })
            : addQuestion({ kind, title, dueOn, today });
      const from = (row.created_by_member_id as string | null) ?? null;
      // Only an Admin can add or change a bill; a receipt or health document is its sender's to answer.
      const recipient = ending.action === "ask_update" || (ending.action === "ask_add" && kind === "bill") ? askableAdmin(from) : askable(from);
      if (await ask(admin, householdId, id, "home_send_items", question, recipient, new Date(row.created_at as string))) {
        result.asked += 1;
        changed = true;
      }
    }
  }

  // An entry still Checking: by default asked about only when its money amount was read with doubt, of its
  // sender (2026-11-20); "Looks right?" for every one only under the Admin's switch. Asked from when it was added.
  const source = askChecking ? "homesend_check" : AMOUNT_SOURCE;
  const byIntake = new Map<string, Row>();
  for (const row of checkRows) if (!byIntake.has(row.intake_id as string)) byIntake.set(row.intake_id as string, row);
  const intakeIds = [...byIntake.keys()];
  if (intakeIds.length > 0) {
    const { data } = await admin
      .from("home_send_items")
      .select("id, classified_kind, created_by_member_id, extracted, check:understanding->check, checking:understanding->checking, title:extracted->>title, due:extracted->>dueDate, document_date:extracted->>documentDate")
      .eq("household_id", householdId)
      .in("id", intakeIds.slice(0, 200));
    for (const item of (data ?? []) as Row[]) {
      // HomeTalk and WhatsApp stop asking about anything but a doubtful amount (2026-11-20): a chain planned
      // before then is closed, the entry left Checking. Plain corrections ("No, it's on the 12th") still fix it.
      const chain = readCheckingState(item.checking);
      if (!askChecking && chain?.open && !chain.done && chain.open.field !== "amount") {
        await endChecking(admin, householdId, item.id as string, "please_check").catch(() => undefined);
        result.withdrawn += 1;
        changed = true;
      }
      if (asked.get(item.id as string)?.has(source)) continue;
      const change = byIntake.get(item.id as string)!;
      const kind = DOMAIN_KIND[change.domain as string] ?? (change.domain as string);
      const title = (item.title as string | null) ?? null;
      const dueOn = dayOf(item.due ?? item.document_date);
      const sender = askable((item.created_by_member_id as string | null) ?? null);
      let question: HomeSendQuestion | null = null;
      if (askChecking) question = checkQuestion({ kind, title, dueOn, today });
      else {
        const readKind = (item.classified_kind as string | null) ?? kind;
        const extracted = (item.extracted ?? null) as CompletenessReading;
        // Only to the person who sent it: with nobody to ask, it stays Checking and is in the daily summary.
        if (sender && amountInDoubt(readKind, extracted, (item.check as ReadingCheck | null) ?? null)) {
          question = amountQuestion({ kind, title, amount: readKind === "bill" || readKind === "receipt" ? shownValue(readKind, "amount", extracted) : null, dueOn, today });
        }
      }
      if (!question) continue;
      if (await ask(admin, householdId, item.id as string, "home_send_items", question, sender, new Date(change.created_at as string))) {
        result.asked += 1;
        changed = true;
      }
    }
  }
  return changed;
}

/** How recently a turn counts as "in HomeTalk right now". */
const ACTIVE_MINUTES = 10;

/** Members who said something in HomeTalk (app or WhatsApp) in the last few minutes. */
async function membersInHomeTalk(admin: SupabaseClient, householdId: string, now: Date): Promise<Set<string>> {
  const since = new Date(now.getTime() - ACTIVE_MINUTES * 60_000).toISOString();
  const { data: turns } = await admin.from("conversation_messages").select("session_id").eq("household_id", householdId).eq("role", "member").gte("created_at", since).limit(100);
  const sessions = [...new Set(((turns ?? []) as Row[]).map((row) => row.session_id as string))];
  if (sessions.length === 0) return new Set();
  const { data } = await admin.from("conversation_sessions").select("member_id").eq("household_id", householdId).in("id", sessions.slice(0, 100));
  return new Set(((data ?? []) as Row[]).map((row) => row.member_id as string));
}

function dayOf(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

async function ask(admin: SupabaseClient, householdId: string, subjectId: string, subjectTable: string, question: HomeSendQuestion, recipientMemberId: string | null, askedAt: Date): Promise<boolean> {
  try {
    const id = await askNeedsYou(admin, {
      householdId,
      source: question.source,
      subjectTable,
      subjectId,
      recipientMemberId,
      prompt: question.prompt,
      answers: question.answers,
      defaultAnswer: question.defaultAnswer,
      consequence: question.consequence,
      dueOn: question.dueOn,
      askedAt,
    });
    return id !== null;
  } catch {
    return false;
  }
}

async function archive(admin: SupabaseClient, householdId: string, row: Row, reason: "not_household" | "unreadable" | "kept_as_note" | "already_recorded" | "health_not_claimed", now: Date): Promise<boolean> {
  const { data, error } = await admin
    .from("home_send_items")
    .update({ status: "archived", archived_from: row.status, archived_at: now.toISOString(), archive_reason: reason, retry_requested_at: null })
    .eq("household_id", householdId)
    .eq("id", row.id as string)
    .eq("status", row.status as string)
    .eq("updated_at", row.updated_at as string)
    .select("id");
  if (error || (data ?? []).length === 0) return false;
  await auditChange({
    householdId,
    eventType: "homesend.auto_archived",
    targetTable: "home_send_items",
    targetId: row.id as string,
    metadata: { reason, by: "rule", from: row.status },
  });
  return true;
}

/** Read once more, another way: a failed item through the read-again queue, an unread one through the classify retry. */
async function readAgain(admin: SupabaseClient, householdId: string, row: Row, now: Date): Promise<boolean> {
  const failed = row.status === "failed";
  const { data, error } = await admin
    .from("home_send_items")
    .update(failed ? { retry_count: 1, retry_requested_at: now.toISOString() } : { retry_count: 1 })
    .eq("household_id", householdId)
    .eq("id", row.id as string)
    .eq("status", row.status as string)
    .eq("retry_count", 0)
    .select("id");
  if (error || (data ?? []).length === 0) return false;
  try {
    if (failed) await enqueueReread(admin, { householdId, itemId: row.id as string, now });
    else await enqueueClassifyRetry(admin, { householdId, itemId: row.id as string, now });
  } catch {
    // Couldn't queue it: the count is kept and the hold lifted, so the next pass asks the sender instead.
    if (failed) await admin.from("home_send_items").update({ retry_requested_at: null }).eq("household_id", householdId).eq("id", row.id as string);
  }
  await auditChange({ householdId, eventType: "homesend.retry_requested", targetTable: "home_send_items", targetId: row.id as string, metadata: { attempt: 1, by: "rule" } });
  return true;
}
