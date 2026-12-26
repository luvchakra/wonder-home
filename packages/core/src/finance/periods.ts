import { nextDueDate, previousDueDate } from "./payments";

/**
 * A recurring bill's periods, made ahead (backlog 11-010; the owner,
 * 2026-10-20: "auto generate advance billing entries which user can fill
 * about and paid dates. minimum intervention required by user").
 *
 * Nothing here is stored or invented. The bill's current period is its own
 * due date; the ones after it follow from how often it comes (`nextDueDate`).
 * Each says what is known about it: paid, with the amount and the day, from
 * the bill's history; an amount someone gave ahead (`obligation_periods`); or
 * nothing yet, with the last amount paid offered as what it usually is —
 * always said to be that, never shown as the bill's own figure (rule 9).
 *
 * The owner, the same evening: "just show 1 month in advance. show 3
 * previous months, if not entered then user should enter". So one period is
 * made ahead, and the three before the current one are shown too: paid, from
 * the history, or "not entered" with the same fill-in to say what it was.
 */

/** `earlier`: a period before the current one with no payment on record — the household fills it in. */
export type PeriodState = "paid" | "due" | "upcoming" | "earlier" | "skipped";

export type BillPeriod = {
  /** "2026-11" — the month the period's due date falls in. */
  periodLabel: string;
  dueOn: string;
  state: PeriodState;
  /** The bill's own current period, the one its due date and reminders are about. */
  current: boolean;
  amountMinor: number | null;
  currency: string | null;
  /** Where the amount came from: paid, given for this period, or nowhere yet. */
  amountFrom: "paid" | "bill" | "given" | null;
  paidOn: string | null;
  /** The last amount paid, for a period nobody has given an amount for. */
  usualMinor: number | null;
};

export type PeriodBill = {
  dueOn: string | null;
  /** The day of the month it falls on, when a short month has it earlier. */
  dueDay?: number | null;
  recurrence: string | null;
  status: string;
  amountMinor: number | null;
  currency: string | null;
};

export type PaidPeriod = { periodLabel: string; amountMinor: number; currency: string; paidOn: string | null };
export type GivenPeriod = { periodLabel: string; amountMinor: number; currency: string };

/** How many periods past the current one are made ahead: one, for any bill that recurs. */
export function periodsAhead(recurrence: string | null): number {
  return recurrence === "monthly" || recurrence === "quarterly" || recurrence === "yearly" ? 1 : 0;
}

/** How many periods before the current one the bill's screen shows, to be filled in where nobody has. */
export const PERIODS_BEHIND = 3;

const OPEN = new Set(["expected", "received", "scheduled", "overdue"]);

/** `skipped`: months an Admin skipped (11-022) — nothing paid, nothing owed, never "not entered". */
export function billPeriods(bill: PeriodBill, paid: readonly PaidPeriod[], given: readonly GivenPeriod[], ahead = periodsAhead(bill.recurrence), behind = 0, skipped: ReadonlySet<string> = new Set()): BillPeriod[] {
  if (!bill.dueOn || !OPEN.has(bill.status)) return [];
  const paidBy = new Map(paid.map((row) => [row.periodLabel, row]));
  const givenBy = new Map(given.map((row) => [row.periodLabel, row]));
  const latest = [...paid].sort((a, b) => b.periodLabel.localeCompare(a.periodLabel))[0] ?? null;
  const periods: BillPeriod[] = [];
  // The months before this one, oldest first: paid, or waiting to be filled in.
  const earlier: BillPeriod[] = [];
  let back = previousDueDate(bill.dueOn, bill.recurrence, bill.dueDay);
  for (let index = 0; back && index < behind; index += 1) {
    const label = back.slice(0, 7);
    const done = paidBy.get(label);
    const known = givenBy.get(label);
    earlier.unshift(
      !done && skipped.has(label)
        ? { periodLabel: label, dueOn: back, state: "skipped", current: false, amountMinor: null, currency: bill.currency, amountFrom: null, paidOn: null, usualMinor: null }
        : done
        ? { periodLabel: label, dueOn: back, state: "paid", current: false, amountMinor: done.amountMinor, currency: done.currency, amountFrom: "paid", paidOn: done.paidOn, usualMinor: null }
        : {
            periodLabel: label,
            dueOn: back,
            state: "earlier",
            current: false,
            amountMinor: known?.amountMinor ?? null,
            currency: known?.currency ?? latest?.currency ?? bill.currency,
            amountFrom: known ? "given" : null,
            paidOn: null,
            usualMinor: null,
          },
    );
    back = previousDueDate(back, bill.recurrence, bill.dueDay);
  }
  periods.push(...earlier);
  let dueOn: string | null = bill.dueOn;
  for (let index = 0; dueOn && index <= ahead; index += 1) {
    const label = dueOn.slice(0, 7);
    const current = index === 0;
    const done = paidBy.get(label);
    const known = givenBy.get(label);
    if (done) {
      periods.push({ periodLabel: label, dueOn, state: "paid", current, amountMinor: done.amountMinor, currency: done.currency, amountFrom: "paid", paidOn: done.paidOn, usualMinor: null });
    } else if (current && bill.amountMinor !== null) {
      periods.push({ periodLabel: label, dueOn, state: "due", current, amountMinor: bill.amountMinor, currency: bill.currency, amountFrom: "bill", paidOn: null, usualMinor: null });
    } else if (known) {
      periods.push({ periodLabel: label, dueOn, state: current ? "due" : "upcoming", current, amountMinor: known.amountMinor, currency: known.currency, amountFrom: "given", paidOn: null, usualMinor: null });
    } else {
      periods.push({
        periodLabel: label,
        dueOn,
        state: current ? "due" : "upcoming",
        current,
        amountMinor: null,
        currency: latest?.currency ?? bill.currency,
        amountFrom: null,
        paidOn: null,
        usualMinor: latest && (!bill.currency || latest.currency === bill.currency) ? latest.amountMinor : null,
      });
    }
    dueOn = nextDueDate(dueOn, bill.recurrence, bill.dueDay);
  }
  return periods;
}

/**
 * Where a recurring bill goes once its current period is paid: the next due
 * date whose period isn't already paid (a month paid ahead is skipped), at
 * most two years on. Null for a bill that doesn't recur.
 */
export function nextOpenDueDate(dueOn: string, recurrence: string | null, paidLabels: ReadonlySet<string>, dueDay?: number | null): string | null {
  let next = nextDueDate(dueOn, recurrence, dueDay);
  for (let guard = 0; next && paidLabels.has(next.slice(0, 7)) && guard < 24; guard += 1) next = nextDueDate(next, recurrence, dueDay);
  return next;
}
