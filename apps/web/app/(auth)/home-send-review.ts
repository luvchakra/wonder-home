import type { SupabaseClient } from "@supabase/supabase-js";

import { listGroceries } from "@wonderhome/core/commerce/inventory";
import { loadHouseholdContext } from "@wonderhome/core/context/repository";
import { listResponsibilities } from "@wonderhome/core/household/configuration-repository";
import type { AutonomyMode } from "@wonderhome/core/household/autonomy";
import { loadAutomationBar } from "@wonderhome/core/homebrain/kind-bar-repository";
import { loadHealthFilers, loadRecordFirst } from "@wonderhome/core/household/direct-add-repository";
import { gateHealthSubject, mayFileForOthers } from "@wonderhome/core/homebrain/intake/health-filers";
import { CAREFUL_RECORD_FIRST, type ApprovalScope } from "@wonderhome/core/homebrain/intake/record-first";
import { duplicateReceipt } from "@wonderhome/core/commerce/receipt-stock";
import { directAddAreaOf, NO_DIRECT_ADD, type DirectAdd } from "@wonderhome/core/homebrain/intake/auto-add";
import { AUTO_APPLY_OUTCOMES, decideConfirmation, type ConfirmationDecision } from "@wonderhome/core/homebrain/intake/confirmation";
import type { HouseholdContextItem } from "@wonderhome/core/context/types";
import type { HomeSendExtraction, HomeSendKind } from "@wonderhome/core/homesend/items";
import { listRecordedReceipts } from "@wonderhome/core/homesend/repository";
import { buildDocumentPlan, readPlanContext, type DocumentPlan } from "@wonderhome/core/homebrain/intake/plan";
import { reconcileHomeSend, type HomeSendReconciliation } from "@wonderhome/core/homebrain/intake/reconcile";
import { fillSubject } from "@wonderhome/core/homebrain/subject-fill";
import { fillWithJudge } from "@wonderhome/core/homebrain/gap-judge";
import { judgeForIntake } from "@wonderhome/core/homebrain/judge-household";
import { readSenderHistory } from "@wonderhome/core/homesend/sender-history";
import type { IntakePerson } from "@wonderhome/core/homebrain/intake/resolve";
import { listHouseholdRules } from "@wonderhome/core/homebrain/rules-repository";
import { adoptMatchedSubject, resolveIntakePeople, type SubjectResolution } from "@wonderhome/core/homebrain/intake/resolve";
import type { DocumentReading } from "@wonderhome/core/homebrain/intake/document";
import type { IntakeUnderstanding } from "@wonderhome/core/homebrain/intake/understanding";
import type { HouseholdMembership } from "@wonderhome/core/identity/schemas";
import { buildPersonalView } from "@wonderhome/core/identity/views";

import { trackedGrocery } from "./home-send-writes";

/**
 * What the review step needs beyond the reading itself (Wave 3 §9, §10):
 * who the item is for, resolved through the household's own people by the
 * same Wave 1 resolver HomeBrain uses, and whether it is already on record
 * — a duplicate, newer details for something on record, or a cancellation
 * of it. Computed on the member's own client, never stored: the household
 * can change between an item arriving and being reviewed.
 */

export type ReviewPreparation = {
  subject: SubjectResolution | null;
  reconciliation: HomeSendReconciliation | null;
  understanding: IntakeUnderstanding | null;
  /** How this item is confirmed (§12): applied on its own, prepared, one question, or held for a person. */
  confirmation: ConfirmationDecision;
  /**
   * The document's change plan (DDU 2.0 §22), when the document proposes more
   * than one record — each reconciled on its own. Null for a single-record
   * item, which keeps the one-item confirm form.
   */
  plan?: DocumentPlan | null;
  /**
   * The kind and reading after the household's memory filled its gaps
   * (`homebrain/history-fill.ts`, 2026-11-20): what is recorded. Equal to the
   * item's own when nothing was filled.
   */
  kind?: HomeSendKind | null;
  extracted?: HomeSendExtraction | null;
  /** A school notice placed with every child at its school (two or more), each recorded Checking. */
  everyone?: IntakePerson[] | null;
  /** "Why?" for each gap memory filled, in the household's words, and which fields. */
  filled?: { why: string[]; fields: string[] } | null;
};

/** A document worth a plan: one that proposes more than one record (DDU 2.0 §20). */
export function wantsPlan(understanding: IntakeUnderstanding | null): boolean {
  return (understanding?.document?.records.length ?? 0) >= 2;
}

/**
 * The plan for a stored reading, built on the member's own client from what
 * is on record right now — the same function the apply step runs again
 * before writing anything, so what was shown is what is applied.
 */
export async function planFor(
  supabase: SupabaseClient,
  membership: HouseholdMembership,
  item: { understanding: IntakeUnderstanding | null; createdAt?: string | null; rawText?: string | null },
  options: { answers?: Record<string, string>; people?: HouseholdContextItem[]; edit?: (records: DocumentReading["records"]) => DocumentReading["records"] } = {},
): Promise<DocumentPlan | null> {
  const reading = item.understanding?.document;
  if (!reading || reading.records.length === 0) return null;
  const [people, context] = await Promise.all([
    options.people ? Promise.resolve(options.people) : householdPeople(supabase, membership).catch(() => []),
    readPlanContext(supabase, membership.household.id),
  ]);
  const records = options.edit ? options.edit(reading.records) : reading.records;
  return buildDocumentPlan({ ...reading, records }, context, {
    householdId: membership.household.id,
    timezone: membership.household.timezone,
    viewerMemberId: membership.memberId,
    people,
    receivedAt: item.createdAt ?? null,
    answers: options.answers,
    sourceText: item.rawText ?? null,
  });
}

/**
 * The household's own autonomy setting for the outcome a kind belongs to
 * (§12), read from its responsibilities — the same row the Manage Household
 * screen writes. Anything unconfigured, or unreadable, is "prepare": a person looks first.
 */
async function autonomyFor(supabase: SupabaseClient, householdId: string, kind: HomeSendKind): Promise<AutonomyMode> {
  const outcome = AUTO_APPLY_OUTCOMES[kind];
  if (!outcome) return "prepare";
  const rows = await listResponsibilities(supabase, householdId).catch(() => []);
  return rows.find((row) => row.outcomeKey === outcome.outcomeKey)?.aiMode === "execute" ? "execute" : "prepare";
}

/** Whether the item a HomeSend grocery would go onto (`trackedGrocery`) is on the shopping list now. Unreadable is no: it waits. */
async function onTheList(supabase: SupabaseClient, householdId: string, title: string): Promise<boolean> {
  const groceries = await listGroceries(supabase, householdId).catch(() => null);
  const tracked = groceries ? trackedGrocery(title.trim(), groceries) : null;
  return Boolean(tracked?.toBuy && tracked.toBuy.quantity > 0);
}

async function householdPeople(supabase: SupabaseClient, membership: HouseholdMembership): Promise<HouseholdContextItem[]> {
  const view = buildPersonalView(membership);
  const snapshot = await loadHouseholdContext(
    supabase,
    {
      householdId: membership.household.id,
      householdName: membership.household.name,
      timezone: membership.household.timezone,
      now: new Date(),
      viewer: { memberId: membership.memberId, permissions: view.permissions, tone: view.tone, guardianOf: [] },
    },
    // People only: resolution needs the household's members, nothing else.
    { domains: [] },
  );
  return snapshot.items.filter((item) => item.entityType === "member");
}

/**
 * Everything the memory resolver reads, in one wave: the household's people,
 * bills, school (classes, timetables), places and groceries as this member
 * may see them, its learned rules (every kind), and what this sender's
 * earlier items became. Any part unreadable is simply missing: nothing is
 * filled from it, and the item is asked about as before.
 */
async function householdMemory(supabase: SupabaseClient, membership: HouseholdMembership, sender: string | null, itemId: string | undefined) {
  const view = buildPersonalView(membership);
  const [items, rules, history] = await Promise.all([
    loadHouseholdContext(
      supabase,
      {
        householdId: membership.household.id,
        householdName: membership.household.name,
        timezone: membership.household.timezone,
        now: new Date(),
        viewer: { memberId: membership.memberId, permissions: view.permissions, tone: view.tone, guardianOf: [] },
      },
      { domains: ["bills", "school", "places", "groceries"] },
    )
      .then((snapshot) => snapshot.items)
      .catch(() => [] as HouseholdContextItem[]),
    listHouseholdRules(supabase, membership.household.id).catch(() => []),
    readSenderHistory(supabase, membership.household.id, sender, { exceptItemId: itemId ?? null }),
  ]);
  return { items, rules, history, people: items.filter((entry) => entry.entityType === "member") };
}

export async function prepareReview(
  supabase: SupabaseClient,
  membership: HouseholdMembership,
  item: {
    /** The item itself, so a receipt is never matched against its own recording. */
    id?: string;
    classifiedKind: HomeSendKind | null;
    extracted: HomeSendExtraction | null;
    understanding: IntakeUnderstanding | null;
    createdAt?: string | null;
    /** Null for an email: nobody in the household was acting when it arrived. */
    createdByMemberId: string | null;
    /** An email's From, for what HomeSend learned about this sender (14-066). */
    senderAddress?: string | null;
    /** The words it came with, where a school may be named (14-066). */
    rawText?: string | null;
  },
): Promise<ReviewPreparation> {
  // Knowing instead of asking (2026-11-20): every gap the household's own records settle is filled first, for every kind.
  const sender = item.senderAddress ?? item.understanding?.provenance.sender ?? null;
  // "Who may file health records for others" (the owner, 2026-11-20) starts in the same wave; only a health document needs it.
  const filersRead = item.classifiedKind === "health_document" ? loadHealthFilers(supabase, membership.household.id) : Promise.resolve([] as string[]);
  const [memory, filers] = await Promise.all([householdMemory(supabase, membership, sender, item.id), filersRead]);
  const text = [item.extracted?.title, item.extracted?.notes, item.extracted?.subject, item.extracted?.summary, item.understanding?.contentSummary, item.rawText].filter((part): part is string => typeof part === "string").join("\n");
  // The household's model decides a blank payee or place first, from names on record; the rules otherwise (plan "AI for every decision", S6).
  const filled = await fillWithJudge(
    { kind: item.classifiedKind, extracted: item.extracted, items: memory.items, rules: memory.rules, sender, text, history: memory.history, receivedAt: item.createdAt ?? new Date().toISOString() },
    () => judgeForIntake(supabase, membership.household.id),
  );
  const kind = filled.kind;
  const extracted = filled.extracted;
  const known = { kind, extracted, filled: filled.why.length > 0 ? { why: filled.why, fields: [...filled.fields] } : null };
  let fromHistory = filled.checking;
  const confirm = (
    subject: SubjectResolution | null,
    reconciliation: HomeSendReconciliation | null,
    understanding: IntakeUnderstanding | null,
    autonomy: AutonomyMode,
    autoAddPercent?: number,
    onShoppingList?: boolean,
    directAdd: DirectAdd = NO_DIRECT_ADD,
    duplicate = false,
    recordFirst: { approvalScope: ApprovalScope; trustedSender: boolean } = { approvalScope: CAREFUL_RECORD_FIRST.approvalScope, trustedSender: false },
  ) =>
    decideConfirmation({ kind, extracted, understanding, reconciliation, subject, memberInitiated: item.createdByMemberId !== null, autonomy, autoAddPercent, onShoppingList, directAdd, duplicate, filledFromHistory: fromHistory, ...recordFirst });
  // Decision 5: an email is kept only from a sender on the household's
  // allowlist (one an Admin added, or one someone answered "Trust" about),
  // so on "Ask once" a kept email flows like a member's own item.
  const recordFirstFor = (settings: Awaited<ReturnType<typeof loadRecordFirst>>) => ({
    approvalScope: settings.approvalScope,
    trustedSender: item.createdByMemberId === null && settings.outsideSenders === "ask_once",
  });
  // A bill, receipt or health document may be added on its own only when the
  // Admin's matching "add directly" setting is on (the owner, 2026-10-26); off, or unreadable, it waits.
  const area = directAddAreaOf(kind);
  // A receipt is matched line by line on its own confirm form (09-009): it is
  // for nobody in particular and never a second copy of a record.
  if (kind === "receipt" && extracted?.title) {
    const settings = await loadRecordFirst(supabase, membership.household.id);
    const directAdd = settings.directAdd;
    if (!directAdd.money) return { ...known, subject: null, reconciliation: null, understanding: item.understanding, confirmation: confirm(null, null, item.understanding, "prepare") };
    // The same shop, day and total as one already recorded is a duplicate, by the receipt's own check.
    const read = extracted;
    const [autonomy, autoAddPercent, duplicate] = await Promise.all([
      autonomyFor(supabase, membership.household.id, kind),
      loadAutomationBar(supabase, membership.household.id, kind).then((bar) => bar.percent),
      listRecordedReceipts(supabase, membership.household.id)
        .then((recorded) => duplicateReceipt({ id: item.id ?? "", merchant: read.merchant ?? null, purchasedOn: read.documentDate ?? null, total: read.amount ?? null }, recorded) !== null)
        // What is on record couldn't be read: treated as a duplicate, so a person looks first.
        .catch(() => true),
    ]);
    return { ...known, subject: null, reconciliation: null, understanding: item.understanding, confirmation: confirm(null, null, item.understanding, autonomy, autoAddPercent, false, directAdd, duplicate, recordFirstFor(settings)) };
  }
  if (!kind || kind === "unknown" || kind === "receipt" || !extracted?.title) {
    return { ...known, subject: null, reconciliation: null, understanding: item.understanding, confirmation: confirm(null, null, item.understanding, "prepare") };
  }

  // Who it is for may come from what the household told HomeSend before (14-066, 14-069 rules), read in the wave above.
  const people = memory.people;
  const healthFiler = mayFileForOthers(filers, { memberId: membership.memberId, memberType: membership.memberType });
  const resolved = item.understanding
    ? resolveIntakePeople(item.understanding, people, { viewerMemberId: membership.memberId })
    : null;
  // Asked "who is this for"? First, what the content's school, this sender's history or the one child at school settles.
  const resolution = resolved
    ? {
        ...resolved,
        subject: fillSubject(kind, resolved.subject, { items: memory.items, rules: memory.rules, sender, text, history: memory.history, healthFiler }),
      }
    : null;
  // Placed with every child at its school: recorded for each, Checking.
  const everyone = resolution && "everyone" in resolution.subject && resolution.subject.everyone ? resolution.subject.everyone : null;
  if (everyone) fromHistory = true;
  const subjectWhy = resolution && "why" in resolution.subject && resolution.subject.why ? resolution.subject.why : null;
  const memoryFilled = subjectWhy ? { why: [...filled.why, subjectWhy], fields: [...filled.fields, "person"] } : known.filled;
  const understanding = item.understanding && resolution ? { ...item.understanding, references: resolution.references } : item.understanding;
  const memberNames = new Map(people.map((person) => [person.entityId, String(person.attributes.displayName)]));

  // Strict: if what is on record could not be read, nothing may apply on its
  // own (§12) — the item is prepared for a person instead.
  let checked = true;
  const reconciliation = await reconcileHomeSend(
    supabase,
    membership.household.id,
    {
      kind,
      title: extracted.title,
      // What was read, never what history filled: a usual amount or day must never move or change a record on file.
      date: item.extracted?.dueDate ?? item.extracted?.documentDate ?? null,
      amount: item.extracted?.amount ?? null,
      payee: extracted.payee,
      subjectMemberId: resolution?.subject.selected?.memberId ?? null,
      capturedAt: item.createdAt ?? new Date().toISOString(),
      change: extracted.change ?? item.understanding?.change ?? "new",
    },
    { timezone: membership.household.timezone, memberNames, strict: true },
  ).catch(() => {
    checked = false;
    return null;
  });

  // Who it is for: what the content said, or else whose record it matched.
  // A health document for someone other than its sender or a child: filed on its own only for a sender an Admin allowed (the owner, 2026-11-20).
  const subject = resolution ? gateHealthSubject(kind, adoptMatchedSubject(kind, resolution.subject, reconciliation?.existing.subjectMemberId, people), { memberId: membership.memberId, memberType: membership.memberType }, healthFiler) : null;
  // The outcome's autonomy, the household's bar and its "add directly" settings (`auto-add.ts`), read together.
  // A grocery it matched may be on the shopping list now: with an amount, that is a top-up, not a duplicate (I-27).
  const listedCheck = kind === "grocery_item" && reconciliation?.proposal.type === "duplicate";
  const [autonomy, autoAddPercent, onShoppingList, settings] = checked
    ? await Promise.all([
        autonomyFor(supabase, membership.household.id, kind),
        // Each kind's bar: the Admin's, or the household's own accuracy for this kind (HomeBrain knows).
        AUTO_APPLY_OUTCOMES[kind] ? loadAutomationBar(supabase, membership.household.id, kind).then((bar) => bar.percent) : undefined,
        listedCheck ? onTheList(supabase, membership.household.id, extracted.title) : false,
        loadRecordFirst(supabase, membership.household.id),
      ])
    : (["prepare", undefined, false, null] as const);
  const directAdd = area && settings ? settings.directAdd : NO_DIRECT_ADD;
  // A document with several records is reviewed as a plan (DDU 2.0), and
  // never applied on its own: every record in it waits for a person.
  const plan = wantsPlan(understanding) ? await planFor(supabase, membership, { understanding, createdAt: item.createdAt, rawText: item.rawText }, { people }).catch(() => null) : null;
  const confirmation = plan
    ? { mode: "prepare" as const, reason: "A document with several things in it waits for you to check each one.", question: null }
    : confirm(subject, reconciliation, understanding, autonomy, autoAddPercent, onShoppingList, directAdd, false, settings ? recordFirstFor(settings) : undefined);
  return { ...known, filled: memoryFilled, everyone, subject, reconciliation, understanding, confirmation, plan };
}
