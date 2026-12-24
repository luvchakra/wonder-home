import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calendar = vi.hoisted(() => ({ moveEvent: vi.fn(), readEventTimes: vi.fn(), setEventCancelled: vi.fn() }));
const duties = vi.hoisted(() => ({ listDuties: vi.fn(), saveResponsibility: vi.fn() }));
const adding = vi.hoisted(() => ({ addFamilyEvent: vi.fn() }));
vi.mock("../family/event-detail", () => calendar);
vi.mock("../household/configuration-repository", () => duties);
vi.mock("../calendar/add-event", () => adding);

import { personItems } from "../context/builders";
import type { MovableEvent } from "./calendar-move";
import { answerClarification } from "./clarify";
import { applyCorrection, readCorrection } from "./corrections";
import type { DutyRef } from "./duty";
import { converse, type TurnInput } from "./engine";
import { canExecute, executeIntent, undoExecuted, type ExecutionContext } from "./executor";
import { groundIntent, type GroundingEnv } from "./grounding";
import { NO_REFERENCES, type ReferenceState } from "./references";
import { guestsSaid } from "./rules";

/**
 * Moving an event, handing over a responsibility and naming guests, from the
 * words to the write and back (2026-12-24: HomeTalk offered the first two and
 * then said it could not do them, and dropped the third).
 */

// Wednesday 23 September 2026, 10:00 in Kolkata.
const NOW = new Date("2026-09-23T04:30:00Z");
const ZONE = "Asia/Kolkata";
const MEMBERS = [
  { id: "m-priya", displayName: "Priya", memberType: "adult" as const },
  { id: "m-arjun", displayName: "Arjun", memberType: "adult" as const },
  { id: "m-asmi", displayName: "Asmi", memberType: "child" as const },
  { id: "m-manan", displayName: "Manan", memberType: "child" as const },
];

const event = (id: string, title: string, startsAt: string, over: Partial<MovableEvent> = {}): MovableEvent => ({
  id,
  title,
  startsAt,
  endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
  allDay: false,
  ownerMemberId: "m-priya",
  participantMemberIds: [],
  repeats: false,
  imported: false,
  healthAppointment: false,
  ...over,
});

const EVENTS: MovableEvent[] = [
  event("e-karate", "Karate", "2026-09-24T11:30:00.000Z", { participantMemberIds: ["m-manan"] }), // Thu 5pm
  event("e-dinner-sat", "Dinner", "2026-09-26T14:30:00.000Z"),
  event("e-dinner-sun", "Dinner", "2026-09-27T14:30:00.000Z"),
  event("e-goa", "Goa trip", "2026-12-26T18:30:00.000Z", { allDay: true, endsAt: "2026-12-30T18:30:00.000Z" }),
  event("e-walk", "Morning walk", "2026-09-01T00:30:00.000Z", { repeats: true }),
  event("e-match", "Cricket match", "2026-09-25T10:30:00.000Z", { imported: true }),
  event("e-dentist", "Dentist", "2026-09-25T05:30:00.000Z", { healthAppointment: true }),
  event("e-puja", "Puja", "2026-09-28T03:30:00.000Z", { ownerMemberId: "m-arjun" }),
];

const DUTIES: DutyRef[] = [
  { outcomeKey: "groceries.stocked", name: "Groceries stocked", primaryMemberId: "m-priya", backupMemberId: "m-arjun", aiMode: "prepare", priority: 1 },
  { outcomeKey: "bills.paid", name: "Bills paid", primaryMemberId: "m-priya", backupMemberId: null, aiMode: "prepare", priority: 2 },
  { outcomeKey: "school.dropoff", name: "School drop-off", primaryMemberId: null, backupMemberId: null, aiMode: "prepare", priority: 3 },
  { outcomeKey: "school.homework", name: "School homework", primaryMemberId: "m-priya", backupMemberId: null, aiMode: "prepare", priority: 3 },
];

const env = (over: Partial<GroundingEnv> = {}, references: Partial<ReferenceState> = {}): GroundingEnv => ({
  people: personItems(MEMBERS, { householdId: "hh-1", now: NOW }),
  viewerMemberId: "m-priya",
  timezone: ZONE,
  now: NOW,
  references: async () => ({ ...NO_REFERENCES, ...references }),
  schoolItems: async () => [],
  events: async () => EVENTS,
  duties: async () => DUTIES,
  ...over,
});

const ADMIN = { memberId: "m-priya", roles: ["head", "adult"] as TurnInput["actor"]["roles"], memberType: "adult" as const };
const ADULT = { memberId: "m-priya", roles: ["adult"] as TurnInput["actor"]["roles"], memberType: "adult" as const };
const CHILD = { memberId: "m-asmi", roles: ["child"] as TurnInput["actor"]["roles"], memberType: "child" as const };

async function say(utterance: string, over: Partial<TurnInput> = {}, using: GroundingEnv = env()) {
  const result = await converse({
    utterance,
    channel: "text",
    actor: ADMIN,
    pending: null,
    autonomyFor: () => "prepare",
    entitledFor: () => true,
    executable: canExecute,
    sessionId: "s-1",
    now: NOW,
    ground: (intent) => groundIntent(intent, using),
    ...over,
  });
  if (result.kind !== "reply") throw new Error(`expected a reply, got ${result.kind}`);
  return result;
}

const context = (over: Partial<ExecutionContext> = {}): ExecutionContext => ({ supabase: {} as SupabaseClient, householdId: "hh-1", actorMemberId: "m-priya", members: MEMBERS, timezone: ZONE, now: NOW, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  calendar.moveEvent.mockResolvedValue(true);
  calendar.readEventTimes.mockImplementation(async (_s: unknown, { eventId }: { eventId: string }) => {
    const found = EVENTS.find((entry) => entry.id === eventId);
    return found ? { title: found.title, startsAt: found.startsAt, endsAt: found.endsAt, allDay: found.allDay, cancelled: false } : null;
  });
  duties.listDuties.mockResolvedValue(DUTIES);
  duties.saveResponsibility.mockResolvedValue({ id: "r-1", downstream: [] });
  adding.addFamilyEvent.mockResolvedValue({ kind: "added", id: "e-new" });
});

describe("moving a calendar event", () => {
  it("shows the event and both times, moves it on the yes, and puts it back on undo", async () => {
    const asked = await say("Move karate to Friday");
    expect(asked.proposal.kind).toBe("needs_approval");
    expect(asked.text).toContain("move Karate from Thu 24 Sep, 5:00pm to Fri 25 Sep, 5:00pm");

    const done = await executeIntent(asked.intent, context());
    expect(calendar.moveEvent).toHaveBeenCalledWith(expect.anything(), {
      householdId: "hh-1",
      eventId: "e-karate",
      from: "2026-09-24T11:30:00.000Z",
      to: { startsAt: "2026-09-25T11:30:00.000Z", endsAt: "2026-09-25T12:30:00.000Z", allDay: false },
    });
    expect(done.ok && done.text).toContain("Moved **Karate** to Fri 25 Sep, 5:00pm");

    const back = await undoExecuted({ actionId: "a-1", actionType: "adjust_schedule", result: done.ok ? done.result : {} }, context());
    expect(back.ok).toBe(true);
    expect(calendar.moveEvent).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ from: "2026-09-25T11:30:00.000Z", to: { startsAt: "2026-09-24T11:30:00.000Z", endsAt: "2026-09-24T12:30:00.000Z", allDay: false } }));
  });

  it.each([
    ["Move karate to Friday at 6", "Fri 25 Sep, 6:00pm"],
    ["Move Manan's karate to 6:30 pm", "Thu 24 Sep, 6:30pm"],
    ["Move the karate class to 2 oct", "Fri 2 Oct, 5:00pm"],
    ["Reschedule karate to Saturday morning", "Sat 26 Sep, 6:00am"],
    ["Move Saturday's dinner to Monday", "Mon 28 Sep, 8:00pm"],
    ["Move the Goa trip to 28 Dec", "Mon 28 Dec"],
  ])("%s → %s", async (utterance, to) => {
    const asked = await say(utterance);
    expect(asked.proposal.kind).toBe("needs_approval");
    expect(asked.text).toContain(`to ${to}`);
  });

  it("a trip of several days keeps all of them", async () => {
    const asked = await say("Move the Goa trip to 28 Dec");
    expect(asked.intent.parameters).toMatchObject({ moveAllDay: true, moveStartsAt: "2026-12-27T18:30:00.000Z", moveEndsAt: "2026-12-31T18:30:00.000Z" });
  });

  it("asks which one when two fit, and moves the one picked", async () => {
    const asked = await say("Move dinner to Monday");
    expect(asked.proposal.kind).toBe("clarify");
    expect(asked.text).toBe("Which one should move — Dinner on Sat 26 Sep or Dinner on Sun 27 Sep?");
    const picked = answerClarification(asked.clarification!, "Dinner on Sun 27 Sep", { actorMemberId: "m-priya", channel: "text" });
    const grounded = await groundIntent(picked!, env());
    expect(grounded.kind === "grounded" && grounded.intent.parameters.eventId).toBe("e-dinner-sun");
  });

  it("asks for the day a loose span means, and takes the answer as the new day", async () => {
    const asked = await say("Move karate to next week");
    expect(asked.proposal.kind).toBe("clarify");
    const answered = await say("Tuesday", { clarifying: asked.clarification! });
    expect(answered.proposal.kind).toBe("needs_approval");
    expect(answered.text).toContain("to Tue 29 Sep, 5:00pm");
  });

  it("says it cannot find something, and never offers to move it", async () => {
    const asked = await say("Move the swimming gala to Friday");
    expect(asked.proposal.kind).toBe("clarify");
    expect(asked.text).toContain("can't find");
  });

  it.each([
    ["Move the morning walk to 7 am", "repeats"],
    ["Move the cricket match to Sunday", "calendar you subscribe to"],
    ["Move the dentist to Monday", "Health & Fitness"],
    ["Move karate to 6 pm every day", "making it repeat"],
    ["Move karate to Thursday", "already on"],
  ])("%s: said straight away, with nothing to say yes to", async (utterance, why) => {
    const asked = await say(utterance);
    expect(asked.text).toContain(why);
    expect(asked.record).toBe(false);
    expect(["refused", "answer"]).toContain(asked.proposal.kind);
  });

  it("never moves something into the past", async () => {
    const asked = await say("Move karate to today at 9 am");
    expect(asked.proposal.kind).toBe("clarify");
    expect(asked.text).toContain("already passed");
  });

  it("\"it\" is the event just talked about", async () => {
    const at = NOW.toISOString();
    const asked = await say("Move it to Friday", {}, env({}, { conversation: [{ entityType: "event", entityId: "e-karate", label: "Karate", source: "mention", at }] }));
    expect(asked.intent.parameters.eventId).toBe("e-karate");
    expect(asked.proposal.kind).toBe("needs_approval");
  });

  it("a grown-up who is not an Admin may move their own event, not somebody else's; a child is told no", async () => {
    expect((await say("Move karate to Friday", { actor: ADULT })).proposal.kind).toBe("needs_approval");
    expect((await say("Move the puja to Friday", { actor: ADULT })).proposal.kind).toBe("refused");
    const child = await say("Move dinner to Monday", { actor: CHILD });
    expect(child.proposal.kind).toBe("refused");
  });

  it("an event changed since it was asked about is left alone, on the move and on the undo", async () => {
    calendar.moveEvent.mockResolvedValue(false);
    const asked = await say("Move karate to Friday");
    const done = await executeIntent(asked.intent, context());
    expect(done.ok).toBe(false);
    const back = await undoExecuted({ actionId: "a-1", actionType: "adjust_schedule", result: { eventId: "e-karate", title: "Karate", movedTo: "x", previous: { startsAt: "y", endsAt: "z", allDay: false } } }, context());
    expect(back.ok).toBe(false);
  });

  it("a time or id a model made up never reaches the write", async () => {
    const grounded = await groundIntent(
      { action: "adjust_schedule", actorMemberId: "m-priya", target: { kind: "event" }, parameters: { what: "karate", to: "friday", eventId: "e-elsewhere", moveStartsAt: "2030-01-01T00:00:00Z", ownEvent: true }, confidence: 0.9, channel: "text", utterance: "move karate to friday" },
      env(),
    );
    expect(grounded.kind === "grounded" && grounded.intent.parameters).toMatchObject({ eventId: "e-karate", moveStartsAt: "2026-09-25T11:30:00.000Z" });
  });

  it("\"no, make it 6pm\" keeps the day it was moved to", async () => {
    const asked = await say("Move karate to Friday");
    const corrected = applyCorrection(
      readCorrection("no, make it 6pm")!,
      { actionId: "a-1", actionType: "adjust_schedule", outcomeKey: "karate", parameters: asked.intent.parameters, status: "proposed", result: null },
      { actorMemberId: "m-priya", channel: "text", utterance: "no, make it 6pm", timezone: ZONE, now: NOW },
    );
    const grounded = await groundIntent(corrected!, env());
    expect(grounded.kind === "grounded" && grounded.intent.parameters.movedTo).toBe("Fri 25 Sep, 6:00pm");
  });
});

describe("handing over a responsibility", () => {
  it("names what changes hands, saves it on the yes with the old owner as backup, and puts it back on undo", async () => {
    const asked = await say("Make Arjun responsible for groceries");
    expect(asked.proposal.kind).toBe("needs_approval");
    expect(asked.text).toContain("make Arjun responsible for Groceries stocked, instead of Priya");

    const done = await executeIntent(asked.intent, context());
    expect(duties.saveResponsibility).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ actorMemberId: "m-priya", responsibility: { outcomeKey: "groceries.stocked", primaryMemberId: "m-arjun", backupMemberId: "m-priya", aiMode: "prepare", priority: 1 } }));
    expect(done.ok && done.text).toContain("**Arjun** now looks after **Groceries stocked**, with Priya as backup");

    duties.listDuties.mockResolvedValue([{ ...DUTIES[0]!, primaryMemberId: "m-arjun", backupMemberId: "m-priya" }]);
    const back = await undoExecuted({ actionId: "a-1", actionType: "assign_responsibility", result: done.ok ? done.result : {} }, context());
    expect(back.ok && back.text).toContain("**Priya** looks after **Groceries stocked** again");
    expect(duties.saveResponsibility).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ responsibility: { outcomeKey: "groceries.stocked", primaryMemberId: "m-priya", backupMemberId: "m-arjun", aiMode: "prepare", priority: 1 } }));
  });

  it("asks which one when several fit, and takes the answer", async () => {
    const asked = await say("Make Arjun responsible for school");
    expect(asked.text).toBe("Which one do you mean — School drop-off or School homework?");
    const answered = await say("School drop-off", { clarifying: asked.clarification! });
    expect(answered.proposal.kind).toBe("needs_approval");
    expect(answered.intent.parameters.outcomeKey).toBe("school.dropoff");
  });

  it("says when it is already theirs, not known, or not a child's to carry", async () => {
    expect((await say("Make Priya responsible for groceries")).text).toContain("already looks after");
    expect((await say("Make Arjun responsible for the garden")).text).toContain("can't find");
    const child = await say("Make Asmi responsible for bills");
    expect(child.proposal.kind).toBe("refused");
    expect(child.text).toContain("for a grown-up");
  });

  it("is an Admin's to change, and anyone else is told so before being asked anything", async () => {
    for (const actor of [ADULT, CHILD]) expect((await say("Make Arjun responsible for school", { actor })).proposal.kind).toBe("refused");
  });

  it("is left alone when somebody changed it in the meantime", async () => {
    const asked = await say("Make Arjun responsible for bills");
    duties.listDuties.mockResolvedValue([{ ...DUTIES[1]!, primaryMemberId: "m-asmi" }]);
    expect((await executeIntent(asked.intent, context())).ok).toBe(false);
    expect(duties.saveResponsibility).not.toHaveBeenCalled();
  });
});

describe("guests named in a plan", () => {
  it("are kept on the plan, with nobody invited", async () => {
    const asked = await say("Plan a dinner party Saturday and invite the Sharmas");
    expect(asked.proposal.kind).toBe("executed");
    const done = await executeIntent(asked.intent, context());
    expect(adding.addFamilyEvent.mock.calls[0]![1]).toMatchObject({ title: "Dinner party", notes: "Guests: Sharmas" });
    expect(done.ok && done.text).toContain("**dinner party** with Sharmas");
    expect(done.ok && done.text).toContain("nobody has been invited");
  });

  it("who live here go on the plan as themselves", async () => {
    const asked = await say("Plan a picnic on Saturday with Arjun and Riya");
    await executeIntent(asked.intent, context());
    expect(adding.addFamilyEvent.mock.calls[0]![1]).toMatchObject({ participantMemberIds: ["m-arjun"], notes: "Guests: Riya" });
  });

  it("are read from the words when a model leaves them out", async () => {
    const grounded = await groundIntent(
      { action: "plan_event", actorMemberId: "m-priya", target: { kind: "event" }, parameters: { what: "dinner party", window: "saturday" }, confidence: 0.9, channel: "text", utterance: "Plan a dinner party with the Sharmas on Saturday" },
      env(),
    );
    expect(grounded.kind === "grounded" && grounded.intent.parameters.guests).toEqual(["Sharmas"]);
  });

  it.each([
    ["Plan a dinner party and invite the Sharmas on Saturday at 8", ["Sharmas"]],
    ["Plan movie night on Friday", []],
    ["Plan a lunch with us on Sunday", []],
  ])("%s → %j", (utterance, guests) => {
    expect(guestsSaid(utterance)).toEqual(guests);
  });
});
