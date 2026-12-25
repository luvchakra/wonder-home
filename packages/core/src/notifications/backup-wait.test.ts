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
    const here = { children: ["asmi"], pets: ["rowdy"] };
    for (const key of ["finance.bills_paid", "school.homework_done", "pets.fed", "school.homework_done.asmi", "pets.vet.rowdy"]) expect(reachesBackup(key, here), key).toBe(true);
    // Not a reminder's outcome, nobody here by that name, or a child's name on a pet's entry.
    for (const key of ["laundry.ready", "meals.dinner_ready", "pets.fed.gone", "pets.fed.asmi", "finance.bills_paid.asmi", "kids.room_tidy.asmi"]) expect(reachesBackup(key, here), key).toBe(false);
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

describe("set for one child or one pet (02-012)", () => {
  type Held = { outcome_key: string; primary_member_id: string; backup_member_id: string | null };
  /** Who has been told, in order, over the day a dose and a worksheet are due. */
  async function told(held: Held[], playbook: Record<string, unknown>[] = [], renamed = false) {
    const member = (id: string, type = "adult") => ({ id, household_id: H, profile_id: `p-${id}`, member_type: type, status: "active", display_name: id[0]!.toUpperCase() + id.slice(1) });
    const db = memoryDatabase({
      households: [{ id: H, timezone: "Asia/Kolkata", region: "IN", currency: "INR", measurement_system: "metric", default_language: "en", status: "active" }],
      household_members: [member("kunal"), member("upasana"), member("dadi"), { ...member("asmi", "child"), ...(renamed ? { display_name: "Asmita", setup_name: "Asmi" } : {}) }, member("vir", "child")],
      household_roles: [{ household_id: H, member_id: "kunal", role: "head" }],
      member_guardians: ["asmi", "vir"].map((child) => ({ household_id: H, child_member_id: child, guardian_member_id: "kunal" })),
      responsibilities: held.map((row) => ({ household_id: H, ...row })),
      playbook_items: playbook.map((row, index) => ({ id: `i${index}`, household_id: H, active: true, ...row })),
      pets: [{ id: "r", household_id: H, name: "Rowdy", active: true }, { id: "t", household_id: H, name: "Tiger", active: true }],
      pet_care_needs: [["r", "Rowdy"], ["t", "Tiger"]].map(([id, name]) => ({ id: `food-${id}`, household_id: H, pet_id: id, kind: "food", due_on: "2026-12-10", last_done_on: null, interval_days: null, responsible_member_id: null, created_at: ist("2026-12-01T09:00").toISOString(), pets: { name, active: true } })),
      school_items: ["asmi", "vir"].map((child) => ({ id: `hw-${child}`, household_id: H, child_member_id: child, kind: "homework", title: "Maths", due_at: "2026-12-10T00:00:00.000Z", due_time_known: false, status: "pending" })),
    });
    for (let minute = 0; minute <= 10 * 60; minute += 30) {
      await reconcileHouseholdReminders(db.client, H, { now: new Date(ist("2026-12-10T07:30").getTime() + minute * 60_000), force: true, adapters: {} as never });
    }
    const rows = (db.tables.notifications ?? []) as { recipient_member_id: string; thread_key: string }[];
    return (about: string) => rows.filter((row) => row.thread_key.includes(about)).map((row) => row.recipient_member_id);
  }

  it("reminds the pet's own owner, then its own backup, and leaves the other pet to the shared entry", async () => {
    const who = await told([
      { outcome_key: "pets.fed.rowdy", primary_member_id: "upasana", backup_member_id: "dadi" },
      { outcome_key: "pets.fed", primary_member_id: "kunal", backup_member_id: null },
    ]);
    expect(who("food-r")).toEqual(["upasana", "dadi"]);
    expect(who("food-t")).toEqual(["kunal"]);
  });

  it("uses the wait saved on that pet's own entry", async () => {
    const held = [{ outcome_key: "pets.fed.rowdy", primary_member_id: "upasana", backup_member_id: "dadi" }];
    expect((await told(held, [{ outcome_key: "pets.fed.rowdy", escalation: { afterHours: 20 } }]))("food-r")).toEqual(["upasana"]);
  });

  it("asks the adult keeping an eye on a child's own homework, never the child, and the guardian for the other child", async () => {
    const who = await told([{ outcome_key: "school.homework_done.asmi", primary_member_id: "asmi", backup_member_id: "upasana" }]);
    expect(who("hw-asmi")).toEqual(["upasana"]);
    expect(who("hw-vir")).toEqual(["kunal"]);
  });

  it("still does after the child is renamed (02-013)", async () => {
    const who = await told([{ outcome_key: "school.homework_done.asmi", primary_member_id: "dadi", backup_member_id: "upasana" }], [], true);
    expect(who("hw-asmi")).toEqual(["dadi", "upasana"]);
  });

  it("reminds an adult who holds one child's homework, then its backup", async () => {
    const who = await told([{ outcome_key: "school.homework_done.asmi", primary_member_id: "dadi", backup_member_id: "upasana" }]);
    expect(who("hw-asmi")).toEqual(["dadi", "upasana"]);
  });
});
