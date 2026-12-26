import { beforeEach, describe, expect, it, vi } from "vitest";

import { memoryDatabase } from "../notifications/test-support";

/** A cancelled or moved appointment left its old entry on the family's calendar (2026-12-24). */
vi.mock("../api/audit", () => ({ auditChange: vi.fn(async () => undefined) }));
const adminClient = vi.fn((): unknown => {
  throw new Error("no server key here");
});
vi.mock("../db/admin", () => ({ createAdminClient: () => adminClient() }));

const { rescheduleAppointment, sameLength, setAppointmentStatus, updateAppointment } = await import("./appointments");
const { candidatesFor } = await import("./reminders");
const { chooseRecipient } = await import("../notifications/decide");

const actor = { householdId: "h1", memberId: "kunal" };
const appointment = {
  id: "a1", household_id: "h1", member_id: "asmi", appointment_type: "dentist", status: "confirmed", privacy_scope: "household_operational",
  starts_at: "2026-12-28T05:30:00.000Z", ends_at: "2026-12-28T06:00:00.000Z", remind_advance: true, remind_preparation: false, remind_day_of: true, calendar_sync: true, family_event_id: "e1",
};
const event = (id: string, title: string) => ({ id, household_id: "h1", title, kind: "appointment", status: "planned", owner_member_id: "asmi", starts_at: appointment.starts_at, ends_at: appointment.ends_at, visibility: "household" });
const seed = () => memoryDatabase({ households: [{ id: "h1", timezone: "Asia/Kolkata" }], health_appointments: [appointment], family_events: [event("e1", "Asmi — appointment"), event("e2", "School pickup")], schedule_conflicts: [], school_items: [] });

describe("an appointment and its calendar entry", () => {
  beforeEach(() => {
    adminClient.mockClear();
  });

  it("takes the entry off when the appointment is cancelled, and no other", async () => {
    const db = seed();
    await setAppointmentStatus(db.client, actor, "a1", "cancelled");
    expect(db.tables.family_events!.map((row) => row.status)).toEqual(["cancelled", "planned"]);
  });

  it("takes the entry off when the appointment stops being for the whole household (HOME-65)", async () => {
    const db = seed();
    const changed = await updateAppointment(db.client, actor, "a1", { privacyScope: "private", notes: null });
    expect(changed.familyEventId).toBeNull();
    expect(db.tables.family_events!.map((row) => row.status)).toEqual(["cancelled", "planned"]);
    const kept = seed();
    await updateAppointment(kept.client, actor, "a1", { privacyScope: "household_operational" });
    expect(kept.tables.family_events![0]!.status).toBe("planned");
  });

  it("takes the end away when asked to, and keeps the length when not", async () => {
    const at = { memberDisplayName: "Asmi", startsAt: "2026-12-30T10:00:00.000Z" };
    expect((await rescheduleAppointment(seed().client, actor, "a1", { ...at, endsAt: null })).appointment.endsAt).toBeNull();
    expect((await rescheduleAppointment(seed().client, actor, "a1", at)).appointment.endsAt).toBe("2026-12-30T10:30:00.000Z");
  });

  it("keeps it when the appointment is done", async () => {
    const db = seed();
    await setAppointmentStatus(db.client, actor, "a1", "completed");
    expect(db.tables.family_events![0]!.status).toBe("planned");
  });

  it("moves the same entry, for as long as before, without calling it a clash with itself", async () => {
    const db = seed();
    const result = await rescheduleAppointment(db.client, actor, "a1", { memberDisplayName: "Asmi", startsAt: "2026-12-30T10:00:00.000Z" });
    expect(db.tables.family_events).toHaveLength(2);
    expect(db.tables.family_events![0]).toMatchObject({ id: "e1", status: "planned", starts_at: "2026-12-30T10:00:00.000Z", ends_at: "2026-12-30T10:30:00.000Z" });
    expect(result.appointment).toMatchObject({ familyEventId: "e1", endsAt: "2026-12-30T10:30:00.000Z" });
    expect(result.duplicateOf).toBeNull();
    const near = await rescheduleAppointment(seed().client, actor, "a1", { memberDisplayName: "Asmi", startsAt: "2026-12-28T05:45:00.000Z" });
    expect(near.conflicts.map((conflict) => conflict.with.id)).toEqual(["e2"]);
  });

  it("changes it for a guardian whose own session may not", async () => {
    const db = seed();
    const refused = { from: (table: string) => (table === "family_events" ? memoryDatabase({ family_events: [] }).client.from(table) : db.client.from(table)) } as never;
    adminClient.mockReturnValueOnce(db.client);
    await setAppointmentStatus(refused, actor, "a1", "cancelled");
    expect(db.tables.family_events![0]!.status).toBe("cancelled");
  });

  it("keeps the clash for the household through the server, naming nothing private, and closes it when the visit moves", async () => {
    const db = seed();
    db.tables.family_events!.push({ ...event("e3", "Surprise party"), visibility: "private" });
    adminClient.mockReturnValue(db.client);
    const booked = await rescheduleAppointment(db.client, actor, "a1", { memberDisplayName: "Asmi", startsAt: "2026-12-28T05:45:00.000Z" });
    expect(booked.conflicts).toHaveLength(2);
    expect(db.tables.schedule_conflicts).toEqual([expect.objectContaining({ left_id: booked.appointment.id, right_id: "e2", right_label: "School pickup" })]);
    // What the database fills in on its own.
    db.tables.schedule_conflicts![0]!.status = "open";
    db.tables.health_appointments!.find((row) => row.id === booked.appointment.id)!.status = "proposed";
    await setAppointmentStatus(db.client, actor, booked.appointment.id, "confirmed");
    expect(db.tables.schedule_conflicts![0]!.status).toBe("open");
    await setAppointmentStatus(db.client, actor, booked.appointment.id, "cancelled");
    expect(db.tables.schedule_conflicts![0]!.status).toBe("stale");
    adminClient.mockReset();
    adminClient.mockImplementation(() => {
      throw new Error("no server key here");
    });
  });

  it("keeps no end when there was none", () => {
    expect(sameLength({ startsAt: appointment.starts_at, endsAt: null }, "2026-12-30T10:00:00.000Z")).toBeNull();
  });
});

describe("who a health reminder is for", () => {
  const family = (type: string, guardians: string[]) =>
    memoryDatabase({
      households: [{ id: "h1", timezone: "Asia/Kolkata" }],
      household_members: [{ id: "asmi", member_type: type, profile_id: "p1" }],
      member_guardians: guardians.map((id) => ({ household_id: "h1", child_member_id: "asmi", guardian_member_id: id })),
      notification_preferences: [{ member_id: "kunal", channel: "in_app", quiet_from: 22, quiet_until: 7, quiet_from_minute: 0, quiet_until_minute: 0 }],
    }).client;

  it("is the parent for a child with their own sign-in, with the parent's quiet hours", async () => {
    const chosen = chooseRecipient(await candidatesFor(family("child", ["kunal"]), "h1", "asmi"));
    expect(chosen).toMatchObject({ memberId: "kunal", availability: { quiet: { fromMinute: 1320, untilMinute: 420 } } });
  });

  it("is the child only when no guardian is on record, and an adult themselves", async () => {
    expect(chooseRecipient(await candidatesFor(family("child", []), "h1", "asmi"))?.memberId).toBe("asmi");
    expect(chooseRecipient(await candidatesFor(family("adult", ["kunal"]), "h1", "asmi"))?.memberId).toBe("asmi");
  });
});
