import { describe, expect, it } from "vitest";

import { CHANNEL_ADAPTERS, type ChannelAdapter, type DeliveryChannel } from "./channels";
import { createNotification, type NotifyInput } from "./create";
import { heldUntil } from "./deliver";
import { memoryDatabase } from "./test-support";

/**
 * A notice about something that just happened used to go out on email, push and
 * WhatsApp at once, whatever the Quiet hours card said (2026-12-24). It stays
 * in the app and the rest waits for the morning.
 */
const NIGHT = new Date("2026-12-24T17:30:00Z"); // 23:00 in Kolkata
const MORNING = "2026-12-25T01:30:00.000Z"; // 07:00 in Kolkata

function home(over: { own?: { from: number; until: number }; householdQuiet?: boolean; type?: string } = {}) {
  const sent: string[] = [];
  const db = memoryDatabase({
    households: [{ id: "h1", timezone: "Asia/Kolkata", region: "IN", currency: "INR", measurement_system: "metric", default_language: "en" }],
    household_members: [{ id: "m1", profile_id: "u1", member_type: over.type ?? "adult", date_of_birth: null }],
    notification_preferences: [
      { member_id: "m1", channel: "email", enabled: true, quiet_from: null, quiet_until: null, target: null },
      ...(over.own ? [{ member_id: "m1", channel: "in_app", enabled: true, quiet_from: over.own.from, quiet_until: over.own.until, target: null }] : []),
    ],
    policies: over.householdQuiet ? [{ household_id: "h1", category: "notifications", name: "Quiet hours", active: true, rule: { quietFromHour: 22, quietUntilHour: 7 } }] : [],
    notification_channel_mutes: [],
    push_subscriptions: [],
    notification_events: [],
    notifications: [],
    jobs: [],
  });
  (db.client as unknown as { auth: unknown }).auth = { admin: { getUserById: async () => ({ data: { user: { email: "someone@example.com", email_confirmed_at: "2026-01-01" } } }) } };
  const adapters = { ...CHANNEL_ADAPTERS, email: { channel: "email", live: true, async send(n) { sent.push(n.title); return { ok: true }; } } as ChannelAdapter } as Record<DeliveryChannel, ChannelAdapter>;
  const notify = (riskLevel: "low" | "high", factors: Record<string, unknown> = {}, now = NIGHT) =>
    createNotification(
      db.client,
      {
        householdId: "h1",
        decision: { kind: "notify", recipientMemberId: "m1", type: "action", threadKey: "guests:e1", updatesExistingThread: false, deliverAt: now, impact: "", action: { action: "open" }, factors: { riskLevel, ...factors } },
        title: "Two replies",
        body: "To Diwali dinner",
        category: "family",
        reason: "reminder",
      } as unknown as NotifyInput,
      { now, adapters },
    );
  return { sent, notify, jobs: () => db.tables.jobs ?? [], rows: () => db.tables.notifications ?? [] };
}

describe("a notice in someone's quiet hours", () => {
  it("is in the app at once and goes out when their own quiet hours end", async () => {
    const at = home({ own: { from: 22, until: 7 } });
    await at.notify("low");
    expect(at.rows()).toHaveLength(1);
    expect(at.sent).toEqual([]);
    expect(at.jobs()).toEqual([expect.objectContaining({ kind: "notification.retry", run_after: MORNING, payload: expect.objectContaining({ channel: "email" }) })]);
  });

  it("follows the household's quiet hours for someone who set none, and their own over the household's", async () => {
    const household = home({ householdQuiet: true });
    await household.notify("low");
    expect(household.jobs()).toHaveLength(1);
    const own = home({ householdQuiet: true, own: { from: 1, until: 5 } });
    await own.notify("low");
    expect(own.sent).toEqual(["Two replies"]);
  });

  it("holds a child's by their age", async () => {
    const child = home({ type: "child" });
    await child.notify("low");
    expect(child.sent).toEqual([]);
    expect(child.jobs()).toHaveLength(1);
  });

  it("still goes at once when it is urgent, or outside quiet hours", async () => {
    const at = home({ own: { from: 22, until: 7 } });
    await at.notify("high");
    expect(at.sent).toHaveLength(1);
    const due = home({ own: { from: 22, until: 7 } });
    await due.notify("low", { urgent: true });
    expect(due.sent).toHaveLength(1);
    const noon = home({ own: { from: 22, until: 7 } });
    await noon.notify("low", {}, new Date("2026-12-24T06:30:00Z"));
    expect(noon.sent).toHaveLength(1);
    expect(noon.jobs()).toHaveLength(0);
  });

  it("waits for the later of two windows that overlap", () => {
    const window = (from: number, until: number) => ({ fromMinute: from * 60, untilMinute: until * 60 });
    expect(heldUntil(NIGHT, [window(22, 7), window(6, 9)], "Asia/Kolkata").toISOString()).toBe("2026-12-25T03:30:00.000Z");
    expect(heldUntil(NIGHT, [null], "Asia/Kolkata")).toBe(NIGHT);
  });
});
