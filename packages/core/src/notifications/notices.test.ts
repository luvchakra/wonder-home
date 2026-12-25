import { describe, expect, it } from "vitest";
type Row = Record<string, unknown>;

import { CHANNEL_ADAPTERS } from "./channels";
import { adminOf, aiKeyNotices, chatNotices, eventChangeNotices, goalCheckInNotices, schoolWorkNotices, mentions, eventReplyNotices, helperAbsenceNotices, homesendNotices, homesendQuestionNotices, homesendSummaryNotices, orderNotices, weatherNotices, type EventRow } from "./notices";
import type { LaundryNeed } from "../home/laundry";
import type { WeatherWindow } from "../home/weather";
import { sweepNotices } from "./notices-sweep";
import { memoryDatabase } from "./test-support";
import { buildDirectory } from "./plan";

const NOW = new Date("2026-10-20T06:00:00Z");

const members = [
  { id: "kunal", profile_id: "u1", member_type: "adult" as const, status: "active" },
  { id: "upasana", profile_id: "u2", member_type: "adult" as const, status: "active" },
  { id: "asmi", profile_id: null, member_type: "child" as const, status: "active" },
  { id: "sunita", profile_id: "u3", member_type: "helper" as const, status: "active" },
];
const roles = [
  { member_id: "kunal", role: "head" },
  { member_id: "upasana", role: "administrator" },
];
const directory = buildDirectory(members, roles, [{ outcome_key: "home.cleaning", primary_member_id: "sunita", backup_member_id: "upasana" }, { outcome_key: "laundry.ready", primary_member_id: "sunita", backup_member_id: "upasana" }], []);

describe("who hears what nobody is named for", () => {
  it("is the head of the household first", () => {
    expect(adminOf(directory)).toBe("kunal");
  });
});

describe("questions waiting about entries added as Checking, one notice per person (14-062)", () => {
  const state = (recipient: string, ordinal: number, done: string | null = null) => ({
    version: 1, recipientMemberId: recipient, base: 0.9, percent: 95,
    planned: [{ field: "payee", mode: "confirm" }, { field: "amount", mode: "confirm" }, { field: "dueDate", mode: "confirm" }],
    answered: [], open: done ? null : { field: "amount", mode: "confirm", ordinal }, done,
  });
  const row = (id: string, checking: unknown, status = "routed") => ({ id, status, updated_at: NOW.toISOString(), checking });

  it("counts every question left for the sender, in one notice that names only a count", () => {
    const notices = homesendQuestionNotices([row("a", state("upasana", 2)), row("b", state("upasana", 1))], directory, NOW);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ recipientMemberId: "upasana", threadKey: "homesend:questions", title: { key: "reminder.homesend.questions.title", params: { count: 5 } }, action: { action: "open", target: "/ai" } });
    expect(JSON.stringify(notices[0])).not.toMatch(/BESCOM|amount|2140/);
  });

  it("says nothing once answered, finished, undone, or for someone it can't reach", () => {
    expect(homesendQuestionNotices([row("a", state("upasana", 1, "confirmed"))], directory, NOW)).toEqual([]);
    expect(homesendQuestionNotices([row("a", state("upasana", 1), "undone")], directory, NOW)).toEqual([]);
    expect(homesendQuestionNotices([row("a", state("asmi", 1))], directory, NOW)).toEqual([]);
    expect(homesendQuestionNotices([row("a", null)], directory, NOW)).toEqual([]);
  });
});

describe("the daily tidy's one line in the grouped HomeSend notice (the owner, 2026-11-03)", () => {
  const waiting = { id: "w1", created_by_member_id: "upasana", status: "classified", classified_kind: "school_item", updated_at: NOW.toISOString() };
  const tidied = [
    { id: "t1", reason: "past_date" as const, by: "rule" as const, memberId: "upasana" },
    { id: "t2", reason: "past_date" as const, by: "ai" as const, memberId: "upasana" },
    { id: "t3", reason: "already_recorded" as const, by: "rule" as const, memberId: "upasana" },
  ];

  it("adds 'Tidied 3 items … (2 past events, 1 duplicate)' to the waiting notice, counts only", () => {
    const [notice] = homesendNotices([waiting], directory, NOW, "Asia/Kolkata", tidied);
    expect(notice!.body).toMatchObject({ key: "reminder.homesend.grouped.bodyTidied" });
    const line = (notice!.body.params! as unknown as Record<string, { msg: { key: string; params: Record<string, unknown> } }>).tidied!.msg;
    expect(line).toMatchObject({ key: "reminder.homesend.tidy.line", params: { count: 3 } });
    expect(JSON.stringify(line)).toContain("reminder.homesend.tidy.group.past");
    expect(JSON.stringify(line)).toContain("reminder.homesend.tidy.group.duplicate");
    expect(JSON.stringify(notice)).not.toMatch(/t1|t2|t3/);
  });

  it("says it on its own, opening Archived, when nothing is left waiting", () => {
    const [notice] = homesendNotices([], directory, NOW, "Asia/Kolkata", tidied);
    expect(notice).toMatchObject({ recipientMemberId: "upasana", threadKey: "homesend:waiting", title: { key: "reminder.homesend.tidy.title", params: { count: 3 } }, action: { target: "/home-send?view=archived" } });
  });

  it("says nothing new when nothing was tidied", () => {
    const [notice] = homesendNotices([waiting], directory, NOW, "Asia/Kolkata", []);
    expect(notice!.body).toMatchObject({ key: "reminder.homesend.grouped.body" });
    expect(homesendNotices([], directory, NOW, "Asia/Kolkata", [])).toEqual([]);
  });

  it("an email's or a child's item is counted for an Admin", () => {
    const [notice] = homesendNotices([], directory, NOW, "UTC", [{ id: "t9", reason: "superseded", by: "rule", memberId: null }]);
    expect(notice!.recipientMemberId).toBe("kunal");
  });
});

describe("what waits in HomeSend, as one grouped notice per person (27-004)", () => {
  const item = (over: Record<string, unknown> = {}) => ({ id: "i1", created_by_member_id: "upasana", status: "classified", classified_kind: "bill", updated_at: NOW.toISOString(), ...over });

  it("tells the adult who sent it, by the kind of thing and nothing about what it says", () => {
    const [notice] = homesendNotices([item()], directory, NOW);
    expect(notice).toMatchObject({ recipientMemberId: "upasana", threadKey: "homesend:waiting", sourceType: "homesend_item", title: { key: "reminder.homesend.grouped.title", params: { count: 1 } } });
    expect(notice!.body).toEqual({ key: "reminder.homesend.grouped.body", params: { groups: { msg: { key: "reminder.homesend.group.bill", params: { count: 1 } } }, tail: { msg: { key: "reminder.homesend.grouped.tail" } } } });
    expect(JSON.stringify(notice)).not.toContain("subject");
  });

  it("is one notice for many items, counting each kind, most consequential first", () => {
    const rows = [
      item({ id: "a", classified_kind: "school_item" }),
      item({ id: "b", classified_kind: "school_item" }),
      item({ id: "c", classified_kind: "bill" }),
      item({ id: "d", classified_kind: "unknown", content_type: "image/jpeg" }),
      item({ id: "e", status: "failed", classified_kind: null }),
    ];
    const notices = homesendNotices(rows, directory, NOW);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.title).toEqual({ key: "reminder.homesend.grouped.title", params: { count: 5 } });
    const groups = JSON.stringify(notices[0]!.body);
    const order = ["group.bill", "group.school_item", "group.photo", "group.failed"].map((key) => groups.indexOf(key));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(groups).toContain('"reminder.homesend.group.school_item","params":{"count":2}');
  });

  it("counts an item for an Admin when the sender may not confirm it, and for nobody else", () => {
    const notices = homesendNotices([item(), item({ id: "i2", created_by_member_id: "sunita", classified_kind: "grocery_item" }), item({ id: "i3", created_by_member_id: null })], directory, NOW);
    expect(notices.map((notice) => [notice.recipientMemberId, (notice.title.params as { count: number }).count]).sort()).toEqual([["kunal", 2], ["upasana", 1]]);
  });

  it("says nothing when nothing is waiting", () => {
    for (const status of ["received", "routed", "dismissed", "undone", "archived"]) expect(homesendNotices([item({ status })], directory, NOW)).toEqual([]);
  });

  it("asks 'still want these?' once something has waited two weeks on the household's clock", () => {
    const old = new Date(NOW.getTime() - 14 * 86_400_000).toISOString();
    const [notice] = homesendNotices([item(), item({ id: "i2", updated_at: old })], directory, NOW, "Asia/Kolkata");
    expect(JSON.stringify(notice!.body)).toContain('"reminder.homesend.grouped.stale","params":{"count":1}');
    const [fresh] = homesendNotices([item()], directory, NOW, "Asia/Kolkata");
    expect(JSON.stringify(fresh!.body)).toContain("reminder.homesend.grouped.tail");
  });
});

describe("a guest's reply (27-005)", () => {
  const event = { id: "e1", title: "Diwali party", owner_member_id: "kunal", starts_at: "2026-10-31T13:30:00Z", status: "confirmed" };

  it("is one notice to the event's owner, counting people not replies", () => {
    const notices = eventReplyNotices([event], [{ event_id: "e1", response: "yes", party_size: 3 }, { event_id: "e1", response: "yes", party_size: 2 }, { event_id: "e1", response: "no", party_size: 1 }, { event_id: "e1", response: "maybe", party_size: 1 }], directory, NOW);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ recipientMemberId: "kunal", threadKey: "event-replies:e1", title: { key: "reminder.eventReply.title", params: { event: "Diwali party" } }, body: { params: { yes: 5, maybe: 1, no: 1 } } });
  });

  it("has nothing to say with no replies, for a cancelled event, or for one long over", () => {
    expect(eventReplyNotices([event], [], directory, NOW)).toEqual([]);
    expect(eventReplyNotices([{ ...event, status: "cancelled" }], [{ event_id: "e1", response: "yes", party_size: 1 }], directory, NOW)).toEqual([]);
    expect(eventReplyNotices([{ ...event, starts_at: "2026-10-10T10:00:00Z" }], [{ event_id: "e1", response: "yes", party_size: 1 }], directory, NOW)).toEqual([]);
  });

  it("goes to an Admin for an event nobody owns, and never to a child", () => {
    const guest = [{ event_id: "e1", response: "yes", party_size: 1 }];
    expect(eventReplyNotices([{ ...event, owner_member_id: null }], guest, directory, NOW)[0]!.recipientMemberId).toBe("kunal");
    expect(eventReplyNotices([{ ...event, owner_member_id: "asmi" }], guest, directory, NOW)[0]!.recipientMemberId).toBe("kunal");
  });
});

describe("a helper who won't be in (27-006)", () => {
  const helpers = [{ member_id: "sunita", name: "Sunita" }];

  it("tells whoever backs up what the helper looks after, once for that day", () => {
    const notices = helperAbsenceNotices([{ id: "a1", member_id: "sunita", on_date: "2026-10-21" }], helpers, directory, NOW, "Asia/Kolkata");
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ recipientMemberId: "upasana", threadKey: "helper-away:sunita:2026-10-21", title: { key: "reminder.helperAway.title", params: { name: "Sunita", date: { date: "2026-10-21" } } } });
  });

  it("falls back to an Admin when the helper holds nothing with a backup", () => {
    const alone = buildDirectory(members, roles, [], []);
    expect(helperAbsenceNotices([{ id: "a1", member_id: "sunita", on_date: "2026-10-21" }], helpers, alone, NOW, "Asia/Kolkata")[0]!.recipientMemberId).toBe("kunal");
  });

  it("ignores a day already past, and an absence of someone who is not a helper", () => {
    expect(helperAbsenceNotices([{ id: "a1", member_id: "sunita", on_date: "2026-10-19" }], helpers, directory, NOW, "Asia/Kolkata")).toEqual([]);
    expect(helperAbsenceNotices([{ id: "a2", member_id: "upasana", on_date: "2026-10-21" }], helpers, directory, NOW, "Asia/Kolkata")).toEqual([]);
  });
});

describe("a grocery order's progress (27-012)", () => {
  const order = (over: Record<string, unknown> = {}) => ({ id: "o1", provider: "Blinkit", status: "placed", total_minor: 84250, currency: "INR", approved_by_member_id: "upasana", updated_at: NOW.toISOString(), ...over });

  it("is one thread that changes words as the order moves, to the person who placed it", () => {
    const placed = orderNotices([order()], directory, NOW)[0]!;
    const shipped = orderNotices([order({ status: "shipped" })], directory, NOW)[0]!;
    expect(placed).toMatchObject({ recipientMemberId: "upasana", threadKey: "order:o1", title: { key: "reminder.order.title.placed" }, body: { key: "reminder.order.bodyAmount", params: { provider: "Blinkit", amount: { money: 842.5, currency: "INR" } } } });
    expect(shipped.threadKey).toBe(placed.threadKey);
    expect(shipped.title).toEqual({ key: "reminder.order.title.shipped" });
  });

  it("says nothing for a draft or one waiting for approval, nor for an old one", () => {
    for (const status of ["draft", "pending_approval"]) expect(orderNotices([order({ status })], directory, NOW)).toEqual([]);
    expect(orderNotices([order({ status: "delivered", updated_at: "2026-10-10T00:00:00Z" })], directory, NOW)).toEqual([]);
  });

  it("goes to an Admin when nobody approved it, and a failed order is marked as important", () => {
    expect(orderNotices([order({ approved_by_member_id: null })], directory, NOW)[0]!.recipientMemberId).toBe("kunal");
    expect(orderNotices([order({ status: "failed" })], directory, NOW)[0]!.priority).toBe("high");
  });
});

describe("a moved or cancelled event (27-013)", () => {
  const event: EventRow = { id: "e1", title: "Diwali party", owner_member_id: "kunal", starts_at: "2026-10-31T13:30:00Z", status: "confirmed" };
  const change = (over: Record<string, unknown> = {}) => ({ id: "c1", event_id: "e1", kind: "moved" as const, changed_by_member_id: "upasana", new_starts_at: "2026-10-31T13:30:00Z", created_at: NOW.toISOString(), ...over });
  const going = [{ event_id: "e1", member_id: "upasana", response: "yes" }, { event_id: "e1", member_id: "asmi", response: "unknown" }, { event_id: "e1", member_id: "sunita", response: "no" }];
  const names = new Map([["upasana", "Upasana"]]);
  const run = (changes: ReturnType<typeof change>[], events = [event], over: { participants?: typeof going } = {}) => eventChangeNotices(changes, events, over.participants ?? going, directory, names, NOW, "Asia/Kolkata");

  it("tells the owner and those going, never the person who made the change, and never someone who said no", () => {
    const notices = run([change()]);
    expect(notices.map((notice) => notice.recipientMemberId).sort()).toEqual(["kunal"]); // asmi is a child with no account here
    expect(notices[0]).toMatchObject({ sourceType: "event_change", threadKey: "event-change:c1", title: { key: "reminder.eventChange.moved.title", params: { event: "Diwali party" } } });
    expect(notices[0]!.body).toMatchObject({ key: "reminder.eventChange.changedBy", params: { name: "Upasana", what: { msg: { key: "reminder.eventChange.moved.body", params: { date: { date: "2026-10-31" }, time: { time: "2026-10-31T13:30:00Z" } } } } } });
  });

  it("says a cancellation plainly, and names no one when nobody signed in made it", () => {
    const [notice] = run([change({ kind: "cancelled", changed_by_member_id: null })], [{ ...event, status: "cancelled" }]);
    expect(notice).toMatchObject({ title: { key: "reminder.eventChange.cancelled.title" }, body: { key: "reminder.eventChange.cancelled.body" } });
  });

  it("is only for people on the event: a restricted event is never mentioned to anyone else", () => {
    const recipients = run([change({ changed_by_member_id: null })], [event], { participants: [] }).map((notice) => notice.recipientMemberId);
    expect(recipients).toEqual(["kunal"]);
  });

  it("is not told for a change that is old, for an event already over, or for one since put back", () => {
    expect(run([change({ created_at: "2026-10-10T00:00:00Z" })])).toEqual([]);
    expect(run([change()], [{ ...event, starts_at: "2026-10-01T10:00:00Z" }])).toEqual([]);
    expect(run([change({ kind: "cancelled" })], [event])).toEqual([]); // the event is no longer cancelled
    expect(run([change({ new_starts_at: "2026-10-30T13:30:00Z" })])).toEqual([]); // moved again since
  });

  it("gives an all-day event a day and no time", () => {
    const [notice] = run([change({ changed_by_member_id: null })], [{ ...event, all_day: true }]);
    expect(notice!.body).toMatchObject({ key: "reminder.eventChange.moved.bodyDay" });
  });
});

describe("weather that changes a plan (27-014)", () => {
  const window = (startHour: number, chance: number): WeatherWindow => ({ start: new Date(NOW.getTime() + startHour * 3_600_000), end: new Date(NOW.getTime() + (startHour + 6) * 3_600_000), precipitationChance: chance, humidity: 0.8, temperatureC: 26 });
  const outing: EventRow = { id: "e9", title: "Picnic at the lake", owner_member_id: "upasana", starts_at: new Date(NOW.getTime() + 8 * 3_600_000).toISOString(), ends_at: new Date(NOW.getTime() + 11 * 3_600_000).toISOString(), status: "planned", kind: "outing" };
  const laundryNeed = (over: Partial<LaundryNeed> = {}): LaundryNeed => ({ id: "l1", label: "Asmi's school uniform", forMemberId: "asmi", neededBy: new Date(NOW.getTime() + 10 * 3_600_000), state: "drying", stateAsOf: NOW, dryingHours: 6, requiresOutdoorDrying: true, ...over });
  const run = (windows: WeatherWindow[], events: EventRow[], laundry: LaundryNeed[]) => weatherNotices(windows, events, laundry, directory, NOW, "Asia/Kolkata");

  it("tells the outing's owner once when rain is likely while they are out, rounded so a nudge is no news", () => {
    const [notice] = run([window(6, 0.64)], [outing], []);
    expect(notice).toMatchObject({ recipientMemberId: "upasana", sourceType: "weather_plan", title: { key: "reminder.weather.outing.title", params: { event: "Picnic at the lake" } }, body: { params: { chance: 60 } } });
    expect(run([window(6, 0.62)], [outing], [])[0]!.threadKey).toBe(notice!.threadKey);
  });

  it("says nothing for a dry forecast, an event that is not an outing, one cancelled, or one days away", () => {
    expect(run([window(6, 0.1)], [outing], [])).toEqual([]);
    expect(run([window(6, 0.9)], [{ ...outing, kind: "appointment" }], [])).toEqual([]);
    expect(run([window(6, 0.9)], [{ ...outing, status: "cancelled" }], [])).toEqual([]);
    expect(run([window(6, 0.9)], [{ ...outing, starts_at: new Date(NOW.getTime() + 90 * 3_600_000).toISOString(), ends_at: new Date(NOW.getTime() + 93 * 3_600_000).toISOString() }], [])).toEqual([]);
  });

  it("tells whoever holds the laundry when the rain is what will make it late, and only then", () => {
    const [notice] = run([window(0, 0.8), window(6, 0.8), window(12, 0.7)], [], [laundryNeed()]);
    expect(notice).toMatchObject({ recipientMemberId: "sunita", threadKey: "weather:laundry:l1", title: { key: "reminder.weather.laundry.title", params: { item: "Asmi's school uniform" } } });
    expect(run([window(0, 0.8)], [], [laundryNeed({ neededBy: new Date(NOW.getTime() + 34 * 3_600_000), dryingHours: 2 })])).toEqual([]); // plenty of time indoors
    expect(run([window(0, 0.1)], [], [laundryNeed()])).toEqual([]);
    expect(run([window(0, 0.8)], [], [laundryNeed({ state: "ready" })])).toEqual([]);
    expect(run([window(0, 0.8)], [], [laundryNeed({ requiresOutdoorDrying: false })])).toEqual([]);
  });

  it("has nothing to say without a forecast", () => {
    expect(run([], [outing], [laundryNeed()])).toEqual([]);
  });
});

const HOUSEHOLD = { id: "h1", timezone: "Asia/Kolkata", region: "IN", currency: "INR", measurement_system: "metric", default_language: "en" };
const base = (over: Record<string, Row[]> = {}) => ({
  households: [HOUSEHOLD],
  household_members: members.map((member, index) => ({ ...member, household_id: "h1", display_name: ["Kunal", "Upasana", "Asmi", "Sunita"][index], nickname: null })),
  household_roles: roles.map((row) => ({ ...row, household_id: "h1" })),
  responsibilities: [{ household_id: "h1", outcome_key: "home.cleaning", primary_member_id: "sunita", backup_member_id: "upasana" }],
  member_guardians: [],
  home_send_items: [{ id: "i1", household_id: "h1", created_by_member_id: "upasana", status: "classified", classified_kind: "bill", updated_at: NOW.toISOString() }],
  family_events: [],
  event_guests: [],
  availability_exceptions: [],
  helper_profiles: [],
  orders: [],
  notifications: [],
  notification_events: [],
  ...over,
});
const adapters = CHANNEL_ADAPTERS;

describe("the notice sweep", () => {
  it("before the Needs you migration: creates the grouped notice with its words in English and as a message, then changes nothing on a second pass", async () => {
    const { client, tables } = memoryDatabase(base(), ["needs_you_items"]);
    expect(await sweepNotices(client, "h1", NOW, { adapters })).toEqual({ created: 1, updated: 0, resolved: 0 });
    expect(tables.notifications).toHaveLength(1);
    expect(tables.notifications![0]).toMatchObject({ recipient_member_id: "upasana", title: "1 thing sent to HomeSend is waiting", body: "1 bill. Nothing is added until you say yes.", source_type: "homesend_item", category: "system", thread_key: "homesend:waiting" });
    expect(tables.notifications![0]!.message).toMatchObject({ title: { key: "reminder.homesend.grouped.title" } });
    expect(await sweepNotices(client, "h1", NOW, { adapters })).toEqual({ created: 0, updated: 0, resolved: 0 });
    expect(tables.notifications).toHaveLength(1);
  });

  it("rewrites the one grouped notice as more arrive, never a second row", async () => {
    const { client, tables } = memoryDatabase(base(), ["needs_you_items"]);
    await sweepNotices(client, "h1", NOW, { adapters });
    tables.home_send_items!.push({ id: "i2", household_id: "h1", created_by_member_id: "upasana", status: "classified", classified_kind: "school_item", updated_at: NOW.toISOString() });
    expect(await sweepNotices(client, "h1", NOW, { adapters })).toEqual({ created: 0, updated: 1, resolved: 0 });
    const open = tables.notifications!.filter((row) => row.status !== "resolved" && row.thread_key === "homesend:waiting");
    expect(open).toHaveLength(1);
    expect(open[0]!.title).toBe("2 things sent to HomeSend are waiting");
    expect(open[0]!.body).toBe("1 bill, 1 school notice. Nothing is added until you say yes.");
  });

  it("resolves the notice when the item is confirmed", async () => {
    const { client, tables } = memoryDatabase(base(), ["needs_you_items"]);
    await sweepNotices(client, "h1", NOW, { adapters });
    tables.home_send_items![0]!.status = "routed";
    expect(await sweepNotices(client, "h1", NOW, { adapters })).toEqual({ created: 0, updated: 0, resolved: 1 });
    expect(tables.notifications![0]!.status).toBe("resolved");
  });

  // "Nothing waits" (2026-11-14): one daily summary replaces the grouped notices, pointing at "Needs you".
  // Since 2026-11-20 it is the main report: once a day, in the household's evening, to each adult who sent
  // something and to every Admin, silent on a day with nothing.
  it("never tells an Admin of a question about somebody else's health document", () => {
    const at = new Date("2026-10-20T06:00:00Z");
    const about = (kind: string, source: string) => homesendSummaryNotices([], [{ recipient_member_id: null, source, kind }], directory, at);
    expect(about("bill", "homesend_add")).toHaveLength(1);
    expect(about("health_document", "homesend_add")).toEqual([]);
    expect(about("health_document", "homesend_health_for")).toEqual([]);
  });

  it("says what needs a word during the day, and the day's summary in the evening, in one thread per person per day", async () => {
    const EVENING = new Date("2026-10-20T14:00:00Z"); // 19:30 in Kolkata
    const needs = [{ id: "n1", household_id: "h1", recipient_member_id: "upasana", status: "open" }];
    const { client, tables } = memoryDatabase(base({ needs_you_items: needs, homesend_changes: [] }));
    expect(await sweepNotices(client, "h1", NOW, { adapters })).toEqual({ created: 1, updated: 0, resolved: 0 });
    expect(tables.notifications![0]).toMatchObject({ recipient_member_id: "upasana", title: "1 thing needs a word", thread_key: "homesend:summary:2026-10-20", source_type: "homesend_item" });
    expect(await sweepNotices(client, "h1", NOW, { adapters })).toEqual({ created: 0, updated: 0, resolved: 0 });
    // Added in the morning: nothing is said until the evening.
    tables.homesend_changes!.push({ household_id: "h1", created_by_member_id: "upasana", change_type: "created", undone_at: null, confirmation_state: "unconfirmed", created_at: NOW.toISOString() });
    expect(await sweepNotices(client, "h1", NOW, { adapters })).toEqual({ created: 0, updated: 0, resolved: 0 });
    expect(await sweepNotices(client, "h1", EVENING, { adapters })).toEqual({ created: 1, updated: 1, resolved: 0 });
    const upasana = tables.notifications!.find((row) => row.recipient_member_id === "upasana" && row.status !== "resolved")!;
    expect(upasana).toMatchObject({ title: "Added 1 thing today", body: "1 is Checking, 1 needs a word. Each one opens in HomeSend, with Undo." });
    // A child's send is reported to the Admins; what HomeSend set aside on its own is in the same line.
    tables.needs_you_items![0]!.status = "answered";
    tables.homesend_changes!.push({ household_id: "h1", created_by_member_id: "asmi", change_type: "created", undone_at: null, confirmation_state: "confirmed", created_at: NOW.toISOString() });
    tables.home_send_items!.push({ id: "page", household_id: "h1", status: "archived", archive_reason: "not_household", archived_at: NOW.toISOString(), created_by_member_id: "kunal", updated_at: NOW.toISOString(), created_at: NOW.toISOString() });
    await sweepNotices(client, "h1", EVENING, { adapters });
    const open = tables.notifications!.filter((row) => row.status !== "resolved" && String(row.thread_key).startsWith("homesend:summary"));
    expect(open.map((row) => [row.recipient_member_id, row.title, row.body])).toEqual(
      expect.arrayContaining([
        ["upasana", "Added 2 things today", "1 is Checking, 1 set aside. Each one opens in HomeSend, with Undo."],
        ["kunal", "Added 2 things today", "1 is Checking, 1 set aside. Each one opens in HomeSend, with Undo."],
      ]),
    );
    // Nothing is said about the waiting item itself: the old grouped notice is gone.
    expect(tables.notifications!.some((row) => row.thread_key === "homesend:waiting")).toBe(false);
  });

  it("is silent on a day with nothing", async () => {
    const { client, tables } = memoryDatabase(base({ needs_you_items: [], homesend_changes: [], home_send_items: [] }));
    await sweepNotices(client, "h1", new Date("2026-10-20T15:00:00Z"), { adapters });
    expect(tables.notifications!.filter((row) => String(row.thread_key).startsWith("homesend:summary"))).toEqual([]);
  });

  it("rewrites one thread as replies come in, and brings it back unread", async () => {
    const event = { id: "e1", household_id: "h1", title: "Diwali party", owner_member_id: "kunal", starts_at: "2026-10-31T13:30:00Z", status: "confirmed" };
    const { client, tables } = memoryDatabase(base({ home_send_items: [], family_events: [event], event_guests: [{ household_id: "h1", event_id: "e1", response: "yes", party_size: 2 }] }));
    await sweepNotices(client, "h1", NOW, { adapters });
    expect(tables.notifications![0]).toMatchObject({ body: "2 coming · 0 maybe · 0 can’t come" });
    tables.notifications![0]!.status = "seen";
    tables.event_guests!.push({ household_id: "h1", event_id: "e1", response: "no", party_size: 1 });
    expect(await sweepNotices(client, "h1", NOW, { adapters })).toEqual({ created: 0, updated: 1, resolved: 0 });
    expect(tables.notifications).toHaveLength(1);
    expect(tables.notifications![0]).toMatchObject({ body: "2 coming · 0 maybe · 1 can’t come", status: "delivered" });
  });

  it("does not tell someone again what they already dismissed, but does tell them what has since changed", async () => {
    const order = { id: "o1", household_id: "h1", provider: "Blinkit", status: "placed", total_minor: 50000, currency: "INR", approved_by_member_id: "upasana", updated_at: NOW.toISOString() };
    const { client, tables } = memoryDatabase(base({ home_send_items: [], orders: [order] }));
    await sweepNotices(client, "h1", NOW, { adapters });
    tables.notifications![0]!.status = "dismissed";
    expect(await sweepNotices(client, "h1", NOW, { adapters })).toEqual({ created: 0, updated: 0, resolved: 0 });
    tables.orders![0]!.status = "shipped";
    expect(await sweepNotices(client, "h1", NOW, { adapters })).toEqual({ created: 1, updated: 0, resolved: 0 });
    expect(tables.notifications).toHaveLength(2);
  });

  it("leaves a reminder's own thread alone", async () => {
    const reminder = { id: "r1", household_id: "h1", recipient_member_id: "kunal", thread_key: "bill:b1:2026-10-21", source_type: "obligation", status: "delivered", title: "Electricity", body: "Due" };
    const { client, tables } = memoryDatabase(base({ home_send_items: [], notifications: [reminder] }));
    expect(await sweepNotices(client, "h1", NOW, { adapters })).toEqual({ created: 0, updated: 0, resolved: 0 });
    expect(tables.notifications![0]!.status).toBe("delivered");
  });
});

describe("a child's Done waits for a grown-up (goal check-ins)", () => {
  const withGuardian = buildDirectory(members, roles, [], [{ child_member_id: "asmi", guardian_member_id: "upasana" }]);
  const titles = new Map([["read", "Read for 20 mins"]]);
  const names = new Map([["asmi", "Asmi"]]);
  const row = { id: "c1", goal_id: "read", child_member_id: "asmi", on_day: "2026-10-20", verified_at: null };

  it("tells the child's guardian, naming the child and the goal, and opens their Goals", () => {
    const [notice, ...rest] = goalCheckInNotices([row], titles, withGuardian, names, NOW);
    expect(rest).toHaveLength(0);
    expect(notice).toMatchObject({ sourceType: "goal_checkin", sourceId: "c1", recipientMemberId: "upasana", category: "school" });
    expect(notice!.title).toEqual({ key: "reminder.goalCheck.title", params: { name: "Asmi", goal: "Read for 20 mins" } });
    expect(notice!.action.target).toBe("/school?tab=goals&child=asmi#waiting");
  });

  it("tells the Admin when the child has no guardian on record", () => {
    expect(goalCheckInNotices([row], titles, directory, names, NOW)[0]?.recipientMemberId).toBe("kunal");
  });

  it("says nothing once a grown-up has verified it", () => {
    expect(goalCheckInNotices([{ ...row, verified_at: "2026-10-20T07:00:00Z" }], titles, withGuardian, names, NOW)).toEqual([]);
  });

  const work = { id: "w1", child_member_id: "asmi", title: "Maths worksheet", status: "submitted", completed_at: NOW.toISOString() };

  it("asks the guardian about school work the same way, opening Homework where it is answered", () => {
    const [notice, ...rest] = schoolWorkNotices([work], withGuardian, names, NOW);
    expect(rest).toHaveLength(0);
    expect(notice).toMatchObject({ sourceType: "goal_checkin", sourceId: "w1", threadKey: "school-work:w1", recipientMemberId: "upasana", category: "school" });
    expect(notice!.title).toEqual({ key: "reminder.goalCheck.title", params: { name: "Asmi", goal: "Maths worksheet" } });
    expect(notice!.action.target).toBe("/school?tab=homework&child=asmi#waiting");
    expect(schoolWorkNotices([work], directory, names, NOW)[0]?.recipientMemberId).toBe("kunal");
  });

  it("says nothing about school work once it is answered", () => {
    expect(schoolWorkNotices([{ ...work, status: "done" }, { ...work, status: "pending", completed_at: null }], withGuardian, names, NOW)).toEqual([]);
  });
});

describe("something new to read in a chat (the owner, 2026-10-21)", () => {
  // Asmi signs in for these, so a child hears about Family chat too.
  const chatDirectory = buildDirectory(
    members.map((member) => (member.id === "asmi" ? { ...member, profile_id: "u4" } : member)),
    roles,
    [],
    [],
  );
  const chatNames = new Map([["kunal", "Kunal"], ["upasana", "Upasana"], ["asmi", "Asmi"], ["sunita", "Sunita"]]);
  const family = { id: "t-family", kind: "household" as const, title: null };
  const direct = { id: "t-direct", kind: "direct" as const, title: null };
  const message = (over: Partial<{ thread_id: string; author_member_id: string; created_at: string; body: string }> = {}) => ({
    thread_id: "t-family",
    author_member_id: "kunal",
    created_at: "2026-10-20T05:00:00Z",
    body: "Can someone pick up milk on the way home?",
    ...over,
  });
  const pair = [
    { thread_id: "t-direct", member_id: "kunal", left_at: null, last_read_at: null },
    { thread_id: "t-direct", member_id: "upasana", left_at: null, last_read_at: null },
  ];

  it("tells everyone in the family who did not write it — never the househelper", () => {
    const notices = chatNotices([family], [], [message()], chatDirectory, chatNames, NOW);
    expect(notices.map((notice) => notice.recipientMemberId).sort()).toEqual(["asmi", "upasana"]);
    expect(notices[0]).toMatchObject({ sourceType: "chat_thread", threadKey: "chat:t-family", category: "family", priority: "normal", action: { action: "open", target: "/chat/t-family" } });
    expect(notices[0]?.title).toEqual({ key: "reminder.chat.inChat", params: { chat: { msg: { key: "reminder.chat.family" } } } });
    expect(notices[0]?.body).toEqual({ key: "reminder.chat.body", params: { count: 1, names: { list: ["Kunal"] } } });
  });

  it("never carries what was said", () => {
    const notices = chatNotices([family, direct], pair, [message(), message({ thread_id: "t-direct" })], chatDirectory, chatNames, NOW);
    expect(notices.length).toBeGreaterThan(0);
    expect(JSON.stringify(notices)).not.toContain("milk");
  });

  it("a direct chat tells only the other person, by name", () => {
    const notices = chatNotices([direct], pair, [message({ thread_id: "t-direct" })], chatDirectory, chatNames, NOW);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ recipientMemberId: "upasana", title: { key: "reminder.chat.direct", params: { name: "Kunal" } } });
  });

  it("is gone once they have read it, and counts only what came after", () => {
    const read = [{ thread_id: "t-family", member_id: "upasana", left_at: null, last_read_at: "2026-10-20T05:30:00Z" }];
    const later = message({ created_at: "2026-10-20T05:45:00Z", author_member_id: "asmi" });
    expect(chatNotices([family], read, [message()], chatDirectory, chatNames, NOW).map((notice) => notice.recipientMemberId)).toEqual(["asmi"]);
    const upasana = chatNotices([family], read, [message(), later], chatDirectory, chatNames, NOW).find((notice) => notice.recipientMemberId === "upasana");
    expect(upasana?.body).toEqual({ key: "reminder.chat.body", params: { count: 1, names: { list: ["Asmi"] } } });
  });

  it("a mention by name is urgent and says so", () => {
    const notices = chatNotices([family], [], [message({ body: "@Upasana can you check the gas bill?" })], chatDirectory, chatNames, NOW);
    const upasana = notices.find((notice) => notice.recipientMemberId === "upasana");
    expect(upasana).toMatchObject({ priority: "high", title: { key: "reminder.chat.mention", params: { name: "Kunal", chat: { msg: { key: "reminder.chat.family" } } } } });
    expect(notices.find((notice) => notice.recipientMemberId === "asmi")?.priority).toBe("normal");
  });

  it("matches a mention as the composer writes it, and not inside another word", () => {
    expect(mentions("thanks @Upasana Chakraborty!", "Upasana Chakraborty")).toBe(true);
    expect(mentions("@asmi look", "Asmi")).toBe(true);
    expect(mentions("email asmi@example.com", "Asmi")).toBe(false);
    expect(mentions("@Asmita is here", "Asmi")).toBe(false);
  });

  it("someone who left a group hears nothing more from it", () => {
    const group = { id: "t-group", kind: "group" as const, title: "Diwali plans" };
    const people = [
      { thread_id: "t-group", member_id: "kunal", left_at: null, last_read_at: null },
      { thread_id: "t-group", member_id: "upasana", left_at: "2026-10-19T00:00:00Z", last_read_at: null },
      { thread_id: "t-group", member_id: "asmi", left_at: null, last_read_at: null },
    ];
    const notices = chatNotices([group], people, [message({ thread_id: "t-group" })], chatDirectory, chatNames, NOW);
    expect(notices.map((notice) => notice.recipientMemberId)).toEqual(["asmi"]);
    expect(notices[0]?.title).toEqual({ key: "reminder.chat.inChat", params: { chat: "Diwali plans" } });
  });
});

describe("an AI key a provider stopped taking (the owner, 2026-10-26)", () => {
  const row = (over: Partial<Parameters<typeof aiKeyNotices>[0][number]> = {}) => ({
    id: "alert-1",
    purpose: "gemini_voice" as const,
    provider: "google" as const,
    kind: "out_of_credits" as const,
    first_seen_at: "2026-10-20T05:58:00Z",
    last_seen_at: "2026-10-20T05:58:00Z",
    ...over,
  });

  it("tells the household's Admin at once, high enough to be emailed, and opens AI settings", () => {
    const [notice, ...rest] = aiKeyNotices([row()], directory, NOW);
    expect(rest).toEqual([]);
    expect(notice).toMatchObject({
      sourceType: "ai_key",
      threadKey: "ai_key:gemini_voice",
      recipientMemberId: adminOf(directory),
      priority: "high",
      title: { key: "reminder.aiKey.title.gemini_voice" },
      body: { key: "reminder.aiKey.body.out_of_credits", params: { provider: "Google" } },
      action: { action: "open", target: "/settings/ai" },
    });
  });

  it("tells a quota refusal only once it has lasted ten minutes, so a passing rate limit tells nobody", () => {
    expect(aiKeyNotices([row({ kind: "quota_exhausted", last_seen_at: "2026-10-20T06:03:00Z" })], directory, NOW)).toEqual([]);
    expect(aiKeyNotices([row({ kind: "quota_exhausted", last_seen_at: "2026-10-20T06:09:00Z" })], directory, NOW)).toHaveLength(1);
  });

  it("names the assistant's key apart from the voice key", () => {
    expect(aiKeyNotices([row({ purpose: "assistant", provider: "anthropic", kind: "key_rejected" })], directory, NOW)[0]?.title).toEqual({ key: "reminder.aiKey.title.assistant" });
  });
});
