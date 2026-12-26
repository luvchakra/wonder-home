import { beforeEach, describe, expect, it, vi } from "vitest";

const createObligation = vi.hoisted(() => vi.fn());
const matchOnRecord = vi.hoisted(() => vi.fn());
vi.mock("../finance/repository", () => {
  class SentBillExistsError extends Error {}
  return { createObligation, SentBillExistsError };
});
vi.mock("../homebrain/intake-api", async () => ({ matchOnRecord, vendorKey: (await import("../homebrain/rules")).vendorKey }));

import { SentBillExistsError } from "../finance/repository";
import { createSentBill, sentKeyOf } from "./sent-bill";

const client = {} as never;
const bill = { householdId: "h1", name: "Electricity bill", kind: "utility", payee: "BESCOM", amountMinor: 184000, currency: "INR", dueOn: "2027-01-05" } as const;
const how = { timezone: "Asia/Kolkata", now: new Date("2027-01-01T00:00:00Z") };
const match = (verdict: string, status = "received") => ({ verdict, existingId: "b1", existing: { status }, proposal: { type: "duplicate" }, message: "" });

describe("one bill from two copies arriving together (11-017)", () => {
  beforeEach(() => vi.resetAllMocks());

  it("reads the same bill under two titles as one thing", () => {
    expect(sentKeyOf(bill)).toBe(sentKeyOf({ ...bill, name: "BESCOM January" }));
    expect(sentKeyOf(bill)).not.toBe(sentKeyOf({ ...bill, amountMinor: 1 }));
    expect(sentKeyOf(bill)).not.toBe(sentKeyOf(bill, 1));
    expect(sentKeyOf({ ...bill, dueOn: null })).toBeNull();
  });

  it("does not add the second copy", async () => {
    createObligation.mockRejectedValueOnce(new SentBillExistsError());
    matchOnRecord.mockResolvedValueOnce(match("exact_match"));
    expect(await createSentBill(client, bill, how)).toEqual({ alreadyOn: "b1" });
    expect(createObligation).toHaveBeenCalledTimes(1);
  });

  it("still adds a different bill that shares the payee, day and amount", async () => {
    createObligation.mockRejectedValueOnce(new SentBillExistsError()).mockResolvedValueOnce({ id: "b2" });
    matchOnRecord.mockResolvedValueOnce(match("related_but_different"));
    expect(await createSentBill(client, bill, how)).toEqual({ id: "b2" });
    expect(createObligation.mock.calls[1]![1]).not.toHaveProperty("sentKey");
  });

  it("lets any other failure through", async () => {
    createObligation.mockRejectedValueOnce(new Error("down"));
    await expect(createSentBill(client, bill, how)).rejects.toThrow("down");
    expect(matchOnRecord).not.toHaveBeenCalled();
  });
});
