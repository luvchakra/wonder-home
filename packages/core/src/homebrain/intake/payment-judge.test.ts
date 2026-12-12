import { describe, expect, it } from "vitest";

import { judgeFrom } from "../judge";
import { judgePaymentToBill, paymentCandidates } from "./payment-judge";
import type { OpenBill } from "./payment-proof";

const bill = (over: Partial<OpenBill>): OpenBill => ({ id: "b1", name: "Electricity", payee: "BESCOM", amountMinor: 124000, currency: "INR", dueOn: "2026-11-25", status: "expected", ...over });
const proof = { amount: 1240, currency: "INR", payee: "bescom.billdesk@hdfcbank", paidOn: "2026-11-18", method: "upi" as const };
const answering = (pick: string, confidence = 0.95) => judgeFrom("anthropic", async () => ({ pick, confidence, reason: "test" }));

describe("which bill a payment paid, model first (plan phase 1, S5)", () => {
  it("shows the model the open bills in the window, closest first, whatever their payee is called", () => {
    const shown = paymentCandidates(proof, [bill({ id: "far", dueOn: "2027-02-01" }), bill({ id: "paid", status: "paid" }), bill({ id: "usd", currency: "USD" }), bill({ id: "b2", payee: "Power company", dueOn: "2026-11-30" }), bill({ id: "b1" })], "2026-11-20");
    expect(shown.map((b) => b.id)).toEqual(["b1", "b2"]);
  });

  it("takes the model's pick, even where the payee's words differ from the bill's", async () => {
    const found = await judgePaymentToBill(proof, [bill({ payee: "Bangalore Electricity Supply", name: "Power" })], "2026-11-20", answering("C1"));
    expect(found).toEqual({ type: "paid", billId: "b1", amountConfirmed: true, decidedBy: "model" });
  });

  it("settles two equally close bills, which the rules never guess between", async () => {
    const bills = [bill({ id: "b1", name: "Electricity, flat" }), bill({ id: "b2", name: "Electricity, farmhouse" })];
    expect((await judgePaymentToBill(proof, bills, "2026-11-20", null)).type).toBe("none");
    expect(await judgePaymentToBill(proof, bills, "2026-11-20", answering("C2"))).toMatchObject({ type: "paid", billId: "b2", decidedBy: "model" });
  });

  it("keeps the guard: a picked bill whose amount disagrees is never marked paid", async () => {
    expect(await judgePaymentToBill({ ...proof, amount: 4500 }, [bill({})], "2026-11-20", answering("C1"))).toEqual({ type: "amount_conflict", billId: "b1", decidedBy: "model" });
  });

  it("records it on its own when the model says it paid none of them", async () => {
    expect(await judgePaymentToBill(proof, [bill({})], "2026-11-20", answering("none"))).toEqual({ type: "none", decidedBy: "model" });
  });

  it("falls back to the rules with no model, an unsure answer, or a label it wasn't shown", async () => {
    for (const judge of [null, answering("C1", 0.4), answering("C7")]) {
      expect(await judgePaymentToBill(proof, [bill({ payee: "BESCOM" })], "2026-11-20", judge)).toMatchObject({ type: "paid", billId: "b1", decidedBy: "rules" });
    }
  });
});
