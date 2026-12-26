import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "../api/errors";
import type { HomeAssessment } from "../home/assessment";
import { householdDay } from "../home/household-day";
import type {
  ExistingObligationImport,
  ImportedObligation,
  ObligationSyncPlan,
} from "./email-connector";
import {
  assessObligation,
  detectAnomaly,
  type Obligation,
  type ObligationKind,
  type ObligationStatus,
  nextDueDate,
} from "./payments";
import { invalidatesContext } from "../context/invalidation";
import { nextOpenDueDate, type GivenPeriod } from "./periods";
import { applyPayment, isPartRow, remainingMinor, type PaidWith, type PaymentPart } from "./part-payment";

/**
 * Reading bills and preparing payments (module 11).
 *
 * `prepareIntent` records what somebody is about to approve and stops. It does
 * not reach a provider, and there is no code path here that does — no payment
 * provider is configured, and per CLAUDE.md none will be considered live until
 * credentials, authentication, contract behaviour and integration tests exist.
 */

type Row = Record<string, unknown>;

const OBLIGATION_COLUMNS = "id, name, kind, payee, amount_minor, currency, due_on, due_day, recurrence, bill_type, responsible_member_id, status, requires_review, updated_at";
/** Every list has a bound (CLAUDE.md performance); far above any household's bills. */
const OBLIGATION_LIMIT = 500;

/** Soonest due first, those with no due date last. */
export async function listObligations(
  supabase: SupabaseClient,
  householdId: string,
  options: { id?: string; dueFrom?: string; dueTo?: string } = {},
): Promise<Obligation[]> {
  const read = async (openOnly: boolean): Promise<Row[]> => {
    let query = supabase
      .from("obligations")
      .select(OBLIGATION_COLUMNS)
      .eq("household_id", householdId)
      // Newest first, so what the bound leaves out is the oldest, never this month's bill (HOME-60).
      .order("due_on", { ascending: false, nullsFirst: true })
      .limit(OBLIGATION_LIMIT);
    // One row by id: a write path reading back the bill it changes, not the whole history.
    if (options.id) query = query.eq("id", options.id);
    // A near-term window (ISO days) for a caller that shows only those days; without one, every bill.
    if (options.dueFrom) query = query.gte("due_on", options.dueFrom);
    if (options.dueTo) query = query.lte("due_on", options.dueTo);
    if (openOnly) query = query.in("status", OPEN_STATUSES);
    const { data, error } = await query;
    if (error) throw new Error(`listObligations failed: ${error.code ?? "unknown"}`);
    return (data ?? []) as Row[];
  };

  let rows = await read(false);
  if (rows.length >= OBLIGATION_LIMIT) {
    // Past the bound, a bill still open from long ago is kept: only settled ones may fall away.
    const seen = new Set(rows.map((row) => row.id));
    rows = [...rows, ...(await read(true)).filter((row) => !seen.has(row.id))];
  }
  const day = (row: Row) => (row.due_on as string | null) ?? "9999-12-31";
  rows = [...rows].sort((a, b) => day(a).localeCompare(day(b)));

  return rows.map((row) => ({
    id: row.id as string,
    name: row.name as string,
    kind: row.kind as ObligationKind,
    payee: (row.payee as string | null) ?? null,
    amountMinor: row.amount_minor === null ? null : Number(row.amount_minor),
    currency: (row.currency as string | null) ?? null,
    dueOn: (row.due_on as string | null) ?? null,
    dueDay: dueDayOf(row),
    recurrence: (row.recurrence as Obligation["recurrence"]) ?? null,
    billType: (row.bill_type as string | null) ?? null,
    responsibleMemberId: (row.responsible_member_id as string | null) ?? null,
    status: row.status as ObligationStatus,
    requiresReview: row.requires_review as boolean,
    updatedAt: (row.updated_at as string | null) ?? null,
  }));
}

const OPEN_STATUSES = ["expected", "received", "scheduled", "overdue"];

/** The day of the month a bill falls on (31), kept while a shorter month has it on the 28th or 30th (HOME-57). */
export function dueDayOf(row: { due_day?: unknown }): number | null {
  return typeof row.due_day === "number" ? row.due_day : null;
}

export type CreateObligationInput = {
  householdId: string;
  name: string;
  kind: ObligationKind;
  payee?: string | null;
  amountMinor?: number | null;
  currency?: string | null;
  dueOn?: string | null;
  recurrence?: "monthly" | "quarterly" | "yearly" | "one_off" | null;
  responsibleMemberId?: string | null;
  /** Which typical bill it is (`bill-catalog.ts`), or null for "something else". */
  billType?: string | null;
  /** What was sent, for a bill HomeSend adds: the same one can't be added twice (`homesend/sent-bill.ts`). */
  sentKey?: string | null;
};

/** The same sent bill is already on record: two copies arrived together (11-017). */
export class SentBillExistsError extends Error {
  constructor() {
    super("That bill was already added from another copy of it.");
    this.name = "SentBillExistsError";
  }
}

/**
 * A bill typed in by hand — "member_stated", the table's own default source,
 * same standing as the email connector's "imported" or a provider's own feed.
 */
async function createObligationImpl(
  supabase: SupabaseClient,
  input: CreateObligationInput,
): Promise<{ id: string }> {
  const { data, error } = await supabase
    .from("obligations")
    .insert({
      household_id: input.householdId,
      name: input.name,
      kind: input.kind,
      payee: input.payee ?? null,
      amount_minor: input.amountMinor ?? null,
      // A currency goes with an amount, never alone (obligations_amount_has_currency).
      currency: input.amountMinor == null ? null : input.currency ?? null,
      due_on: input.dueOn ?? null,
      recurrence: input.recurrence ?? null,
      responsible_member_id: input.responsibleMemberId ?? null,
      bill_type: input.billType ?? null,
      status: "received",
      ...(input.sentKey ? { sent_key: input.sentKey } : {}),
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23505" && input.sentKey) throw new SentBillExistsError();
    if (error.code === "42501")
      throw ApiError.forbidden(
        "Only a household administrator can add a bill.",
      );
    if (error.code === "23503")
      throw ApiError.badRequest("That member is not part of this household.");
    throw new Error(`createObligation failed: ${error.code ?? "unknown"}`);
  }

  return { id: (data as Row).id as string };
}

/**
 * A write the database's own rules refuse changes no row and gives no error,
 * so "no error" alone said "done" to a person whose change never happened
 * (HOME-56). No row changed is refused in words instead.
 */
export function requireChanged(rows: unknown, message: string): void {
  if (!Array.isArray(rows) || rows.length === 0) throw ApiError.forbidden(message);
}

export type UpdateObligationInput = {
  id: string;
  householdId: string;
  name?: string;
  kind?: ObligationKind;
  payee?: string | null;
  amountMinor?: number | null;
  currency?: string | null;
  dueOn?: string | null;
  recurrence?: "monthly" | "quarterly" | "yearly" | "one_off" | null;
  responsibleMemberId?: string | null;
  billType?: string | null;
};

/** Changing what a hand-typed bill says — the other half of `createObligation` (CLAUDE.md's "every entity can be added, updated and removed"). */
async function updateObligationImpl(
  supabase: SupabaseClient,
  input: UpdateObligationInput,
): Promise<void> {
  const patch: Row = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.kind !== undefined) patch.kind = input.kind;
  if (input.payee !== undefined) patch.payee = input.payee;
  if (input.amountMinor !== undefined) patch.amount_minor = input.amountMinor;
  if (input.currency !== undefined) patch.currency = input.currency;
  // A bill without an amount has no currency either (obligations_amount_has_currency).
  if (input.amountMinor === null) patch.currency = null;
  if (input.dueOn !== undefined) patch.due_on = input.dueOn;
  if (input.recurrence !== undefined) patch.recurrence = input.recurrence;
  if (input.responsibleMemberId !== undefined) patch.responsible_member_id = input.responsibleMemberId;
  if (input.billType !== undefined) patch.bill_type = input.billType;

  const { data, error } = await supabase
    .from("obligations")
    .update(patch)
    .eq("id", input.id)
    .eq("household_id", input.householdId)
    .select("id");

  if (error) {
    if (error.code === "42501")
      throw ApiError.forbidden(
        "Only a household administrator can change a bill.",
      );
    throw new Error(`updateObligation failed: ${error.code ?? "unknown"}`);
  }
  requireChanged(data, "Only a household administrator can change a bill.");
}

/**
 * Standing down a bill that should not be tracked any more — a status flip,
 * never a hard delete (CLAUDE.md principle 12): its payment/transaction
 * history stays intact and explained rather than orphaned.
 */
async function cancelObligationImpl(
  supabase: SupabaseClient,
  input: { id: string; householdId: string },
): Promise<void> {
  const { data, error } = await supabase
    .from("obligations")
    .update({ status: "cancelled" })
    .eq("id", input.id)
    .eq("household_id", input.householdId)
    .select("id");

  if (error) {
    if (error.code === "42501")
      throw ApiError.forbidden(
        "Only a household administrator can cancel a bill.",
      );
    throw new Error(`cancelObligation failed: ${error.code ?? "unknown"}`);
  }
  requireChanged(data, "Only a household administrator can cancel a bill.");
}

/**
 * Puts a cancelled bill back the way it was — HomeSend's undo of a
 * cancellation it made (Wave 3 §10). Only ever from `cancelled`.
 */
async function restoreObligationImpl(
  supabase: SupabaseClient,
  input: { id: string; householdId: string; status: string },
): Promise<void> {
  const { data, error } = await supabase
    .from("obligations")
    .update({ status: input.status })
    .eq("id", input.id)
    .eq("household_id", input.householdId)
    .eq("status", "cancelled")
    .select("id");

  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("Only a household administrator can change a bill.");
    throw new Error(`restoreObligation failed: ${error.code ?? "unknown"}`);
  }
  requireChanged(data, "That bill isn't cancelled any more, or only a household administrator can change it.");
}

/** Intents that are approved or in flight, so a settled bill stays quiet. */
async function arrangedObligationIds(
  supabase: SupabaseClient,
  householdId: string,
): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("payment_intents")
    .select("obligation_id, status")
    .eq("household_id", householdId)
    .in("status", ["approved", "executing", "succeeded"]);

  if (error)
    throw new Error(`arrangedObligationIds failed: ${error.code ?? "unknown"}`);
  return new Set((data ?? []).map((row: Row) => row.obligation_id as string));
}

export type FinanceAgenda = {
  bills: HomeAssessment[];
  anomalies: HomeAssessment[];
  checked: number;
};

export async function financeAgenda(
  supabase: SupabaseClient,
  householdId: string,
  /** `obligations`: the whole `listObligations` read, when a screen already has it. */
  options: { now?: Date; obligations?: Obligation[] } = {},
): Promise<FinanceAgenda> {
  const now = options.now ?? new Date();

  const [obligations, arranged, anomalyRows] = await Promise.all([
    options.obligations ?? listObligations(supabase, householdId),
    arrangedObligationIds(supabase, householdId),
    supabase
      .from("spend_anomalies")
      .select(
        "id, obligation_id, amount_minor, currency, baseline_minor, baseline_label, ratio",
      )
      .eq("household_id", householdId)
      .eq("status", "open"),
  ]);

  const today = householdDay(now);
  const byId = new Map(
    obligations.map((obligation) => [obligation.id, obligation]),
  );

  const anomalies: HomeAssessment[] = (
    (anomalyRows.data as Row[] | null) ?? []
  ).map((row) => {
    const obligation = byId.get(row.obligation_id as string);
    return {
      subjectKey: `anomaly.${row.id as string}`,
      title: obligation?.name ?? "A bill",
      status: "at_risk" as const,
      riskLevel: "medium" as const,
      notable: true,
      // The comparison travels with the finding: an anomaly a household cannot
      // check is an accusation rather than a question.
      reason: `${Number(row.ratio)}× the ${row.baseline_label as string}.`,
      action: { action: "review_bill", target: row.id as string },
      dueOn: obligation?.dueOn ?? null,
    };
  });

  return {
    bills: obligations
      .map((obligation) =>
        assessObligation(obligation, {
          now: today,
          hasApprovedIntent: arranged.has(obligation.id),
        }),
      )
      .filter((assessment) => assessment.notable),
    anomalies,
    checked: obligations.length,
  };
}

/**
 * Records a bill's amount for a period and raises an anomaly if it is unusual.
 *
 * The anomaly is written as a review, never as a block: the payment path is
 * untouched by it, which is what the acceptance criterion requires.
 */
async function recordAmountImpl(
  supabase: SupabaseClient,
  input: {
    householdId: string;
    obligationId: string;
    periodLabel: string;
    amountMinor: number;
    currency: string;
    /** When the household actually paid it — distinct from the period it covers. */
    paidOn?: string | null;
    /** Who it was paid to, when the household says; null falls back to the bill's payee. */
    payee?: string | null;
    /** What kind of payment it was, in the household's words; null falls back to the bill's kind. */
    kind?: string | null;
    /** Whose payment it was to make; null falls back to the bill's responsible member. */
    ownerMemberId?: string | null;
    /** How it was paid (11-019). */
    paidWith?: PaidWith | null;
    /** The month's whole bill while only part is paid; null once paid in full (11-019). */
    dueMinor?: number | null;
    parts?: PaymentPart[];
  },
): Promise<{ anomaly: boolean }> {
  const base = {
    household_id: input.householdId,
    obligation_id: input.obligationId,
    period_label: input.periodLabel,
    amount_minor: input.amountMinor,
    currency: input.currency,
    paid_on: input.paidOn ?? null,
    payee: input.payee ?? null,
    kind: input.kind ?? null,
    owner_member_id: input.ownerMemberId ?? null,
  };
  // The 11-019 columns go only when this write is about them, so every other
  // caller writes exactly what it did before.
  const extra: Record<string, unknown> = {};
  if (input.paidWith !== undefined) extra.paid_with = input.paidWith;
  if (input.dueMinor !== undefined) extra.due_minor = input.dueMinor;
  if (input.parts !== undefined) extra.parts = input.parts;
  let { error } = await supabase.from("obligation_history").upsert({ ...base, ...extra }, { onConflict: "obligation_id,period_label" });
  // Before the 11-019 migration those columns are missing: a full payment is
  // still recorded without them; a part payment can't be, so it says so.
  if (error && Object.keys(extra).length > 0 && (error.code === "PGRST204" || error.code === "42703")) {
    if (input.dueMinor !== null && input.dueMinor !== undefined) throw ApiError.badRequest("Part payments aren't switched on yet. Mark it paid in full for now.");
    ({ error } = await supabase.from("obligation_history").upsert(base, { onConflict: "obligation_id,period_label" }));
  }

  if (error) {
    if (error.code === "42501")
      throw ApiError.forbidden("You cannot record amounts for this household.");
    throw new Error(`recordAmount failed: ${error.code ?? "unknown"}`);
  }

  const { data: history, error: historyError } = await supabase
    .from("obligation_history")
    .select("period_label, amount_minor")
    .eq("obligation_id", input.obligationId)
    .neq("period_label", input.periodLabel);

  if (historyError)
    throw new Error(`recordAmount failed: ${historyError.code ?? "unknown"}`);
  // Part of a month's bill isn't an unusual amount: the anomaly waits for the whole.
  if (input.dueMinor !== null && input.dueMinor !== undefined) return { anomaly: false };

  const anomaly = detectAnomaly({
    amountMinor: input.amountMinor,
    currency: input.currency,
    history: (history ?? []).map((row: Row) => ({
      periodLabel: row.period_label as string,
      amountMinor: Number(row.amount_minor),
    })),
  });

  if (!anomaly) return { anomaly: false };

  await supabase.from("spend_anomalies").upsert(
    {
      household_id: input.householdId,
      obligation_id: input.obligationId,
      amount_minor: anomaly.amountMinor,
      currency: anomaly.currency,
      baseline_minor: anomaly.baselineMinor,
      baseline_label: anomaly.baselineLabel,
      ratio: anomaly.ratio,
      status: "open",
    },
    { onConflict: "obligation_id,baseline_label,amount_minor" },
  );

  return { anomaly: true };
}

/** Payments on record of exactly this amount between two days: whether a message is about one already recorded. */
export async function listPaymentsOf(
  supabase: SupabaseClient,
  input: { householdId: string; amountMinor: number; currency: string; from: string; to: string },
): Promise<{ obligationId: string; payee: string | null; paidOn: string }[]> {
  const { data, error } = await supabase
    .from("obligation_history")
    .select("obligation_id, payee, paid_on")
    .eq("household_id", input.householdId)
    .eq("amount_minor", input.amountMinor)
    .eq("currency", input.currency)
    .gte("paid_on", input.from)
    .lte("paid_on", input.to)
    .limit(50);
  if (error) throw new Error(`listPaymentsOf failed: ${error.code ?? "unknown"}`);
  return ((data ?? []) as Row[]).map((row) => ({ obligationId: row.obligation_id as string, payee: (row.payee as string | null) ?? null, paidOn: row.paid_on as string }));
}

/**
 * "Mark as paid" (story 23-005): the household says this bill is settled.
 *
 * The payment is kept in the bill's history when its amount is known, and a
 * recurring bill moves on to its next due date rather than being closed —
 * next month's electricity bill is the same bill, not a new one to re-enter.
 * A one-off bill is marked paid. Either way, the reminder about it resolves
 * on its own, because its source no longer needs anyone.
 */
async function markObligationPaidImpl(
  supabase: SupabaseClient,
  input: {
    householdId: string;
    obligationId: string;
    paidOn: string;
    /** What was paid, when the person says; otherwise the bill's own amount. */
    amountMinor?: number | null;
    currency?: string | null;
    /** Who paid, when the person says; otherwise whoever handles the bill. */
    paidByMemberId?: string | null;
    /** How it was paid (UPI, card, cash, bank transfer), when the person says (11-019). */
    paidWith?: PaidWith | null;
    /** "Part of it" (11-019): the rest stays due on the bill. */
    part?: boolean;
  },
): Promise<PaidBill> {
  const { data, error } = await supabase
    .from("obligations")
    .select("id, status, due_on, due_day, recurrence, amount_minor, currency, payee, kind, responsible_member_id")
    .eq("id", input.obligationId)
    .eq("household_id", input.householdId)
    .maybeSingle();
  if (error) throw new Error(`markObligationPaid failed: ${error.code ?? "unknown"}`);
  if (!data) throw ApiError.notFound("That bill is no longer here.");
  const bill = data as Row;
  if (!["expected", "received", "scheduled", "overdue"].includes(bill.status as string)) {
    throw ApiError.badRequest("That bill is already settled.");
  }

  const dueOn = (bill.due_on as string | null) ?? null;
  const periodLabel = (dueOn ?? input.paidOn).slice(0, 7);
  // What this month already has: a part paid earlier counts towards it (11-019).
  // `*` so this read works before and after the 11-019 columns exist.
  const { data: monthRow } = await supabase
    .from("obligation_history")
    .select("*")
    .eq("obligation_id", input.obligationId)
    .eq("period_label", periodLabel)
    .maybeSingle();
  const existing = (monthRow as Row | null) ?? null;
  const recurrence = (bill.recurrence as string | null) ?? null;
  const repeats = Boolean(recurrence) && recurrence !== "one_off";
  // With no due date the bill stays open once paid: a second payment in the same month would replace the first on record.
  if (!dueOn && repeats && existing && !isPartRow(existing as never)) throw ApiError.badRequest("That bill is already marked paid for this month. Give it a due date to record another.");
  const partBefore = isPartRow(existing as never) ? (existing as Row) : null;
  const billAmount = bill.amount_minor === null ? null : Number(bill.amount_minor);
  // Unsaid, the amount is what is left of the bill, never the whole again.
  const amountMinor = input.amountMinor ?? remainingMinor(billAmount, partBefore as never);
  const currency = input.currency ?? ((bill.currency as string | null) ?? (partBefore?.currency as string | null) ?? null);
  if (input.part && (amountMinor === null || amountMinor <= 0)) throw ApiError.badRequest("Say how much of it was paid.");
  const payer = input.paidByMemberId ?? (bill.responsible_member_id as string | null) ?? null;
  let applied: ReturnType<typeof applyPayment> | null = null;
  if (amountMinor !== null && currency) {
    try {
      applied = applyPayment(partBefore as never, { amountMinor, billAmountMinor: billAmount, part: Boolean(input.part), paidOn: input.paidOn, paidWith: input.paidWith ?? null, memberId: payer });
    } catch {
      throw ApiError.badRequest("A part payment needs the bill's amount first.");
    }
    const touchesParts = Boolean(input.part) || partBefore !== null;
    await recordAmountImpl(supabase, {
      householdId: input.householdId,
      obligationId: input.obligationId,
      periodLabel,
      amountMinor: applied.amountMinor,
      currency,
      paidOn: input.paidOn,
      payee: (bill.payee as string | null) ?? null,
      kind: (bill.kind as string | null) ?? null,
      ownerMemberId: payer,
      ...(input.paidWith !== undefined ? { paidWith: input.paidWith } : {}),
      ...(touchesParts ? { dueMinor: applied.dueMinor, parts: applied.parts } : {}),
    });
  } else if (input.part) {
    throw ApiError.badRequest("A part payment needs the bill's amount first.");
  }
  // Only part of it: the bill stays as it is, with the rest still due.
  if (applied && !applied.settled) {
    return {
      nextDueOn: null,
      periodLabel,
      recorded: true,
      partial: { paidMinor: applied.amountMinor, leftMinor: (applied.dueMinor ?? 0) - applied.amountMinor },
      previousRow: partBefore ? historySnapshot(partBefore) : null,
      previous: { dueOn, status: bill.status as string, amountMinor: billAmount, currency: (bill.currency as string | null) ?? null },
    };
  }

  // A recurring bill moves on to its next period not already paid ahead, and
  // takes the amount someone gave for that period, if anyone did (11-010).
  let nextDueOn: string | null = null;
  let nextAmount: { amountMinor: number; currency: string } | null = null;
  if (dueOn && repeats) {
    const [{ data: paidRows }, { data: givenRows }, { data: skipRows }] = await Promise.all([
      // `*`: a month paid only in part is not paid ahead (11-019).
      supabase.from("obligation_history").select("*").eq("obligation_id", input.obligationId).gte("period_label", periodLabel).limit(40),
      supabase.from("obligation_periods").select("period_label, amount_minor, currency").eq("obligation_id", input.obligationId).limit(40),
      // Months an Admin skipped (11-022) are passed over too; none before that migration.
      supabase.from("obligation_skips").select("period_label").eq("obligation_id", input.obligationId).gte("period_label", periodLabel).limit(40),
    ]);
    nextDueOn = nextOpenDueDate(dueOn, recurrence, new Set([...((paidRows ?? []) as Row[]).filter((row) => !isPartRow(row as never)).map((row) => row.period_label as string), ...((skipRows ?? []) as Row[]).map((row) => row.period_label as string)]), dueDayOf(bill));
    const given = nextDueOn ? ((givenRows ?? []) as Row[]).find((row) => row.period_label === nextDueOn!.slice(0, 7)) : undefined;
    if (given) nextAmount = { amountMinor: Number(given.amount_minor), currency: given.currency as string };
  }
  // One that repeats with no due date has no next day to move to, but it still
  // comes again: it stays open, its amount not in yet, rather than settled for good (HOME-58).
  const staysOpen = !dueOn && repeats;
  const { data: moved, error: updateError } = await supabase
    .from("obligations")
    .update(
      nextDueOn
        ? {
            due_on: nextDueOn,
            status: "expected",
            // Next period's amount is what was given for it, else not in yet — never last month's carried over.
            // With no amount there is no currency either (obligations_amount_has_currency): carrying the
            // currency alone made every recurring bill with an amount fail to be marked paid.
            amount_minor: nextAmount?.amountMinor ?? null,
            currency: nextAmount?.currency ?? null,
          }
        : staysOpen
          ? { status: "expected", amount_minor: null, currency: null }
          : { status: "paid" },
    )
    .eq("id", input.obligationId)
    .eq("household_id", input.householdId)
    .select("id");
  if (updateError) {
    if (updateError.code === "42501") throw ApiError.forbidden("Only a household administrator can mark a bill paid.");
    throw new Error(`markObligationPaid failed: ${updateError.code ?? "unknown"}`);
  }
  requireChanged(moved, "Only a household administrator can mark a bill paid.");
  if (nextAmount && nextDueOn) {
    await supabase.from("obligation_periods").delete().eq("obligation_id", input.obligationId).eq("period_label", nextDueOn.slice(0, 7));
  }
  return {
    nextDueOn,
    periodLabel,
    recorded: amountMinor !== null && Boolean(currency),
    tookAhead: nextAmount && nextDueOn ? { periodLabel: nextDueOn.slice(0, 7), ...nextAmount } : null,
    previousRow: partBefore ? historySnapshot(partBefore) : null,
    previous: {
      dueOn,
      status: bill.status as string,
      amountMinor: bill.amount_minor === null ? null : Number(bill.amount_minor),
      currency: (bill.currency as string | null) ?? null,
    },
  };
}

/** What marking a bill paid changed, kept so it can be taken back ("undo"). */
export type PaidBill = {
  nextDueOn: string | null;
  periodLabel: string;
  /** Whether a history row was written for the period (only when an amount was known). */
  recorded: boolean;
  /** The amount given ahead that the next period took, so an undo can give it back. */
  tookAhead?: { periodLabel: string; amountMinor: number; currency: string } | null;
  previous: { dueOn: string | null; status: string; amountMinor: number | null; currency: string | null };
  /** Set when only part was paid (11-019): the bill itself was left as it was. */
  partial?: { paidMinor: number; leftMinor: number } | null;
  /** The month's part-paid row before this payment, so an undo puts it back rather than removing it. */
  previousRow?: HistorySnapshot | null;
};

export type HistorySnapshot = { amountMinor: number; currency: string; dueMinor: number; parts: PaymentPart[]; paidOn: string | null; paidWith: PaidWith | null; ownerMemberId: string | null };

function historySnapshot(row: Row): HistorySnapshot {
  return {
    amountMinor: Number(row.amount_minor),
    currency: row.currency as string,
    dueMinor: Number(row.due_minor),
    parts: Array.isArray(row.parts) ? (row.parts as PaymentPart[]) : [],
    paidOn: (row.paid_on as string | null) ?? null,
    paidWith: (row.paid_with as PaidWith | null) ?? null,
    ownerMemberId: (row.owner_member_id as string | null) ?? null,
  };
}

/**
 * Takes back a "paid" (HomeTalk's undo, 11-010): the period's history row
 * goes, and the bill is put back on the period it was on, with the amount
 * and status it had.
 */
async function undoBillPaymentImpl(
  supabase: SupabaseClient,
  input: { householdId: string; obligationId: string; paid: PaidBill },
): Promise<void> {
  const before = input.paid.previousRow ?? null;
  if (before) {
    // The part paid earlier goes back as it was (11-019).
    const { error: restoreError } = await supabase.from("obligation_history").upsert(
      { household_id: input.householdId, obligation_id: input.obligationId, period_label: input.paid.periodLabel, amount_minor: before.amountMinor, currency: before.currency, paid_on: before.paidOn, owner_member_id: before.ownerMemberId, paid_with: before.paidWith, due_minor: before.dueMinor, parts: before.parts },
      { onConflict: "obligation_id,period_label" },
    );
    if (restoreError) throw new Error(`undoBillPayment failed: ${restoreError.code ?? "unknown"}`);
  } else if (input.paid.recorded) {
    const removed = await deleteTransaction(supabase, { householdId: input.householdId, obligationId: input.obligationId, periodLabel: input.paid.periodLabel });
    // A part payment has nothing else to put back, so its row is the whole undo.
    if (input.paid.partial && removed === 0) throw ApiError.forbidden("That payment is no longer here, or only a household administrator can take it back.");
  }
  if (input.paid.partial) return;
  const { data, error } = await supabase
    .from("obligations")
    .update({
      due_on: input.paid.previous.dueOn,
      status: input.paid.previous.status,
      amount_minor: input.paid.previous.amountMinor,
      currency: input.paid.previous.currency,
    })
    .eq("id", input.obligationId)
    .eq("household_id", input.householdId)
    .select("id");
  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("Only a household administrator can change a bill.");
    throw new Error(`undoBillPayment failed: ${error.code ?? "unknown"}`);
  }
  requireChanged(data, "Only a household administrator can change a bill.");
  // The next month's amount someone gave ahead goes back where it was.
  const took = input.paid.tookAhead;
  if (took) {
    await supabase
      .from("obligation_periods")
      .upsert({ household_id: input.householdId, obligation_id: input.obligationId, period_label: took.periodLabel, amount_minor: took.amountMinor, currency: took.currency }, { onConflict: "obligation_id,period_label" });
  }
}

/**
 * "Mark as unpaid" on a settled one-off bill (the owner, 2026-11-21): the
 * bill goes back to waiting, on the day it was due, and the payment recorded
 * for its month comes out of the history, so totals and budgets agree. A
 * recurring bill is never "paid" (it moves on), so its payments are taken
 * back from the Transactions list instead. Nothing is paid or refunded.
 */
async function markObligationUnpaidImpl(
  supabase: SupabaseClient,
  input: { householdId: string; obligationId: string },
): Promise<{ periodLabel: string | null }> {
  const { data, error } = await supabase
    .from("obligations")
    .select("id, status, due_on")
    .eq("id", input.obligationId)
    .eq("household_id", input.householdId)
    .maybeSingle();
  if (error) throw new Error(`markObligationUnpaid failed: ${error.code ?? "unknown"}`);
  if (!data) throw ApiError.notFound("That bill is no longer here.");
  if ((data as Row).status !== "paid") throw ApiError.badRequest("That bill isn't marked as paid.");
  const dueOn = ((data as Row).due_on as string | null) ?? null;
  let periodLabel = dueOn ? dueOn.slice(0, 7) : null;
  if (!periodLabel) {
    // No due date: its payment was kept under the month it was paid in, the latest on record.
    const { data: last, error: lastError } = await supabase.from("obligation_history").select("period_label").eq("household_id", input.householdId).eq("obligation_id", input.obligationId).order("period_label", { ascending: false }).limit(1);
    if (lastError) throw new Error(`markObligationUnpaid failed: ${lastError.code ?? "unknown"}`);
    periodLabel = ((last ?? []) as Row[])[0]?.period_label as string | undefined ?? null;
  }
  if (periodLabel) await deleteTransaction(supabase, { householdId: input.householdId, obligationId: input.obligationId, periodLabel });
  const { data: reopened, error: updateError } = await supabase
    .from("obligations")
    .update({ status: "expected" })
    .eq("id", input.obligationId)
    .eq("household_id", input.householdId)
    .select("id");
  if (updateError) {
    if (updateError.code === "42501") throw ApiError.forbidden("Only a household administrator can change a bill.");
    throw new Error(`markObligationUnpaid failed: ${updateError.code ?? "unknown"}`);
  }
  requireChanged(reopened, "Only a household administrator can change a bill.");
  return { periodLabel };
}

/**
 * An amount for one of a recurring bill's periods (11-010). The current
 * period's amount is the bill's own; a coming one's is kept until the bill
 * reaches it. No amount takes a coming period's back out.
 */
async function setBillPeriodAmountImpl(
  supabase: SupabaseClient,
  input: { householdId: string; obligationId: string; periodLabel: string; amountMinor: number | null; currency: string | null },
): Promise<{ current: boolean }> {
  const { data: bill, error } = await supabase.from("obligations").select("due_on").eq("id", input.obligationId).eq("household_id", input.householdId).maybeSingle();
  if (error) throw new Error(`setBillPeriodAmount failed: ${error.code ?? "unknown"}`);
  if (!bill) throw ApiError.notFound("That bill is no longer here.");
  const current = ((bill as Row).due_on as string | null)?.slice(0, 7) === input.periodLabel;
  if (current) {
    await updateObligationImpl(supabase, { id: input.obligationId, householdId: input.householdId, amountMinor: input.amountMinor, currency: input.amountMinor === null ? null : input.currency });
    return { current };
  }
  const write =
    input.amountMinor === null || !input.currency
      ? supabase.from("obligation_periods").delete().eq("household_id", input.householdId).eq("obligation_id", input.obligationId).eq("period_label", input.periodLabel)
      : supabase.from("obligation_periods").upsert(
          { household_id: input.householdId, obligation_id: input.obligationId, period_label: input.periodLabel, amount_minor: input.amountMinor, currency: input.currency },
          { onConflict: "obligation_id,period_label" },
        );
  const { error: writeError } = await write;
  if (writeError) {
    if (writeError.code === "42501") throw ApiError.forbidden("Only a household administrator can change a bill.");
    throw new Error(`setBillPeriodAmount failed: ${writeError.code ?? "unknown"}`);
  }
  return { current };
}

/**
 * One period paid (11-010): the current one is the bill marked paid, which
 * moves it on; a coming one paid ahead is kept in its history, so when the
 * bill gets there it moves straight past it.
 */
async function payBillPeriodImpl(
  supabase: SupabaseClient,
  input: { householdId: string; obligationId: string; periodLabel: string; paidOn: string; amountMinor: number | null; currency: string | null },
): Promise<{ current: boolean }> {
  const { data: bill, error } = await supabase
    .from("obligations")
    .select("due_on, payee, kind, responsible_member_id")
    .eq("id", input.obligationId)
    .eq("household_id", input.householdId)
    .maybeSingle();
  if (error) throw new Error(`payBillPeriod failed: ${error.code ?? "unknown"}`);
  if (!bill) throw ApiError.notFound("That bill is no longer here.");
  const row = bill as Row;
  if ((row.due_on as string | null)?.slice(0, 7) === input.periodLabel) {
    await markObligationPaidImpl(supabase, { householdId: input.householdId, obligationId: input.obligationId, paidOn: input.paidOn, amountMinor: input.amountMinor, currency: input.currency });
    return { current: true };
  }
  if (input.amountMinor === null || !input.currency) throw ApiError.badRequest("Say how much was paid for that month.");
  await recordAmountImpl(supabase, {
    householdId: input.householdId,
    obligationId: input.obligationId,
    periodLabel: input.periodLabel,
    amountMinor: input.amountMinor,
    currency: input.currency,
    paidOn: input.paidOn,
    payee: (row.payee as string | null) ?? null,
    kind: (row.kind as string | null) ?? null,
    ownerMemberId: (row.responsible_member_id as string | null) ?? null,
  });
  await supabase.from("obligation_periods").delete().eq("household_id", input.householdId).eq("obligation_id", input.obligationId).eq("period_label", input.periodLabel);
  return { current: false };
}

/** Amounts given ahead for the household's bills' coming periods (bounded); none before the table exists. */
export async function listGivenPeriods(supabase: SupabaseClient, householdId: string): Promise<Map<string, GivenPeriod[]>> {
  const { data, error } = await supabase.from("obligation_periods").select("obligation_id, period_label, amount_minor, currency").eq("household_id", householdId).limit(400);
  const given = new Map<string, GivenPeriod[]>();
  if (error) return given;
  for (const row of (data ?? []) as Row[]) {
    const list = given.get(row.obligation_id as string) ?? [];
    list.push({ periodLabel: row.period_label as string, amountMinor: Number(row.amount_minor), currency: row.currency as string });
    given.set(row.obligation_id as string, list);
  }
  return given;
}

/**
 * Removes one recorded transaction — a household correcting a mistaken
 * entry, not a ledger requiring an audit trail of every deletion (unlike a
 * bill definition, which stands down rather than disappearing, a single
 * recorded amount is closer to a typo that should just go away).
 */
async function removeTransactionImpl(
  supabase: SupabaseClient,
  input: { householdId: string; obligationId: string; periodLabel: string },
): Promise<void> {
  if ((await deleteTransaction(supabase, input)) === 0) throw ApiError.forbidden("That payment is no longer here, or only a household administrator can remove it.");
}

/** How many rows went: none when there was nothing, or when this person may not remove it. */
async function deleteTransaction(
  supabase: SupabaseClient,
  input: { householdId: string; obligationId: string; periodLabel: string },
): Promise<number> {
  const { data, error } = await supabase
    .from("obligation_history")
    .delete()
    .eq("household_id", input.householdId)
    .eq("obligation_id", input.obligationId)
    .eq("period_label", input.periodLabel)
    .select("obligation_id");

  if (error) {
    if (error.code === "42501")
      throw ApiError.forbidden("You cannot remove transactions for this household.");
    throw new Error(`removeTransaction failed: ${error.code ?? "unknown"}`);
  }
  return (data ?? []).length;
}

/**
 * Records what somebody is about to approve. Nothing is paid here.
 *
 * The intent is created awaiting approval; approving it, and the step-up that
 * approval requires, are separate deliberate acts.
 */
async function prepareIntentImpl(
  supabase: SupabaseClient,
  input: {
    householdId: string;
    obligationId: string;
    amountMinor: number;
    currency: string;
  },
): Promise<{ id: string; idempotencyKey: string; status: string }> {
  const idempotencyKey = `${input.householdId}:${input.obligationId}:${input.amountMinor}`;

  const { data, error } = await supabase
    .from("payment_intents")
    .upsert(
      {
        household_id: input.householdId,
        obligation_id: input.obligationId,
        amount_minor: input.amountMinor,
        currency: input.currency,
        idempotency_key: idempotencyKey,
        status: "awaiting_approval",
      },
      { onConflict: "household_id,idempotency_key" },
    )
    .select("id, status")
    .single();

  if (error) {
    if (error.code === "42501")
      throw ApiError.forbidden("Only an administrator can arrange a payment.");
    throw new Error(`prepareIntent failed: ${error.code ?? "unknown"}`);
  }

  const row = data as Row;
  return { id: row.id as string, idempotencyKey, status: row.status as string };
}

/**
 * Obligations this connection has imported before, as reconciliation needs
 * them (17-003). Identity only, so a sync decides from provider ids and
 * content hashes, never by comparing bill names.
 */
export async function listImportedObligations(
  supabase: SupabaseClient,
  integrationId: string,
): Promise<ExistingObligationImport[]> {
  const { data, error } = await supabase
    .from("obligations")
    .select("id, external_id")
    .eq("integration_id", integrationId);

  if (error)
    throw new Error(
      `listImportedObligations failed: ${error.code ?? "unknown"}`,
    );

  return ((data as Row[] | null) ?? []).map((row) => ({
    id: row.id as string,
    externalId: row.external_id as string,
  }));
}

/**
 * Writes an obligation sync plan (17-003).
 *
 * An insert is source 'imported' and starts life as 'received' — the bill has
 * arrived, which is the one fact an email can honestly report — and marked
 * `requires_review`, because auto-extracted amounts and dates are exactly the
 * kind of thing a household should get to check once before trusting them. An
 * update touches only the content columns: `status` is never part of what
 * changes, so a bill a person already marked paid stays paid even if a
 * corrected copy of the same email arrives later.
 */
async function applyObligationSyncPlanImpl(
  supabase: SupabaseClient,
  input: {
    householdId: string;
    integrationId: string;
    plan: ObligationSyncPlan;
  },
): Promise<void> {
  const { householdId, integrationId, plan } = input;
  const fail = (step: string, error: { code?: string }) => {
    if (error.code === "42501")
      throw ApiError.forbidden("You cannot add bills to this household.");
    return new Error(
      `applyObligationSyncPlan ${step} failed: ${error.code ?? "unknown"}`,
    );
  };

  if (plan.insert.length > 0) {
    const { error } = await supabase.from("obligations").insert(
      plan.insert.map((obligation) => ({
        household_id: householdId,
        integration_id: integrationId,
        source: "imported",
        status: "received",
        requires_review: true,
        ...obligationColumns(obligation),
      })),
    );
    if (error) throw fail("insert", error);
  }

  for (const { id, obligation } of plan.update) {
    const { error } = await supabase
      .from("obligations")
      .update({ requires_review: true, ...obligationColumns(obligation) })
      .eq("id", id);
    if (error) throw fail("update", error);
  }
}

function obligationColumns(obligation: ImportedObligation) {
  return {
    external_id: obligation.externalId,
    name: obligation.name,
    kind: obligation.kind,
    payee: obligation.payee,
    amount_minor: obligation.amountMinor,
    currency: obligation.currency,
    due_on: obligation.dueOn,
    recurrence: obligation.recurrence,
  };
}

// Every write forgets the household's cached context once it succeeds, so
// the next HomeTalk answer sees the change (Wave 1 §14).
export const createObligation = invalidatesContext(createObligationImpl, (_supabase, input) => input.householdId);
export const updateObligation = invalidatesContext(updateObligationImpl, (_supabase, input) => input.householdId);
export const cancelObligation = invalidatesContext(cancelObligationImpl, (_supabase, input) => input.householdId);
export const restoreObligation = invalidatesContext(restoreObligationImpl, (_supabase, input) => input.householdId);
export const recordAmount = invalidatesContext(recordAmountImpl, (_supabase, input) => input.householdId);
export const markObligationPaid = invalidatesContext(markObligationPaidImpl, (_supabase, input) => input.householdId);
export const removeTransaction = invalidatesContext(removeTransactionImpl, (_supabase, input) => input.householdId);
export const undoBillPayment = invalidatesContext(undoBillPaymentImpl, (_supabase, input) => input.householdId);
export const markObligationUnpaid = invalidatesContext(markObligationUnpaidImpl, (_supabase, input) => input.householdId);
export const setBillPeriodAmount = invalidatesContext(setBillPeriodAmountImpl, (_supabase, input) => input.householdId);
export const payBillPeriod = invalidatesContext(payBillPeriodImpl, (_supabase, input) => input.householdId);
export const applyObligationSyncPlan = invalidatesContext(applyObligationSyncPlanImpl, (_supabase, input) => input.householdId);
export const prepareIntent = invalidatesContext(prepareIntentImpl, (_supabase, input) => input.householdId);
