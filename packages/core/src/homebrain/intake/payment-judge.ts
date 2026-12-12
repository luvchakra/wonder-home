import type { SupabaseClient } from "@supabase/supabase-js";
import type { Judge } from "../judge";
import { judgeForHousehold } from "../judge-household";
import { agrees, daysBetween, matchPaymentToBill, OPEN_STATUSES, PAID_EARLY_DAYS, PAID_LATE_DAYS, type OpenBill, type PaymentMatch, type PaymentProof } from "./payment-proof";

/**
 * Which bill a payment paid, with the household's model first (plan "AI for
 * every decision", phase 1, S5). The rules gather the open bills the payment
 * could be for (same currency, due within the window around the day it was
 * paid) without judging the payee by words; the model picks one or none.
 *
 * What stays rules (guard G11, owner 2026-11-20): a bill whose amount
 * disagrees with what was paid is never marked paid; it is an
 * `amount_conflict`, which the nightly check asks about. With no model, a
 * refusal or an unsure answer, `matchPaymentToBill` decides as before.
 */

/** How many open bills the model is shown: the closest by due day. */
const SHOWN = 8;

export function paymentCandidates(proof: PaymentProof, bills: readonly OpenBill[], today: string): OpenBill[] {
  const paidOn = proof.paidOn ?? today;
  const distance = (bill: OpenBill) => (bill.dueOn ? Math.abs(daysBetween(bill.dueOn, paidOn)) : PAID_EARLY_DAYS + 1);
  return bills
    .filter((bill) => {
      if (!OPEN_STATUSES.has(bill.status)) return false;
      if (bill.currency && bill.currency !== proof.currency) return false;
      if (!bill.dueOn) return true;
      const early = daysBetween(bill.dueOn, paidOn);
      return early <= PAID_EARLY_DAYS && early >= -PAID_LATE_DAYS;
    })
    .sort((a, b) => distance(a) - distance(b))
    .slice(0, SHOWN);
}

export async function judgePaymentToBill(proof: PaymentProof, bills: readonly OpenBill[], today: string, judge: Judge | null): Promise<PaymentMatch & { decidedBy: "model" | "rules" }> {
  const rules = (): PaymentMatch & { decidedBy: "rules" } => ({ ...matchPaymentToBill(proof, bills, today), decidedBy: "rules" });
  if (!judge) return rules();
  const shown = paymentCandidates(proof, bills, today);
  if (shown.length === 0) return rules();
  const pick = await judge
    .pick({
      decision: "homesend.payment_match",
      ask: "A bank, card or UPI message says the family paid someone. Which open bill did this payment pay? Judge by who was paid and what the bill is for. Answer none if it paid none of them.",
      subject: JSON.stringify({ paidTo: proof.payee, amount: proof.amount, currency: proof.currency, paidOn: proof.paidOn ?? today, method: proof.method }),
      candidates: shown.map((bill, index) => ({
        label: `C${index + 1}`,
        facts: JSON.stringify({ bill: bill.name, payee: bill.payee, amount: bill.amountMinor !== null ? bill.amountMinor / 100 : null, due: bill.dueOn }),
      })),
      allowNone: true,
    })
    .catch(() => null);
  if (!pick) return rules();
  if (pick.pick === "none") return { type: "none", decidedBy: "model" };
  const bill = shown[Number(pick.pick.slice(1)) - 1];
  if (!bill) return rules();
  // Guard G11: an amount that disagrees never marks a bill paid.
  if (!agrees(bill, Math.round(proof.amount * 100))) return { type: "amount_conflict", billId: bill.id, decidedBy: "model" };
  return { type: "paid", billId: bill.id, amountConfirmed: bill.amountMinor !== null, decidedBy: "model" };
}

/** The same, with the household's own model looked up (HomeSend's door, `intake-api.ts`). */
export async function matchPaymentForHousehold(
  client: SupabaseClient,
  householdId: string,
  proof: PaymentProof,
  bills: readonly OpenBill[],
  today: string,
  /** Already looked up for this household (`null`: rules only); left out, it is looked up here. */
  judge?: Judge | null,
): Promise<PaymentMatch & { decidedBy: "model" | "rules" }> {
  return judgePaymentToBill(proof, bills, today, judge !== undefined ? judge : await judgeForHousehold(client, householdId));
}
