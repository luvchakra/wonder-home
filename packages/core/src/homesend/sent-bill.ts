import type { SupabaseClient } from "@supabase/supabase-js";

import { createObligation, SentBillExistsError, type CreateObligationInput } from "../finance/repository";
import { matchOnRecord, vendorKey, type HomeSendReconciliation } from "../homebrain/intake-api";

/**
 * Adding a bill that was sent in, once (11-017). Two copies of one bill (a
 * WhatsApp forward and an email) arriving together each look for the other
 * before either is written, so looking is not enough: the bill carries what
 * was sent (`sent_key`), and the database refuses a second live one. A refused
 * one is then compared properly, because two children's fees can share a
 * school, a day and an amount: only the same bill is left out.
 */
export async function createSentBill(
  client: SupabaseClient,
  input: CreateObligationInput,
  how: { timezone: string; now: Date; /** Which of the document's bills with the same payee, day and amount this is, from 0. */ repeat?: number },
): Promise<{ id: string } | { alreadyOn: string }> {
  const sentKey = sentKeyOf(input, how.repeat ?? 0);
  if (!sentKey) return createObligation(client, input);
  try {
    return await createObligation(client, { ...input, sentKey });
  } catch (thrown) {
    if (!(thrown instanceof SentBillExistsError)) throw thrown;
  }
  const match = await matchOnRecord(
    client,
    input.householdId,
    {
      kind: "bill",
      extracted: { title: input.name, payee: input.payee ?? undefined, amount: input.amountMinor != null ? input.amountMinor / 100 : undefined, dueDate: input.dueOn ?? undefined },
      change: null,
      createdAt: how.now.toISOString(),
    },
    { timezone: how.timezone, now: how.now, judge: null },
  );
  if (match && isSameBill(match)) return { alreadyOn: match.existingId };
  return createObligation(client, input);
}

/** The bill on record is this one, not a similar one, and still stands. */
export function isSameBill(match: HomeSendReconciliation): boolean {
  return match.proposal.type === "duplicate" && (match.verdict === "exact_match" || match.verdict === "likely_duplicate") && match.existing.status !== "cancelled";
}

/** What was sent, as one line. Only with a due day: without one, two bills from a payee can't be told apart. */
export function sentKeyOf(bill: Pick<CreateObligationInput, "name" | "payee" | "dueOn" | "amountMinor">, repeat = 0): string | null {
  const who = vendorKey(bill.payee) ?? vendorKey(bill.name);
  if (!who || !bill.dueOn) return null;
  return [who, bill.dueOn, bill.amountMinor ?? "", ...(repeat > 0 ? [repeat] : [])].join("|").slice(0, 400);
}
