import { describe, expect, it } from "vitest";

import { memoryDatabase } from "../notifications/test-support";
import { loadEvent, planningGaps, readInviteLink } from "./event-detail";

const now = new Date("2026-10-17T10:00:00Z");
const base = {
  kind: "birthday" as const,
  status: "planned" as const,
  endsAt: new Date("2026-10-20T12:00:00Z"),
  location: null,
  notes: null,
  participants: [] as { memberId: string; response: "unknown" | "yes" | "no" | "maybe"; required: boolean }[],
  guests: [] as never[],
  inviteToken: null,
};

describe("planningGaps", () => {
  it("asks for a place, who is coming, what to know and a link for a bare birthday", () => {
    expect(planningGaps(base, now)).toEqual(["where", "who", "notes", "share"]);
  });

  it("waits on replies once people are asked and nobody has answered", () => {
    const asked = { ...base, location: "Home", notes: "Cake at 6", participants: [{ memberId: "m", response: "unknown" as const, required: false }], inviteToken: "t".repeat(43) };
    expect(planningGaps(asked, now)).toEqual(["replies"]);
  });

  it("needs nothing once it is planned and answered", () => {
    const ready = { ...base, location: "Home", notes: "Cake", participants: [{ memberId: "m", response: "yes" as const, required: false }], inviteToken: "t".repeat(43) };
    expect(planningGaps(ready, now)).toEqual([]);
  });

  it("never asks a school event for a place, and asks nothing of a cancelled or past event", () => {
    expect(planningGaps({ ...base, kind: "school_event" }, now)).not.toContain("where");
    expect(planningGaps({ ...base, status: "cancelled" }, now)).toEqual([]);
    expect(planningGaps({ ...base, endsAt: new Date("2026-10-01T00:00:00Z") }, now)).toEqual([]);
  });
});

describe("a repeating event is not over after its first date (HOME-63)", () => {
  const token = "t".repeat(43);
  const seed = (event: Record<string, unknown> = {}, exceptions: Record<string, unknown>[] = []) => {
    const row = {
      id: "e1", household_id: "h1", title: "Music class", kind: "other", starts_at: "2026-10-03T11:30:00.000Z", ends_at: "2026-10-03T12:30:00.000Z",
      status: "planned", all_day: false, recurrence: { freq: "weekly" }, timezone: "Asia/Kolkata", external_id: null, soft_deleted_at: null, ...event,
    };
    return memoryDatabase({
      family_events: [row],
      event_guests: [],
      event_exceptions: exceptions,
      event_invite_links: [{ id: "l1", household_id: "h1", event_id: "e1", token, revoked_at: null, family_events: row, households: { name: "Nair", timezone: "Asia/Kolkata", default_language: "en", region: null } }],
    }).client;
  };

  it("keeps the event and its invitation open, on the date that comes next", async () => {
    expect((await loadEvent(seed(), "h1", "e1", now))?.over).toBe(false);
    const invited = await readInviteLink(seed(), token, now);
    expect(invited).toMatchObject({ over: false });
    expect(invited?.startsAt.toISOString()).toBe("2026-10-17T11:30:00.000Z");
  });

  it("passes over a date that was called off", async () => {
    const invited = await readInviteLink(seed({}, [{ event_id: "e1", occurrence_date: "2026-10-17", cancelled: true, starts_at: null, ends_at: null }]), token, now);
    expect(invited?.startsAt.toISOString()).toBe("2026-10-24T11:30:00.000Z");
  });

  it("is over once the repeat has ended, and a single event once it is past", async () => {
    for (const recurrence of [{ freq: "weekly", until: "2026-10-10" }, null]) {
      expect((await loadEvent(seed({ recurrence }), "h1", "e1", now))?.over).toBe(true);
      expect((await readInviteLink(seed({ recurrence }), token, now))?.over).toBe(true);
    }
  });

  it("treats a birthday carried on a person as coming round every year", async () => {
    const birthday = { recurrence: null, external_id: "member_birthday:m1", all_day: true, starts_at: "2016-10-01T18:30:00.000Z", ends_at: "2016-10-02T18:30:00.000Z" };
    expect((await loadEvent(seed(birthday), "h1", "e1", now))?.over).toBe(false);
  });
});
