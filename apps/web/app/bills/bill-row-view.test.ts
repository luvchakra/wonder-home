import { describe, expect, it, vi } from "vitest";

import { loadCatalog, translator } from "@wonderhome/core/i18n/translate";
import type { Obligation } from "@wonderhome/core/finance/payments";
import { billPeriods, PERIODS_BEHIND } from "@wonderhome/core/finance/periods";

vi.mock("../_lib/session", () => ({ formatDate: (_timezone: string, at: Date) => at.toISOString().slice(0, 10) }));

const t = translator("en", await loadCatalog("en"));
const { billRowView, billRowWords, transactionRowView } = await import("./bill-row-view");
type HistoryRow = import("./bill-row-view").HistoryRow;

const bill = (over: Partial<Obligation> = {}): Obligation =>
  ({ id: "b1", name: "Electricity", kind: "utility", payee: "BESCOM", amountMinor: 120000, currency: "INR", dueOn: "2026-12-28", recurrence: "monthly", billType: "electricity", responsibleMemberId: "m1", status: "received", ...over }) as Obligation;
const paidRow = (period: string, over: Partial<HistoryRow> = {}): HistoryRow => ({ obligation_id: "b1", period_label: period, amount_minor: 100000, currency: "INR", paid_on: `${period}-05`, payee: null, kind: null, owner_member_id: null, ...over });
const view = (over: Partial<Parameters<typeof billRowView>[0]> = {}) =>
  billRowView({
    t,
    timezone: "Asia/Kolkata",
    bill: bill(),
    checking: false,
    owner: "Asha",
    needsYou: false,
    late: null,
    history: [],
    partRow: null,
    split: null,
    nameOf: (id) => ({ m1: "Asha", m2: "Ravi" })[id] ?? null,
    autopay: false,
    canRepeat: true,
    periods: [],
    monthOf: (day) => day.slice(0, 7),
    defaultCurrency: "INR",
    ...over,
  });

describe("what a bill's row is sent with", () => {
  it("offers what is left on a bill paid in part, never the whole again", () => {
    const part = paidRow("2026-12", { amount_minor: 50000, due_minor: 120000 });
    const shown = view({ partRow: part, history: [part] });
    expect(shown.leftMinor).toBe(70000);
    expect(shown.paidLine).toContain("₹500");
    expect(shown.line).toContain(shown.paidLine!);
    // The bill's own amount, for its edit form, is not touched.
    expect(shown.bill.amountMinor).toBe(120000);
  });

  it("says a missing amount is missing, estimates only in the bill's own currency, and never invents one", () => {
    const missing = bill({ amountMinor: null, currency: null });
    expect(view({ bill: missing }).line).toBe(`${t("bills.due", { date: "2026-12-28" })} · ${t("bills.amountNotIn")} · Asha`);
    expect(view({ bill: missing }).leftMinor).toBeNull();
    expect(view({ bill: missing, history: [paidRow("2026-11")] }).line).toContain(t("bills.estimate", { amount: "₹1,000" }));
    expect(view({ bill: { ...missing, currency: "USD" }, history: [paidRow("2026-11")] }).line).not.toContain("₹");
  });

  it("keeps each currency's own decimals", () => {
    expect(view({ bill: bill({ currency: "JPY", amountMinor: 4200 }) }).exponent).toBe(0);
    expect(view({ bill: bill({ currency: null, amountMinor: null }), defaultCurrency: "INR" }).exponent).toBe(2);
  });

  it("offers Skip only on a recurring bill still to pay, to someone who may", () => {
    expect(view().repeatMonth).not.toBeNull();
    expect(view({ canRepeat: false }).repeatMonth).toBeNull();
    expect(view({ bill: bill({ status: "paid" }) }).repeatMonth).toBeNull();
    expect(view({ bill: bill({ recurrence: "one_off" }) }).repeatMonth).toBeNull();
    expect(view({ bill: bill({ dueOn: null }) }).repeatMonth).toBeNull();
  });

  it("names who owes what, and does not guess someone who has left", () => {
    const split = [
      { memberId: "m1", basisPoints: 5000 },
      { memberId: "gone", basisPoints: 5000 },
    ];
    expect(view({ split }).splitLine).toBe("Asha ₹600 · — ₹600");
    expect(view({ split, bill: bill({ amountMinor: null, currency: null }) }).splitLine).toBe("Asha 50.00% · — 50.00%");
    expect(view().splitLine).toBeNull();
  });

  it("shows the six newest months whatever order they were read in", () => {
    const months = ["2026-03", "2026-11", "2026-05", "2026-10", "2026-09", "2026-08", "2026-07"];
    const history = months.map((month) => paidRow(month));
    expect(view({ history }).recorded.map(([month]) => month)).toEqual(["2026-11", "2026-10", "2026-09", "2026-08", "2026-07", "2026-05"]);
    // The rows handed in belong to the page: other readers still need their order.
    expect(history.map((row) => row.period_label)).toEqual(months);
  });

  it("stays small: values and words, with nothing drawn and no form's labels in it", () => {
    const history = Array.from({ length: 12 }, (_, index) => paidRow(`2026-${String(index + 1).padStart(2, "0")}`));
    const periods = billPeriods({ dueOn: "2026-12-28", recurrence: "monthly", status: "received", amountMinor: 120000, currency: "INR" }, [], [], undefined, PERIODS_BEHIND);
    expect(periods.length).toBeGreaterThan(3);
    const sent = JSON.stringify(view({ history, periods }));
    expect(sent.length).toBeLessThan(3_500);
    expect(sent).not.toMatch(/className|\$\$typeof/);
    for (const word of [t("bills.markPaid.confirm"), t("billForm.saveChanges"), t("bills.autopay.hint")]) expect(sent).not.toContain(word);
  });

  it("has a word for everything a row says", () => {
    for (const [key, word] of Object.entries(billRowWords(t))) expect(word, key).toMatch(/\S/);
  });
});

describe("what a transaction's row is sent with", () => {
  const input = { t, timezone: "Asia/Kolkata", owner: null };
  it("shows a payment whose bill is gone, with nothing to edit it by", () => {
    const shown = transactionRowView({ ...input, row: paidRow("2026-11"), bill: null });
    expect(shown).toMatchObject({ bill: null, name: t("bills.bill"), kind: null, payee: null, line: "2026-11", partOf: null });
  });
  it("says its own payee over its bill's, and ignores a way of paying it does not know", () => {
    const ours = { id: "b1", name: "Electricity", currency: "INR", kind: "utility", payee: "BESCOM", responsibleMemberId: null };
    expect(transactionRowView({ ...input, row: paidRow("2026-11", { payee: "Tata Power" }), bill: ours }).payee).toBe("Tata Power");
    expect(transactionRowView({ ...input, row: paidRow("2026-11"), bill: ours }).payee).toBe("BESCOM");
    expect(transactionRowView({ ...input, row: paidRow("2026-11", { paid_with: "barter" }), bill: ours }).paidWith).toBeNull();
  });
  it("says part of the bill only while some of it is left", () => {
    expect(transactionRowView({ ...input, row: paidRow("2026-11", { due_minor: 150000 }), bill: null }).partOf).toBe("₹1,500");
    expect(transactionRowView({ ...input, row: paidRow("2026-11", { due_minor: 100000 }), bill: null }).partOf).toBeNull();
  });
});
