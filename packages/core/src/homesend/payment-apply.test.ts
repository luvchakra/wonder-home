import { beforeEach, describe, expect, it, vi } from "vitest";

import { readPaymentProof } from "../homebrain/intake/payment-proof";
import { memoryDatabase } from "../notifications/test-support";

vi.mock("../api/audit", () => ({ auditChange: vi.fn(async () => undefined) }));
const { settlePaymentProof } = await import("./payment-apply");

/** Two messages about one payment (2026-12-26): the second one marked next month's bill paid, or doubled the spend. */
const H = "h1";
const now = new Date("2026-11-20T10:00:00Z");
const SMS = "Rs.1240.00 debited from A/c XX1234 on 20-11-26 to VPA bescom@hdfcbank BESCOM. UPI Ref No 512345678901";
const SCREENSHOT = "Paid to BESCOM ₹1,240 20 Nov 2026 UPI transaction ID 512345678901";

function home(bill: Record<string, unknown> = {}) {
  const db = memoryDatabase({
    households: [{ id: H, timezone: "Asia/Kolkata", owner_member_id: "m1" }],
    obligations: [{ id: "b1", household_id: H, name: "Electricity", payee: "BESCOM", kind: "utility", status: "expected", due_on: "2026-11-10", recurrence: "monthly", amount_minor: 124000, currency: "INR", ...bill }],
    obligation_history: [], obligation_periods: [], obligation_skips: [], obligation_autopay_runs: [], spend_anomalies: [], homesend_changes: [], home_send_items: [],
  });
  const send = async (id: string, text: string) => {
    const read = readPaymentProof(text);
    if (!read.proof) throw new Error(`not read as a payment: ${read.reason}`);
    db.tables.home_send_items!.push({ id, household_id: H, status: "classified", updated_at: "t", created_by_member_id: "m1", understanding: { payment: read.proof } });
    return settlePaymentProof(db.client, H, id, now, null);
  };
  return { db, send, bill: () => db.tables.obligations!.find((row) => row.id === "b1")! };
}

describe("a second message about one payment", () => {
  beforeEach(() => vi.clearAllMocks());

  it("leaves next month's bill alone, and records nothing twice", async () => {
    const { db, send, bill } = home();
    expect(await send("i1", SMS)).toBe("paid");
    expect(bill()).toMatchObject({ due_on: "2026-12-10", status: "expected" });
    expect(await send("i2", SCREENSHOT)).toBe("paid");
    expect(bill()).toMatchObject({ due_on: "2026-12-10", status: "expected" });
    expect(db.tables.obligations).toHaveLength(1);
    expect(db.tables.obligation_history).toHaveLength(1);
    expect(db.tables.home_send_items![1]).toMatchObject({ status: "routed", routed_id: "b1" });
    expect(db.tables.homesend_changes).toHaveLength(1);
  });

  it("is seen without a reference, by payee, amount and day", async () => {
    const { db, send, bill } = home();
    await send("i1", SMS.replace(/ UPI Ref.*/, ""));
    await send("i2", "Paid to BESCOM Rs 1240 on 21 Nov 2026 by UPI");
    expect(bill().due_on).toBe("2026-12-10");
    expect(db.tables.obligation_history).toHaveLength(1);
  });

  it("is seen when a person had marked the bill paid", async () => {
    const { db, send, bill } = home({ due_on: "2026-12-10", amount_minor: null, currency: null });
    db.tables.obligation_history!.push({ obligation_id: "b1", household_id: H, period_label: "2026-11", amount_minor: 124000, currency: "INR", paid_on: "2026-11-19", payee: "BESCOM" });
    await send("i1", SMS);
    expect(bill().due_on).toBe("2026-12-10");
    expect(db.tables.obligations).toHaveLength(1);
  });

  it("keeps two real payments to one shop apart", async () => {
    const { db, send } = home();
    const shop = (day: string, ref: string) => `Paid to Ravi Stores ₹500 ${day} Nov 2026 UPI transaction ID ${ref}`;
    await send("i1", shop("20", "600000000001"));
    await send("i2", shop("20", "600000000002"));
    await send("i3", "Paid to Ravi Stores Rs 500 on 19 Nov 2026 by UPI");
    expect(db.tables.obligations).toHaveLength(4);
  });
});
