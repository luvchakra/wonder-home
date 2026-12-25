import { describe, expect, it } from "vitest";

import { backupStepMinutes, backupWaitFor, backupWaits, channelStepMinutes, reachesBackup } from "./backup-wait";
import { REMINDER_POLICIES } from "./policies";
import { reconcileHouseholdReminders } from "./reconcile";
import { memoryDatabase } from "./test-support";

const H = "h1";
const ist = (local: string) => new Date(`${local}:00+05:30`);

describe("how long before the backup is told (02-011)", () => {
  it("reads whole hours within a day, and nothing else", () => {
    const waits = backupWaits([
      { outcome_key: "bills.paid", escalation: { afterHours: 6 } },
      { outcome_key: "pets.fed", escalation: {} },
      { outcome_key: "pets.vet", escalation: { afterHours: 0 } },
      { outcome_key: "pets.walked", escalation: { afterHours: 48 } },
      { outcome_key: "pets.litter", escalation: { afterHours: "3" } },
      { outcome_key: "kids.school_bag", escalation: null },
    ]);
    expect([...waits]).toEqual([["bills.paid", 360]]);
    expect(backupWaitFor(["finance.bills_paid", "bills.paid"], waits)).toBe(360);
    expect(backupWaitFor(["pets.fed"], waits)).toBeUndefined();
  });

  it("takes the place of the policy's wait, never adds a backup to a kind without one", () => {
    expect(backupStepMinutes({ category: "bills" })).toBe(REMINDER_POLICIES.bills.escalation!.afterMinutes);
    expect(backupStepMinutes({ category: "bills", backupAfterMinutes: 60 })).toBe(60);
    expect(backupStepMinutes({ category: "meals", backupAfterMinutes: 60 })).toBeNull();
  });

  it("keeps the person's own second channel ahead of the backup", () => {
    expect(channelStepMinutes({ category: "bills" })).toBe(REMINDER_POLICIES.bills.channelEscalation!.afterMinutes);
    expect(channelStepMinutes({ category: "bills", backupAfterMinutes: 60 })).toBe(30);
    expect(channelStepMinutes({ category: "bills", backupAfterMinutes: 1440 })).toBe(REMINDER_POLICIES.bills.channelEscalation!.afterMinutes);
    expect(channelStepMinutes({ category: "meals", backupAfterMinutes: 60 })).toBeNull();
  });

  it("is offered on the entries whose reminders have a backup, and no other", () => {
    expect(["finance.bills_paid", "school.homework_done", "pets.fed"].every(reachesBackup)).toBe(true);
    expect(["laundry.ready", "meals.dinner_ready"].some(reachesBackup)).toBe(false);
  });
});

describe("a whole pass", () => {
  function household(playbook: Record<string, unknown>[]) {
    return memoryDatabase({
      households: [{ id: H, timezone: "Asia/Kolkata", region: "IN", currency: "INR", measurement_system: "metric", default_language: "en", status: "active" }],
      household_members: [
        { id: "kunal", household_id: H, profile_id: "p1", member_type: "adult", status: "active", display_name: "Kunal" },
        { id: "upasana", household_id: H, profile_id: "p2", member_type: "adult", status: "active", display_name: "Upasana" },
      ],
      household_roles: [{ household_id: H, member_id: "kunal", role: "head" }],
      responsibilities: [{ household_id: H, outcome_key: "finance.bills_paid", primary_member_id: "kunal", backup_member_id: "upasana" }],
      obligations: [{ id: "b1", household_id: H, name: "Electricity", kind: "bill", status: "expected", due_on: "2026-12-10", created_at: ist("2026-12-01T09:00").toISOString() }],
      playbook_items: playbook.map((row, index) => ({ id: `i${index}`, household_id: H, active: true, ...row })),
    });
  }
  const START = 12 * 60;
  /** Minutes from the last reminder landing until the backup has one of their own; null if not within the day. */
  async function backupToldAfter(playbook: Record<string, unknown>[]): Promise<number | null> {
    const db = household(playbook);
    const rows = () => (db.tables.notifications ?? []) as { recipient_member_id: string; delivered_at?: string | null; status: string }[];
    for (let minute = 0; minute <= START - 60; minute += 30) {
      const now = new Date(ist("2026-12-10T10:00").getTime() + minute * 60_000);
      await reconcileHouseholdReminders(db.client, H, { now, force: true, adapters: {} as never });
      if (rows().some((row) => row.recipient_member_id === "upasana")) {
        const first = Math.max(...rows().filter((row) => row.recipient_member_id === "kunal" && row.delivered_at).map((row) => Date.parse(row.delivered_at!)));
        return (now.getTime() - first) / 60_000;
      }
    }
    return null;
  }

  it("tells the backup at the household's own wait, sooner or later than usual", async () => {
    const usual = await backupToldAfter([]);
    expect(usual).toBe(REMINDER_POLICIES.bills.escalation!.afterMinutes);
    expect(await backupToldAfter([{ outcome_key: "finance.bills_paid", escalation: { afterHours: 1 } }])).toBe(60);
    expect(await backupToldAfter([{ outcome_key: "finance.bills_paid", escalation: { afterHours: 5 } }])).toBe(300);
  });

  it("ignores a paused entry, and one about something else", async () => {
    const usual = REMINDER_POLICIES.bills.escalation!.afterMinutes;
    expect(await backupToldAfter([{ outcome_key: "finance.bills_paid", escalation: { afterHours: 1 }, active: false }])).toBe(usual);
    expect(await backupToldAfter([{ outcome_key: "pets.fed", escalation: { afterHours: 1 } }])).toBe(usual);
  });
});
