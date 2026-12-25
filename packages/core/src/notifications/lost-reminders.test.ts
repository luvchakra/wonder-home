import { describe, expect, it } from "vitest";

import { reconcileHouseholdReminders } from "./reconcile";
import { billDueToRemind } from "./sources";
import { memoryDatabase } from "./test-support";

/**
 * The reminders that were lost on the live app (2026-12-24): birthdays
 * cancelled at midnight, monthly bills that went quiet, weekly events that
 * reminded once. Each runs the whole pass, tick after tick as the delivery
 * clock does, over an in-memory database.
 */

const H = "h1";
const ist = (local: string) => new Date(`${local}:00+05:30`);
type Row = Record<string, unknown>;

function household(seed: Record<string, Row[]> = {}) {
  return memoryDatabase({
    households: [{ id: H, timezone: "Asia/Kolkata", region: "IN", currency: "INR", measurement_system: "metric", default_language: "en", status: "active" }],
    household_members: [
      { id: "kunal", household_id: H, profile_id: "p1", member_type: "adult", status: "active", display_name: "Kunal", date_of_birth: "1985-12-11", special_occasion_date: "2012-12-10", special_occasion_label: "Wedding anniversary" },
      { id: "upasana", household_id: H, profile_id: "p2", member_type: "adult", status: "active", display_name: "Upasana", date_of_birth: "1986-06-24" },
      { id: "asmi", household_id: H, profile_id: "p3", member_type: "child", status: "active", display_name: "Asmi", date_of_birth: "2016-12-09" },
    ],
    household_roles: [
      { household_id: H, member_id: "kunal", role: "head" },
      { household_id: H, member_id: "upasana", role: "administrator" },
    ],
    member_guardians: [{ household_id: H, child_member_id: "asmi", guardian_member_id: "upasana" }],
    ...seed,
  });
}
type Db = ReturnType<typeof household>;
const pass = (db: Db, at: string) => reconcileHouseholdReminders(db.client, H, { now: ist(at), force: true, adapters: {} as never });
async function passes(db: Db, ...times: string[]) {
  for (const at of times) await pass(db, at);
}
const reminders = (db: Db) => (db.tables.notifications ?? []) as { recipient_member_id: string; thread_key: string; title: string; body: string; status: string; scheduled_for: string; reminder_seq: number }[];
const about = (db: Db, thread: string) => reminders(db).filter((row) => row.thread_key.startsWith(thread));

describe("birthdays and special days", () => {
  it("survives midnight and arrives at 8 that morning, to a guardian and not the child", async () => {
    const db = household();
    await passes(db, "2026-12-08T19:00", "2026-12-09T00:05", "2026-12-09T02:50", "2026-12-09T07:55");
    expect(about(db, "occasion:birthday:asmi")).toMatchObject([{ status: "generated", recipient_member_id: "upasana", title: "Asmi's birthday", body: "Asmi's birthday is today." }]);
    await pass(db, "2026-12-09T08:00");
    expect(about(db, "occasion:birthday:asmi")).toMatchObject([{ status: "delivered", scheduled_for: ist("2026-12-09T08:00").toISOString() }]);
    await pass(db, "2026-12-10T00:05");
    expect(about(db, "occasion:birthday:asmi")[0]!.status).toBe("expired");
  });

  it("tells somebody else about an adult's birthday, and the person themselves about their anniversary", async () => {
    const db = household();
    await pass(db, "2026-12-09T20:00");
    expect(about(db, "occasion:birthday:kunal")).toMatchObject([{ recipient_member_id: "upasana" }]);
    expect(about(db, "occasion:occasion:kunal")).toMatchObject([{ recipient_member_id: "kunal", title: "Wedding anniversary" }]);
  });

  it("comes back next year, and across the new year", async () => {
    const db = household({ household_members: [
      { id: "kunal", household_id: H, profile_id: "p1", member_type: "adult", status: "active", display_name: "Kunal", date_of_birth: null },
      { id: "dadi", household_id: H, profile_id: null, member_type: "adult", status: "active", display_name: "Dadi", date_of_birth: "1950-01-01" },
    ] });
    await pass(db, "2026-12-31T12:00");
    await pass(db, "2027-12-31T12:00");
    expect(about(db, "occasion:birthday:dadi").map((row) => row.thread_key)).toEqual(["occasion:birthday:dadi:2027-01-01", "occasion:birthday:dadi:2028-01-01"]);
  });

  it("never tells anyone twice: the database's copied event is left out, and so is one the household wrote down itself", async () => {
    const day = { household_id: H, kind: "birthday", status: "confirmed", all_day: true, starts_at: ist("2026-12-09T00:00").toISOString(), ends_at: ist("2026-12-10T00:00").toISOString(), title: "Asmi's birthday" };
    const copied = household({ family_events: [{ ...day, id: "e1", owner_member_id: "asmi", external_id: "member_birthday:asmi" }] });
    await pass(copied, "2026-12-09T07:00");
    expect(reminders(copied).filter((row) => row.title === "Asmi's birthday").map((row) => row.thread_key)).toEqual(["occasion:birthday:asmi:2026-12-09"]);
    const written = household({ family_events: [{ ...day, id: "e2", owner_member_id: "kunal", external_id: null }] });
    await pass(written, "2026-12-09T07:00");
    expect(reminders(written).filter((row) => row.title === "Asmi's birthday").map((row) => row.thread_key)).toEqual(["family_event:e2"]);
  });

  it("nobody is reminded of their own birthday when they are the only one here", async () => {
    const db = household({ household_members: [{ id: "kunal", household_id: H, profile_id: "p1", member_type: "adult", status: "active", display_name: "Kunal", date_of_birth: "1985-12-11" }] });
    await pass(db, "2026-12-11T07:00");
    expect(reminders(db)).toEqual([]);
  });
});

describe("all-day events", () => {
  it("an ordinary all-day event reminds that morning, not the night before", async () => {
    const db = household({ family_events: [{ id: "trip", household_id: H, title: "Goa", kind: "travel", status: "planned", all_day: true, starts_at: ist("2026-11-20T00:00").toISOString(), ends_at: ist("2026-11-23T00:00").toISOString(), owner_member_id: "kunal" }] });
    await passes(db, "2026-11-19T12:00", "2026-11-19T23:30", "2026-11-20T00:05");
    expect(about(db, "family_event:trip")).toMatchObject([{ status: "generated", scheduled_for: ist("2026-11-20T08:00").toISOString() }]);
  });
});

describe("repeating events", () => {
  const weekly = { id: "dance", household_id: H, title: "Dance class", kind: "family_time", status: "planned", all_day: false, timezone: "Asia/Kolkata", recurrence: { freq: "weekly" }, starts_at: ist("2026-10-03T17:00").toISOString(), ends_at: ist("2026-10-03T18:00").toISOString(), owner_member_id: "kunal" };

  it("reminds about each week's date, one thread each, long after the first", async () => {
    const db = household({ family_events: [weekly] });
    await passes(db, "2026-11-20T12:00", "2026-11-21T16:00", "2026-11-21T17:00", "2026-11-27T12:00");
    expect(about(db, "family_event:dance")).toMatchObject([
      { thread_key: "family_event:dance:2026-11-21", status: "expired", scheduled_for: ist("2026-11-21T16:00").toISOString() },
      { thread_key: "family_event:dance:2026-11-28", status: "generated", scheduled_for: ist("2026-11-28T16:00").toISOString() },
    ]);
  });

  it("follows one date moved, and says nothing about one called off", async () => {
    const db = household({
      family_events: [weekly],
      event_exceptions: [
        { household_id: H, event_id: "dance", occurrence_date: "2026-11-21", cancelled: false, title: null, starts_at: ist("2026-11-22T10:00").toISOString(), ends_at: ist("2026-11-22T11:00").toISOString() },
        { household_id: H, event_id: "dance", occurrence_date: "2026-11-28", cancelled: true, title: null, starts_at: null, ends_at: null },
      ],
    });
    await passes(db, "2026-11-21T09:00", "2026-11-27T12:00");
    expect(about(db, "family_event:dance")).toMatchObject([{ thread_key: "family_event:dance:2026-11-21", scheduled_for: ist("2026-11-22T09:00").toISOString() }]);
  });
});

describe("unpaid bills", () => {
  const bill = (over: Row): Row => ({ id: "b1", household_id: H, name: "Electricity", payee: null, amount_minor: 30000, currency: "INR", due_on: "2026-10-14", status: "received", responsible_member_id: "kunal", recurrence: "monthly", ...over });

  it("a month nobody marked paid no longer silences the next: it says which is due and which is still open", async () => {
    const db = household({ obligations: [bill({})] });
    await pass(db, "2027-01-11T10:00");
    expect(about(db, "bill:")).toMatchObject([{ thread_key: "bill:b1:2027-01-14:after:2026-10-14", status: "delivered", body: expect.stringContaining("Due in 3 days") }]);
    expect(about(db, "bill:")[0]!.body).toMatch(/14 Oct.* still marked unpaid too/);
    // The old month's amount is never said to be this month's.
    expect(about(db, "bill:")[0]!.body).not.toContain("300");
  });

  it("uses the amount given for that month, and passes over one skipped or already paid", async () => {
    const given = household({ obligations: [bill({})], obligation_periods: [{ household_id: H, obligation_id: "b1", period_label: "2027-01", amount_minor: 45000, currency: "INR" }] });
    await pass(given, "2027-01-11T10:00");
    expect(about(given, "bill:")[0]!.body).toContain("450");
    const onRecord: Record<string, Row[]>[] = [{ obligation_skips: [{ household_id: H, obligation_id: "b1", period_label: "2027-01" }] }, { obligation_history: [{ household_id: H, obligation_id: "b1", period_label: "2027-01", amount_minor: 30000, due_minor: null }] }];
    for (const closed of onRecord) {
      const db = household({ obligations: [bill({})], ...closed });
      await pass(db, "2027-01-11T10:00");
      expect(about(db, "bill:")).toEqual([]);
      await pass(db, "2027-02-08T10:00");
      expect(about(db, "bill:")).toEqual([expect.objectContaining({ thread_key: "bill:b1:2027-02-14:after:2026-10-14", status: "generated" })]);
    }
  });

  it("stays on the list after its due day and follows up once, three days later", async () => {
    const db = household({ obligations: [bill({ due_on: "2026-11-20", recurrence: null })] });
    await passes(db, "2026-11-17T10:00", "2026-11-20T09:00", "2026-11-22T09:00");
    expect(about(db, "bill:")).toMatchObject([{ status: "delivered", reminder_seq: 2 }]);
    await pass(db, "2026-11-23T10:00");
    expect(about(db, "bill:")).toMatchObject([{ status: "delivered", reminder_seq: 3, body: expect.stringContaining("Was due on") }]);
    await passes(db, "2026-11-24T10:00", "2026-11-27T10:00");
    expect(about(db, "bill:")).toMatchObject([{ status: "delivered", reminder_seq: 3 }]);
    // Money never clears because time passed: only once the record shows it settled.
    await passes(db, "2026-11-28T00:05", "2027-02-01T10:00");
    expect(about(db, "bill:")).toMatchObject([{ status: "delivered", reminder_seq: 3 }]);
    db.tables.obligations![0]!.status = "paid";
    await pass(db, "2027-02-01T11:00");
    expect(about(db, "bill:")).toMatchObject([{ status: "resolved" }]);
  });

  it("an unpaid month's reminder stays until the next month's takes its place", async () => {
    const db = household({ obligations: [bill({ due_on: "2026-11-20" })] });
    await passes(db, "2026-11-20T09:00", "2026-11-23T10:00", "2026-12-05T10:00");
    expect(about(db, "bill:")).toMatchObject([{ thread_key: "bill:b1:2026-11-20", status: "delivered" }]);
    await pass(db, "2026-12-17T10:00");
    expect(about(db, "bill:")).toMatchObject([{ thread_key: "bill:b1:2026-11-20", status: "resolved" }, { thread_key: "bill:b1:2026-12-20:after:2026-11-20", status: "delivered" }]);
  });

  it("does not follow up once the due-day reminder was dismissed", async () => {
    const db = household({ obligations: [bill({ due_on: "2026-11-20", recurrence: null })] });
    await passes(db, "2026-11-20T09:00");
    Object.assign(db.tables.notifications![0]!, { status: "dismissed", created_at: ist("2026-11-20T09:00").toISOString() });
    await pass(db, "2026-11-23T10:00");
    expect(about(db, "bill:")).toHaveLength(1);
  });

  it("asks the backup once, even when the follow-up comes", async () => {
    const db = household({ obligations: [bill({ due_on: "2026-11-20", recurrence: null })], responsibilities: [{ household_id: H, outcome_key: "bills.paid", primary_member_id: "kunal", backup_member_id: "upasana" }] });
    await passes(db, "2026-11-20T09:00");
    Object.assign(db.tables.notifications![0]!, { delivered_at: ist("2026-11-20T09:00").toISOString() });
    await passes(db, "2026-11-20T12:05");
    const backup = () => reminders(db).filter((row) => row.recipient_member_id === "upasana" && row.thread_key.startsWith("bill:"));
    expect(backup()).toMatchObject([{ status: "delivered", reminder_seq: 2 }]);
    await passes(db, "2026-11-23T10:00", "2026-11-23T14:00");
    expect(backup()).toMatchObject([{ status: "delivered", reminder_seq: 2 }]);
  });

  it("never brings back a flood of old bills", async () => {
    // The live household's open bills on 2026-12-24.
    const db = household({
      obligations: [
        bill({ id: "a", due_on: "2026-10-01" }), bill({ id: "b", due_on: "2026-10-14" }), bill({ id: "c", due_on: "2026-11-02", recurrence: null }),
        bill({ id: "d", due_on: "2026-11-05" }), bill({ id: "e", due_on: "2026-11-10" }), bill({ id: "f", due_on: "2026-11-24", amount_minor: null, currency: null, status: "expected" }),
      ],
    });
    await pass(db, "2026-12-24T21:00");
    expect(about(db, "bill:").filter((row) => row.status !== "generated").map((row) => row.thread_key)).toEqual(["bill:f:2026-12-24:after:2026-11-24"]);
  });

  it("a one-off bill long past stays with the Bills screen", () => {
    expect(billDueToRemind({ due_on: "2026-11-02", recurrence: null }, "2026-12-24")).toEqual({ dueOn: "2026-11-02", onlyIfOpen: true });
    expect(billDueToRemind({ due_on: "2026-12-17", recurrence: "one_off" }, "2026-12-24")).toEqual({ dueOn: "2026-12-17", onlyIfOpen: false });
  });
});

describe("a read that fails", () => {
  it("never clears the reminders it could not check", async () => {
    const db = household({ obligations: [{ id: "b1", household_id: H, name: "Water", payee: null, amount_minor: null, currency: null, due_on: "2026-11-20", status: "received", responsible_member_id: "kunal", recurrence: null }] });
    await pass(db, "2026-11-20T09:00");
    const broken = memoryDatabase(db.tables, ["obligations"]);
    await reconcileHouseholdReminders(broken.client, H, { now: ist("2026-11-20T10:00"), force: true, adapters: {} as never });
    expect(broken.tables.notifications).toMatchObject([{ status: "delivered" }]);
  });
});

describe("everyone invited to a family event (HOME-30)", () => {
  const dinner = { id: "dinner", household_id: H, title: "Family dinner", kind: "family_time", status: "planned", all_day: false, visibility: "household", starts_at: ist("2026-11-21T19:00").toISOString(), ends_at: ist("2026-11-21T21:00").toISOString(), owner_member_id: "upasana" };
  const on = (member_id: string, response = "unknown") => ({ household_id: H, event_id: "dinner", member_id, response });
  const told = (db: Db, status = "generated") => about(db, "family_event:dinner").filter((row) => row.status === status).map((row) => row.recipient_member_id).sort();

  it("reminds the owner and each person on it once, a child with an account too, but nobody who declined", async () => {
    const db = household({ family_events: [dinner], event_participants: [on("upasana", "yes"), on("kunal", "no"), on("asmi", "maybe")] });
    await passes(db, "2026-11-21T09:00", "2026-11-21T09:10");
    expect(told(db)).toEqual(["asmi", "upasana"]);
    await pass(db, "2026-11-21T18:00");
    expect(told(db, "delivered")).toEqual(["asmi", "upasana"]);
  });

  it("follows somebody declining or being added", async () => {
    const db = household({ family_events: [dinner], event_participants: [on("kunal")] });
    await pass(db, "2026-11-21T09:00");
    expect(told(db)).toEqual(["kunal", "upasana"]);
    db.tables.event_participants = [on("kunal", "no"), on("asmi")];
    await pass(db, "2026-11-21T09:10");
    expect(told(db)).toEqual(["asmi", "upasana"]);
  });

  it("keeps a private event to its owner, and an event nobody owns to those invited, not the Admin", async () => {
    const hidden = household({ family_events: [{ ...dinner, visibility: "private" }], event_participants: [on("kunal")] });
    await pass(hidden, "2026-11-21T09:00");
    expect(told(hidden)).toEqual(["upasana"]);
    const unowned = household({ family_events: [{ ...dinner, owner_member_id: null }], event_participants: [on("upasana")] });
    await pass(unowned, "2026-11-21T09:00");
    expect(told(unowned)).toEqual(["upasana"]);
  });
});
