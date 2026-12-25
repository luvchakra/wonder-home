import type { Translate } from "@wonderhome/core/i18n/translate";
import { currencyExponent } from "@wonderhome/core/billing/money";
import { splitAmount, type Share } from "@wonderhome/core/finance/bill-split";
import { isPaidWith, isPartRow, remainingMinor } from "@wonderhome/core/finance/part-payment";
import { format as formatMoney, type Obligation } from "@wonderhome/core/finance/payments";
import type { BillPeriod } from "@wonderhome/core/finance/periods";
import { repeatOf } from "@wonderhome/core/finance/recurring";

import type { ObligationInitial, TransactionBill, TransactionInitial } from "../_components/finance-forms";
import { billKindName } from "../_lib/bill-form-labels";
import { formatDate } from "../_lib/session";

/**
 * What a bill's row and a transaction's row show, worked out on the server
 * and sent as plain words and values. The rows themselves are drawn in the
 * browser (`bill-rows.tsx`), a row's detail only once it is opened: sending
 * every closed row's detail already drawn was most of the page's weight
 * (docs/progress/2026-12-25-lighter-bills-and-meals.md). Words that are the
 * same on every row go once, in `BillRowsShared`.
 */
export type HistoryRow = {
  obligation_id: string;
  period_label: string;
  amount_minor: number;
  currency: string;
  paid_on: string | null;
  payee: string | null;
  kind: string | null;
  owner_member_id: string | null;
  /** 11-019 columns; absent before that migration runs. */
  paid_with?: string | null;
  due_minor?: number | null;
  parts?: unknown;
};

/** The words a bill's and a transaction's row say, beside the forms' own. */
const BILL_ROW_WORDS = [
  "homesend.history.checking",
  "bills.autopay.badge",
  "bills.autopay.on",
  "bills.autopay.off",
  "bills.autopay.hint",
  "bills.arranged",
  "bills.open",
  "bills.fact.kind",
  "bills.fact.status",
  "bills.fact.repeats",
  "bills.fact.payee",
  "bills.fact.owner",
  "bills.fact.due",
  "bills.fact.amount",
  "bills.fact.period",
  "bills.fact.paidOn",
  "bills.fact.partOf",
  "bills.markPaid.paidWith",
  "bills.markPaid.failed",
  "bills.markPaid.undo",
  "bills.markPaid.undone",
  "bills.split.label",
  "bills.recurring.end",
  "bills.periods.title",
  "bills.recordedPeriods",
  "bills.record.open",
] as const;

export type BillRowWords = Record<(typeof BILL_ROW_WORDS)[number], string>;

export function billRowWords(t: Translate): BillRowWords {
  return Object.fromEntries(BILL_ROW_WORDS.map((key) => [key, t(key)])) as BillRowWords;
}

export type BillPeriodView = {
  key: string;
  month: string;
  line: string;
  amount: string;
  state: BillPeriod["state"];
  amountMinor: number | null;
  usualMinor: number | null;
  currency: string;
  given: boolean;
};

export type BillRowView = {
  bill: ObligationInitial;
  status: Obligation["status"];
  /** HomeSend's entry for it is unconfirmed (14-062). */
  checking: boolean;
  /** "42 days overdue", said in words beside the date (rule 3). */
  late: string | null;
  /** Due day, amount, estimate, part paid and who handles it: the row's one line. */
  line: string;
  /** "Usually paid by autopay" (11-024). */
  autopay: boolean;
  needsYou: boolean;
  /** What is left to pay, offered by Mark paid. */
  leftMinor: number | null;
  paidLine: string | null;
  exponent: number;
  kindWord: string;
  statusWord: string;
  repeats: string | null;
  owner: string | null;
  dueWord: string | null;
  amountWord: string | null;
  /** How it is split between adults (11-026), and the same in words. */
  split: Share[];
  splitLine: string | null;
  /** The month "Skip" would skip, on a recurring bill still to pay (11-022); null hides the controls. */
  repeatMonth: string | null;
  periods: BillPeriodView[];
  /** The newest recorded months: label and amount. */
  recorded: [period: string, amount: string][];
  removeDetail: string;
};

/** A detail line opening a sentence: its first letter capital where the script has one. */
function sentenceStart(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

/** "₹2,140 · due Thu, 5 Nov": a bill's amount and day, as its row and its Remove confirm say them. */
export function billDetail(t: Translate, timezone: string, bill: Obligation): string {
  const amount = bill.amountMinor !== null && bill.currency ? formatMoney(bill.amountMinor, bill.currency) : t("bills.amountNotIn");
  const due = bill.dueOn ? t("bills.due", { date: formatDate(timezone, new Date(bill.dueOn), "long") }) : t("bills.noDueDate");
  return `${due} · ${amount}`;
}

export function billRowView(input: {
  t: Translate;
  timezone: string;
  bill: Obligation;
  checking: boolean;
  owner: string | null;
  needsYou: boolean;
  late: string | null;
  history: readonly HistoryRow[];
  /** This month's row when only part is paid (11-019). */
  partRow: HistoryRow | null;
  split: Share[] | null;
  nameOf: (memberId: string) => string | null;
  autopay: boolean;
  /** Skip a month / End after this one (11-022): Admins only. */
  canRepeat: boolean;
  /** The months around now (11-010); none on a settled bill. */
  periods: readonly BillPeriod[];
  monthOf: (dueOn: string) => string;
  defaultCurrency: string;
}): BillRowView {
  const { t, timezone, bill, partRow, split } = input;
  const day = (iso: string) => formatDate(timezone, new Date(iso), "long");
  const history = [...input.history].sort((a, b) => b.period_label.localeCompare(a.period_label));
  // How it repeats, in words (11-022), and the usual amount as an estimate when this month's isn't in.
  const repeat = repeatOf(bill.recurrence ?? null, bill.dueOn);
  const repeats = repeat
    ? repeat.every === "year"
      ? t("bills.repeat.year", { date: day(repeat.dueOn) })
      : t(`bills.repeat.${repeat.every}`, { day: repeat.day })
    : null;
  const usual = bill.amountMinor === null ? (history.find((row) => !bill.currency || row.currency === bill.currency) ?? null) : null;
  // "₹500 paid · ₹700 left" while only part is paid (11-019); the confirm then offers what is left.
  const left = partRow ? remainingMinor(bill.amountMinor, partRow) : bill.amountMinor;
  const paidLine = partRow && bill.currency ? t("bills.partPaid", { paid: formatMoney(Number(partRow.amount_minor), bill.currency), left: formatMoney(left ?? 0, bill.currency) }) : null;
  const detail = billDetail(t, timezone, bill);
  const nameOf = (memberId: string) => input.nameOf(memberId) ?? "—";

  return {
    bill: {
      id: bill.id,
      name: bill.name,
      kind: bill.kind,
      payee: bill.payee,
      amountMinor: bill.amountMinor,
      currency: bill.currency,
      dueOn: bill.dueOn,
      billType: bill.billType ?? null,
      recurrence: bill.recurrence ?? null,
      responsibleMemberId: bill.responsibleMemberId,
    },
    status: bill.status,
    checking: input.checking,
    late: input.late,
    line: [detail, usual ? t("bills.estimate", { amount: formatMoney(Number(usual.amount_minor), usual.currency) }) : null, paidLine, input.owner].filter(Boolean).join(" · "),
    autopay: input.autopay,
    needsYou: input.needsYou,
    leftMinor: left,
    paidLine,
    exponent: currencyExponent(bill.currency ?? input.defaultCurrency),
    kindWord: billKindName(t, bill.kind),
    statusWord: t(`bills.status.${bill.status}`),
    repeats,
    owner: input.owner,
    dueWord: bill.dueOn ? day(bill.dueOn) : null,
    amountWord: bill.amountMinor !== null && bill.currency ? formatMoney(bill.amountMinor, bill.currency) : null,
    split: split ?? [],
    splitLine:
      split && split.length > 0
        ? (bill.amountMinor !== null && bill.currency
            ? splitAmount(bill.amountMinor, split).map((part) => `${nameOf(part.memberId)} ${formatMoney(part.minor, bill.currency!)}`)
            : split.map((share) => `${nameOf(share.memberId)} ${(share.basisPoints / 100).toFixed(2)}%`)
          ).join(" · ")
        : null,
    repeatMonth: input.canRepeat && repeat && bill.status !== "paid" ? input.monthOf(repeat.dueOn) : null,
    periods: input.periods.map((period): BillPeriodView => {
      const currency = period.currency ?? bill.currency ?? input.defaultCurrency;
      return {
        key: period.periodLabel,
        month: input.monthOf(period.dueOn),
        line:
          period.state === "paid"
            ? period.paidOn
              ? t("bills.periods.paid", { date: day(period.paidOn) })
              : t("bills.periods.paidNoDate")
            : period.state === "skipped"
              ? t("bills.periods.skipped")
              : period.state === "earlier"
                ? t("bills.periods.wasDue", { date: day(period.dueOn) })
                : t("bills.periods.due", { date: day(period.dueOn) }),
        amount:
          period.state === "skipped"
            ? "—"
            : period.amountMinor !== null
              ? formatMoney(period.amountMinor, currency)
              : period.state === "earlier"
                ? t("bills.periods.notEntered")
                : period.usualMinor !== null
                  ? t("bills.periods.usually", { amount: formatMoney(period.usualMinor, currency) })
                  : t("bills.periods.notIn"),
        state: period.state,
        amountMinor: period.amountMinor,
        usualMinor: period.usualMinor,
        currency,
        given: period.amountFrom === "given",
      };
    }),
    recorded: history.slice(0, 6).map((row) => [row.period_label, formatMoney(Number(row.amount_minor), row.currency)]),
    removeDetail: sentenceStart(detail),
  };
}

export type TransactionRowView = {
  /** The bill it was paid on; absent once that bill is no longer on record. */
  bill: TransactionBill | null;
  name: string;
  transaction: TransactionInitial;
  /** Month, payee, how it was paid and "part of ₹1,200": the row's one line. */
  line: string;
  amount: string;
  kind: string | null;
  payee: string | null;
  owner: string | null;
  paidOn: string | null;
  paidWith: string | null;
  partOf: string | null;
};

export function transactionRowView(input: { t: Translate; timezone: string; row: HistoryRow; bill: TransactionBill | null; owner: string | null }): TransactionRowView {
  const { t, row, bill } = input;
  // A transaction's own payee and kind when it says (the household's own
  // words, shown as saved), otherwise its bill's kind in the reader's words.
  const payee = row.payee ?? bill?.payee ?? null;
  const paidWith = isPaidWith(row.paid_with) ? t(`bills.paidWith.${row.paid_with}` as const) : null;
  const partOf = isPartRow(row) ? formatMoney(Number(row.due_minor), row.currency) : null;
  return {
    bill,
    name: bill?.name ?? t("bills.bill"),
    transaction: {
      obligationId: row.obligation_id,
      periodLabel: row.period_label,
      amountMinor: Number(row.amount_minor),
      currency: row.currency,
      paidOn: row.paid_on,
      payee: row.payee,
      kind: row.kind,
      ownerMemberId: row.owner_member_id,
    },
    line: [row.period_label, payee, paidWith, partOf ? t("bills.partOfBill", { amount: partOf }) : null].filter(Boolean).join(" · "),
    amount: formatMoney(Number(row.amount_minor), row.currency),
    kind: row.kind ?? (bill?.kind ? billKindName(t, bill.kind) : null),
    payee,
    owner: input.owner,
    paidOn: row.paid_on ? formatDate(input.timezone, new Date(`${row.paid_on}T00:00:00.000Z`), "long") : null,
    paidWith,
    partOf,
  };
}
