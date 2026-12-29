import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { forgetPlatformData } from "../lib/platform-cache";
import { setLogSink } from "../observability/logger";
import { ticketsNeed } from "../platform/overview";
import { makeDb, type Row, type Tables } from "../privacy/cleanup-fake";
import { handOverTickets, PORTAL_TICKETS_URL, ticketBody } from "./tickets";

const NOW = new Date("2026-12-30T10:00:00.000Z");
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();
const ENV = { PORTAL_EMAIL_KEY: "k".repeat(43) };
const REF = "9b2f6c1e-3f43-4d0c-9a53-0c1c6a3f1f11";

const queued = (more: Row = {}): Row => ({ ref: REF, state: "waiting", forget: false, attempts: 0, next_try_at: at(-1), created_at: at(-1), ...more });
const message = (more: Row = {}): Row => ({ id: REF, household_id: "home-1", profile_id: "person-1", kind: "complaint", area: "bills", message: "The bill page is slow", created_at: "2026-12-30T09:59:00+00:00", ...more });
const tables = (row: Row = queued(), messages: Row[] = [message()], on = true): Tables => ({
  feedback_tickets: [row],
  app_feedback: messages,
  platform_settings: on ? [{ key: "feedback.tickets", value: "on" }] : [],
});
const answers = (body: unknown, status = 200, headers: Record<string, string> = {}) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status, headers }));
const made = () => answers({ ok: true, ticket: "HOME-120", created: true });
const sentBody = (ask: ReturnType<typeof answers>, call = 0) => JSON.parse(String(ask.mock.calls[call]![1]!.body)) as Record<string, unknown>;

beforeEach(() => {
  forgetPlatformData("platform_settings");
  setLogSink(() => {});
});
afterEach(() => setLogSink(null));

describe("customer tickets", () => {
  it("sends only the message's id, kind, words, time and link, and keeps the ticket's number", async () => {
    const db = tables();
    const ask = made();
    expect(await handOverTickets(makeDb(db), ENV, ask, NOW)).toEqual({ sent: 1, forgotten: 0, waiting: 0 });
    const [url, init] = ask.mock.calls[0]!;
    expect(url).toBe(PORTAL_TICKETS_URL);
    expect(init).toMatchObject({ method: "POST", redirect: "error", headers: { authorization: `Bearer ${ENV.PORTAL_EMAIL_KEY}` } });
    expect(sentBody(ask)).toEqual({
      ref: REF,
      kind: "complaint",
      text: "The bill page is slow",
      at: "2026-12-30T09:59:00.000Z",
      link: `https://home.wonderapps.biz/platform-admin/feedback?message=${REF}`,
    });
    expect(db.feedback_tickets![0]).toMatchObject({ state: "sent", ticket: "HOME-120" });
    await handOverTickets(makeDb(db), ENV, ask, new Date(NOW.getTime() + 86_400_000));
    expect(ask).toHaveBeenCalledOnce();
  });

  it("maps every kind to one the portal knows, and shortens what is too long", () => {
    const kindOf = (kind: string) => ticketBody(message({ kind }) as never).kind;
    expect(["feature", "comment", "idea", "issue", "complaint"].map(kindOf)).toEqual(["feedback", "feedback", "idea", "problem", "complaint"]);
    const { text } = ticketBody(message({ message: "a".repeat(5000) }) as never);
    expect(text).toHaveLength(4000);
    expect(text.endsWith("…")).toBe(true);
  });

  it("sends nothing while it is off, without a key, or from the test site", async () => {
    const ask = made();
    await handOverTickets(makeDb(tables(queued(), [message()], false)), ENV, ask, NOW);
    forgetPlatformData("platform_settings");
    await handOverTickets(makeDb(tables()), {}, ask, NOW);
    await handOverTickets(makeDb(tables()), { ...ENV, WONDERHOME_ENV: "test" }, ask, NOW);
    expect(ask).not.toHaveBeenCalled();
  });

  it("keeps a message for later while the portal is down, and hands over the same id then", async () => {
    for (const down of [answers({}, 404), answers({}, 503), answers({ ok: false }), answers({}, 401), vi.fn<typeof fetch>(async () => Promise.reject(new TypeError("down")))]) {
      forgetPlatformData("platform_settings");
      const db = tables();
      expect(await handOverTickets(makeDb(db), ENV, down, NOW)).toMatchObject({ sent: 0, waiting: 1 });
      expect(db.feedback_tickets![0]).toMatchObject({ state: "waiting", attempts: 1, next_try_at: at(60) });
      const ask = made();
      await handOverTickets(makeDb(db), ENV, ask, new Date(NOW.getTime() + 30 * 60_000));
      expect(ask).not.toHaveBeenCalled();
      await handOverTickets(makeDb(db), ENV, ask, new Date(NOW.getTime() + 61 * 60_000));
      expect(sentBody(ask).ref).toBe(sentBody(down).ref);
      expect(db.feedback_tickets![0]).toMatchObject({ state: "sent" });
    }
  });

  it("stops at the first sign that the portal can't take more, and waits as long as it says", async () => {
    const db = tables();
    db.feedback_tickets!.push(queued({ ref: "second" }));
    db.app_feedback!.push(message({ id: "second" }));
    const ask = answers({}, 429, { "retry-after": "600" });
    await handOverTickets(makeDb(db), ENV, ask, NOW);
    expect(ask).toHaveBeenCalledOnce();
    expect(db.feedback_tickets!.map((row) => row.next_try_at).sort()).toEqual([at(-1), at(10)]);
  });

  it("never sends again what the portal refused, and gives up after a week", async () => {
    const refused = tables();
    await handOverTickets(makeDb(refused), ENV, answers({}, 400), NOW);
    expect(refused.feedback_tickets![0]).toMatchObject({ state: "refused", last_status: 400 });
    forgetPlatformData("platform_settings");
    const old = tables(queued({ created_at: at(-8 * 24 * 60) }));
    const ask = made();
    await handOverTickets(makeDb(old), ENV, ask, NOW);
    expect(ask).not.toHaveBeenCalled();
    expect(old.feedback_tickets![0]).toMatchObject({ state: "gave_up" });
  });

  it("asks the portal to forget a removed message, also while tickets are off, until it has", async () => {
    const db = tables(queued({ state: "sent", ticket: "HOME-120", forget: true, attempts: 1, created_at: at(-300 * 24 * 60) }), [], false);
    await handOverTickets(makeDb(db), ENV, answers({}, 500), NOW);
    expect(db.feedback_tickets).toHaveLength(1);
    const ask = answers({ ok: true, found: true });
    expect(await handOverTickets(makeDb(db), ENV, ask, new Date(NOW.getTime() + 61 * 60_000))).toMatchObject({ forgotten: 1 });
    expect(sentBody(ask)).toEqual({ forget: REF });
    expect(db.feedback_tickets).toEqual([]);
  });

  it("never fails whoever called it", async () => {
    expect(await handOverTickets(makeDb(tables(), { failing: { "feedback_tickets.select": "42P01" } }), ENV, made(), NOW)).toEqual({ sent: 0, forgotten: 0, waiting: 0 });
  });

  it("tells staff only when a message is stuck", () => {
    expect(ticketsNeed(0)).toBeNull();
    expect(ticketsNeed(null)).toBeNull();
    expect(ticketsNeed(2)?.title).toBe("2 messages have no customer ticket");
  });
});
