import { describe, expect, it } from "vitest";

import { executeIntent, undoExecuted, type ExecutionContext } from "../conversation/executor";
import type { HouseholdIntent } from "../conversation/intent";
import { reconcileHouseholdReminders } from "./reconcile";
import { continueRepeatingReminders, listOwnReminders, stopRepeatingReminder } from "./repeating";
import { memoryDatabase } from "./test-support";

/** HOME-19: a reminder that comes back, day after day, as the delivery clock runs it. HOME-28: an "Appointment" on the calendar. */

const H = "h1";
const ist = (local: string) => new Date(`${local}:00+05:30`);
type Row = Record<string, unknown>;
const world = (seed: Record<string, Row[]> = {}) =>
  memoryDatabase({
    households: [{ id: H, timezone: "Asia/Kolkata", region: "IN", currency: "INR", measurement_system: "metric", default_language: "en", status: "active" }],
    household_members: [{ id: "kunal", household_id: H, profile_id: "p1", member_type: "adult", status: "active", display_name: "Kunal", date_of_birth: null }],
    household_roles: [{ household_id: H, member_id: "kunal", role: "head" }],
    ...seed,
  });
type Db = ReturnType<typeof world>;
const context = (db: Db, at: string) => ({ supabase: db.client, admin: db.client, householdId: H, actorMemberId: "kunal", timezone: "Asia/Kolkata", now: ist(at) }) as unknown as ExecutionContext;
const pills = (parameters: Row = {}): HouseholdIntent => ({
  action: "set_reminder", actorMemberId: "kunal", target: { kind: "outcome", reference: "reminders" }, confidence: 0.9, channel: "text",
  utterance: "remind me to take pills every day at 9am", parameters: { what: "take pills", when: "2026-12-25", time: "9am", repeat: "every day", ...parameters },
});
type Reminder = { id: string; scheduled_for: string; status: string; thread_key: string; decision_factors: Row };
const rows = (db: Db) => (db.tables.notifications ?? []) as unknown as Reminder[];
const waiting = (db: Db, now: string) => rows(db).filter((row) => row.status === "generated" && Date.parse(row.scheduled_for) > ist(now).getTime());
/** One tick of the clock: the next day is made, then what is due goes out. */
async function tick(db: Db, at: string) {
  await continueRepeatingReminders(db.client, ist(at));
  for (const row of rows(db)) if (row.status === "generated" && Date.parse(row.scheduled_for) <= ist(at).getTime()) row.status = "delivered";
}

describe("take pills every day", () => {
  it("comes every day, one waiting ahead at a time, and yesterday's leaves when today's arrives", async () => {
    const db = world();
    const done = await executeIntent(pills(), context(db, "2026-12-24T23:00"));
    expect(done.ok && done.text).toMatch(/I will remind you every day at 9am to \*\*take pills\*\*, starting tomorrow \(Fri 25 Dec\)/);
    expect(rows(db)).toMatchObject([{ scheduled_for: ist("2026-12-25T09:00").toISOString(), status: "generated" }]);
    for (const day of ["25", "26", "27"]) {
      await tick(db, `2026-12-${day}T08:55`);
      await tick(db, `2026-12-${day}T09:00`);
      await tick(db, `2026-12-${day}T09:05`);
      expect(waiting(db, `2026-12-${day}T09:05`)).toHaveLength(1);
      expect(rows(db).filter((row) => row.status === "delivered").map((row) => row.scheduled_for)).toEqual([ist(`2026-12-${day}T09:00`).toISOString()]);
    }
    expect(rows(db).map((row) => row.scheduled_for)).toEqual(["25", "26", "27", "28"].map((day) => ist(`2026-12-${day}T09:00`).toISOString()));
  });

  it("carries on after a day is dismissed or done, and after days the clock was down sends none of them", async () => {
    const db = world();
    await executeIntent(pills(), context(db, "2026-12-24T23:00"));
    db.tables.notifications![0]!.status = "dismissed";
    await tick(db, "2026-12-29T12:00");
    expect(rows(db).map((row) => [row.status, row.scheduled_for])).toEqual([
      ["dismissed", ist("2026-12-25T09:00").toISOString()],
      ["generated", ist("2026-12-30T09:00").toISOString()],
    ]);
  });

  it("ends on its last day", async () => {
    const db = world();
    await executeIntent(pills({ repeat: "every day for 2 days" }), context(db, "2026-12-24T23:00"));
    for (const day of ["25", "26", "27", "28"]) await tick(db, `2026-12-${day}T09:00`);
    expect(rows(db)).toHaveLength(2);
  });

  it("Stop repeating and Undo end it for good, even once that day was dismissed", async () => {
    for (const how of ["stop", "undo"] as const) {
      const db = world();
      const done = await executeIntent(pills(), context(db, "2026-12-24T23:00"));
      if (!done.ok) throw new Error(done.reason);
      db.tables.notifications![0]!.status = "dismissed";
      if (how === "stop") expect(await stopRepeatingReminder(db.client, { householdId: H, memberId: "kunal", series: done.result!.series as string })).toBe(true);
      else expect(await undoExecuted({ actionId: "a", actionType: "set_reminder", result: done.result! }, context(db, "2026-12-25T09:01"))).toMatchObject({ ok: true });
      await tick(db, "2026-12-25T09:05");
      expect(rows(db)).toHaveLength(1);
      expect(rows(db)[0]!.status).toBe("resolved");
    }
  });

  it("does not go on for someone who has left the household", async () => {
    const db = world();
    await executeIntent(pills(), context(db, "2026-12-24T23:00"));
    db.tables.household_members![0]!.status = "inactive";
    await tick(db, "2026-12-25T09:00");
    expect(rows(db)).toHaveLength(1);
  });
});

describe("an event filed as Appointment", () => {
  const drive = { id: "drive", household_id: H, title: "Vaccination drive in the clubhouse", kind: "appointment", status: "planned", all_day: false, starts_at: ist("2026-12-26T11:00").toISOString(), ends_at: ist("2026-12-26T12:00").toISOString(), owner_member_id: "kunal", recurrence: null };
  const about = async (seed: Record<string, Row[]>, missing: string[] = []) => {
    const db = memoryDatabase({ ...world().tables, family_events: [drive], ...seed }, missing);
    await reconcileHouseholdReminders(db.client, H, { now: ist("2026-12-26T09:00"), force: true, adapters: {} as never });
    return rows(db).filter((row) => row.thread_key.startsWith("family_event:"));
  };

  it("is reminded about when no Health appointment stands behind it", async () => {
    expect(await about({})).toHaveLength(1);
  });

  it("is left to Health when one does, and when that could not be read", async () => {
    expect(await about({ health_appointments: [{ id: "a1", household_id: H, family_event_id: "drive" }] })).toHaveLength(0);
    expect(await about({}, ["health_appointments"])).toHaveLength(0);
  });
});

describe("stopping a reminder by saying so (HOME-38)", () => {
  const stop = (reminderId?: string): HouseholdIntent => ({ ...pills(), action: "stop_reminder", utterance: "stop reminding me to take pills", parameters: { what: "take pills", ...(reminderId ? { reminderId } : {}) } });
  const mine = (db: Db) => listOwnReminders(db.client, { householdId: H, memberId: "kunal" });

  it("lists a repeating reminder once, with when it comes, and never somebody else's", async () => {
    const db = world();
    await executeIntent(pills(), context(db, "2026-12-24T23:00"));
    await tick(db, "2026-12-25T09:00");
    db.tables.notifications!.push({ ...rows(db)[0]!, id: "hers", recipient_member_id: "upasana", decision_factors: { series: "other", continueAt: "2026-12-27T03:30:00Z" } });
    expect(rows(db)).toHaveLength(3);
    expect(await mine(db)).toMatchObject([{ what: "take pills", when: "every day at 9am" }]);
  });

  it("ends every day of it, even once that day was dismissed, and Undo brings it back daily", async () => {
    const db = world();
    await executeIntent(pills(), context(db, "2026-12-24T23:00"));
    rows(db)[0]!.status = "dismissed";
    const [one] = await mine(db);
    const done = await executeIntent(stop(one!.id), context(db, "2026-12-25T08:50"));
    expect(done.ok && done.text).toMatch(/Stopped\. I won't remind you to \*\*take pills\*\* any more/);
    // The clock passes its time while it is ended, and lets it go.
    await tick(db, "2026-12-25T09:00");
    expect(waiting(db, "2026-12-25T09:00")).toHaveLength(0);
    expect(await mine(db)).toEqual([]);
    const back = await undoExecuted({ actionId: "a", actionType: "stop_reminder", result: done.ok ? done.result : {} }, context(db, "2026-12-25T09:01"));
    expect(back).toMatchObject({ ok: true });
    await tick(db, "2026-12-25T09:05");
    expect(waiting(db, "2026-12-25T09:05")).toMatchObject([{ scheduled_for: ist("2026-12-26T09:00").toISOString() }]);
  });

  it("cancels one that comes once, and changes nothing for one that isn't there", async () => {
    const db = world();
    await executeIntent({ ...pills({ what: "call the bank", when: "tomorrow", repeat: undefined }), utterance: "remind me to call the bank tomorrow at 9am" }, context(db, "2026-12-24T23:00"));
    expect(await executeIntent(stop(), context(db, "2026-12-24T23:01"))).toMatchObject({ ok: false, sayAsIs: true });
    expect(await executeIntent(stop("someone-else"), context(db, "2026-12-24T23:01"))).toMatchObject({ ok: false });
    expect(waiting(db, "2026-12-24T23:01")).toHaveLength(1);
    const [one] = await mine(db);
    expect(await executeIntent(stop(one!.id), context(db, "2026-12-24T23:02"))).toMatchObject({ ok: true, text: "Cancelled your reminder to **call the bank**." });
    expect(waiting(db, "2026-12-24T23:02")).toHaveLength(0);
  });
});
