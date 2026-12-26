import { describe, expect, it, vi } from "vitest";

vi.mock("../homebrain/context-store", () => ({ markContextStale: vi.fn(async () => undefined) }));

import { nextDueDate, previousDueDate } from "./payments";
import { billPeriods, nextOpenDueDate } from "./periods";
import { cancelObligation, listObligations, markObligationPaid, markObligationUnpaid, removeTransaction, undoBillPayment, updateObligation } from "./repository";

type Row = Record<string, unknown>;

/** A small table store: filters, order and bound as the database applies them; `refused` changes no row and gives no error, as its rules do. */
function store(tables: Record<string, Row[]>, refused = false) {
  const from = (table: string) => {
    let op = "select";
    let values: Row = {};
    let limit = Infinity;
    let descending = false;
    let orderBy: string | null = null;
    const filters: ((row: Row) => boolean)[] = [];
    const run = () => {
      const rows = (tables[table] ??= []);
      if (op === "upsert") {
        if (refused) return { data: null, error: { code: "42501" } };
        const at = rows.findIndex((row) => row.obligation_id === values.obligation_id && row.period_label === values.period_label);
        if (at >= 0) rows[at] = { ...rows[at], ...values };
        else rows.push({ ...values });
        return { data: null, error: null };
      }
      let hit = rows.filter((row) => filters.every((filter) => filter(row)));
      if (op !== "select") {
        if (refused) return { data: [], error: null };
        if (op === "update") hit.forEach((row) => Object.assign(row, values));
        else tables[table] = rows.filter((row) => !hit.includes(row));
        return { data: hit, error: null };
      }
      if (orderBy) {
        const key = orderBy;
        hit = [...hit].sort((a, b) => {
          if ((a[key] ?? null) === null) return -1;
          if ((b[key] ?? null) === null) return 1;
          return String(a[key]).localeCompare(String(b[key])) * (descending ? -1 : 1);
        });
      }
      return { data: hit.slice(0, limit).map((row) => ({ ...row })), error: null };
    };
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (key: string, value: unknown) => (filters.push((row) => row[key] === value), chain),
      in: (key: string, list: unknown[]) => (filters.push((row) => list.includes(row[key])), chain),
      neq: (key: string, value: unknown) => (filters.push((row) => row[key] !== value), chain),
      gte: (key: string, value: string) => (filters.push((row) => String(row[key]) >= value), chain),
      limit: (count: number) => ((limit = count), chain),
      order: (key: string, how: { ascending: boolean }) => ((orderBy = key), (descending = !how.ascending), chain),
      update: (row: Row) => ((op = "update"), (values = row), chain),
      upsert: (row: Row) => ((op = "upsert"), (values = row), chain),
      delete: () => ((op = "delete"), chain),
      maybeSingle: async () => {
        const { data, error } = run();
        return { data: Array.isArray(data) ? (data[0] ?? null) : data, error };
      },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return chain;
  };
  return { from, rpc: async () => ({ data: null, error: null }) } as never;
}

const bill = (over: Row = {}): Row => ({ id: "b1", household_id: "h1", name: "Rent", kind: "rent", payee: "Owner", amount_minor: 100, currency: "INR", due_on: "2027-01-05", due_day: 5, recurrence: "monthly", status: "expected", requires_review: false, ...over });
const ids = { householdId: "h1", obligationId: "b1" };

describe("a bill's day of the month (HOME-57)", () => {
  it("comes back to the 31st after a shorter month", () => {
    expect(nextDueDate("2027-01-31", "monthly", 31)).toBe("2027-02-28");
    expect(nextDueDate("2027-02-28", "monthly", 31)).toBe("2027-03-31");
    expect(nextDueDate("2027-04-30", "monthly", 31)).toBe("2027-05-31");
    expect(previousDueDate("2027-02-28", "monthly", 31)).toBe("2027-01-31");
    expect(nextOpenDueDate("2027-01-31", "monthly", new Set(["2027-02"]), 31)).toBe("2027-03-31");
    expect(billPeriods({ dueOn: "2027-02-28", dueDay: 30, recurrence: "monthly", status: "expected", amountMinor: null, currency: null }, [], []).map((period) => period.dueOn)).toEqual(["2027-02-28", "2027-03-30"]);
  });

  it("leaves a bill that really falls on the 28th alone", () => {
    expect(nextDueDate("2027-02-28", "monthly", 28)).toBe("2027-03-28");
    expect(nextDueDate("2027-02-28", "monthly")).toBe("2027-03-28");
    // Not the month's last day, so the kept day is not what cut it short.
    expect(nextDueDate("2027-03-15", "monthly", 31)).toBe("2027-04-15");
  });
});

describe("a repeating bill with no due date (HOME-58)", () => {
  it("stays open once paid, and is not paid twice in one month", async () => {
    const tables = { obligations: [bill({ due_on: null, due_day: null })], obligation_history: [] as Row[] };
    const paid = await markObligationPaid(store(tables), { ...ids, paidOn: "2027-01-09" });
    expect(tables.obligations[0]).toMatchObject({ status: "expected", amount_minor: null, currency: null });
    expect(tables.obligation_history).toHaveLength(1);
    await expect(markObligationPaid(store(tables), { ...ids, paidOn: "2027-01-20", amountMinor: 50, currency: "INR" })).rejects.toThrow("already marked paid for this month");
    expect(tables.obligation_history[0]!.amount_minor).toBe(100);
    await markObligationPaid(store(tables), { ...ids, paidOn: "2027-02-09", amountMinor: 120, currency: "INR" });
    expect(tables.obligation_history.map((row) => row.period_label)).toEqual(["2027-01", "2027-02"]);
    expect(paid.previous).toMatchObject({ status: "expected", amountMinor: 100 });
  });

  it("marked unpaid, a one-off with no due date gives its payment back", async () => {
    const tables = { obligations: [bill({ due_on: null, recurrence: "one_off" })], obligation_history: [] as Row[] };
    await markObligationPaid(store(tables), { ...ids, paidOn: "2027-01-09" });
    expect(tables.obligations[0]!.status).toBe("paid");
    await markObligationUnpaid(store(tables), ids);
    expect(tables.obligations[0]!.status).toBe("expected");
    expect(tables.obligation_history).toHaveLength(0);
  });
});

describe("a change the database refuses is never called done (HOME-56)", () => {
  it("says so for every way a bill is changed", async () => {
    const tables = () => ({ obligations: [bill({ status: "paid" })], obligation_history: [{ household_id: "h1", obligation_id: "b1", period_label: "2027-01" }] });
    const paid = { nextDueOn: null, periodLabel: "2027-01", recorded: true, previous: { dueOn: "2027-01-05", status: "expected", amountMinor: 100, currency: "INR" } };
    for (const attempt of [
      () => updateObligation(store(tables(), true), { id: "b1", householdId: "h1", amountMinor: 5 }),
      () => cancelObligation(store(tables(), true), { id: "b1", householdId: "h1" }),
      () => undoBillPayment(store(tables(), true), { ...ids, paid }),
      () => undoBillPayment(store(tables(), true), { ...ids, paid: { ...paid, partial: { paidMinor: 1, leftMinor: 99 } } }),
      () => markObligationUnpaid(store(tables(), true), ids),
      () => removeTransaction(store(tables(), true), { ...ids, periodLabel: "2027-01" }),
      () => markObligationPaid(store({ obligations: [bill({ amount_minor: null, currency: null })] }, true), { ...ids, paidOn: "2027-01-05" }),
    ]) {
      await expect(attempt()).rejects.toMatchObject({ code: "forbidden" });
    }
  });
});

describe("a very long list of bills (HOME-60)", () => {
  it("keeps the newest bills and every open one, soonest due first", async () => {
    const day = (index: number) => new Date(Date.UTC(2020, 0, 1 + index)).toISOString().slice(0, 10);
    const obligations = Array.from({ length: 700 }, (_, index) => bill({ id: `b${index}`, due_on: day(index), status: index === 3 || index === 699 ? "overdue" : "paid" }));
    const listed = await listObligations(store({ obligations: [...obligations, bill({ id: "undated", due_on: null })] }), "h1");
    const names = listed.map((one) => one.id);
    expect(names[0]).toBe("b3");
    expect(names).toContain("b699");
    expect(names.at(-1)).toBe("undated");
    expect(names).not.toContain("b4");
  });
});
