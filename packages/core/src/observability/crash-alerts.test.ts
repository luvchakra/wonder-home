import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toErrorBody } from "../api/errors";
import { crashed, crashedWith, crashMail, enableCrashAlerts, forgetCrashes, isOrdinary, MAX_CRASH_EMAILS_A_DAY, noteWatchStopped, raiseCrash, whatBroke, whereOf, type Crash } from "./crash-alerts";
import { setErrorReporter } from "./error-reporter";
import { setLogSink } from "./logger";

const NOW = new Date("2026-12-24T10:00:00Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);
const HOUR = 60 * 60_000;
const ENV = { WONDERHOME_PLATFORM_ADMINS: "spare@example.com:owner, helper@example.com:support" };
const crash = (over: Partial<Crash> = {}): Crash => ({ kind: "server", where: "/bills/[id]", what: "TypeError: x is undefined", reference: "123456", ...over });

type Row = { step: string; last_ok_at: string | null; last_error_at: string; last_error: string; summary: { count: number; since: string } };

/** The two tables the alerts read, with the filters they use. */
function database(options: { down?: boolean } = {}) {
  const rows = new Map<string, Row>();
  const from = (table: string) => {
    const tests: ((row: Row) => boolean)[] = [];
    let act: "select" | "insert" | "update" | "delete" = "select";
    let values: Partial<Row> = {};
    let head = false;
    const run = () => {
      if (options.down) return { data: null, count: null, error: { code: "57P01" } };
      if (table === "platform_admins") return { data: [{ profile_id: "p-owner" }], error: null };
      const hits = [...rows.values()].filter((row) => tests.every((ok) => ok(row)));
      if (act === "insert") {
        if (rows.has(values.step!)) return { data: null, error: { code: "23505" } };
        rows.set(values.step!, { last_ok_at: null, ...values } as Row);
        return { data: null, error: null };
      }
      if (act === "update") for (const row of hits) Object.assign(row, values);
      if (act === "delete") for (const row of hits) rows.delete(row.step);
      return head ? { data: null, count: hits.length, error: null } : { data: hits, error: null };
    };
    const query = {
      select: (_columns: string, how?: { head?: boolean }) => ((head = how?.head ?? false), query),
      insert: (next: Row) => ((act = "insert"), (values = next), query),
      update: (next: Partial<Row>) => ((act = "update"), (values = next), query),
      delete: () => ((act = "delete"), query),
      eq: (key: keyof Row, value: unknown) => (tests.push((row) => row[key] === value), query),
      is: (key: keyof Row, value: unknown) => (tests.push((row) => row[key] === value), query),
      in: () => query,
      limit: () => query,
      like: (key: "step", pattern: string) => (tests.push((row) => row[key].startsWith(pattern.replace("%", ""))), query),
      gte: (key: "last_ok_at", value: string) => (tests.push((row) => row[key] !== null && row[key]! >= value), query),
      lt: (key: "last_error_at", value: string) => (tests.push((row) => row[key] < value), query),
      maybeSingle: async () => {
        const { data, error } = run();
        return { data: (data as Row[] | null)?.[0] ? { ...(data as Row[])[0]! } : null, error };
      },
      then: (done: (answer: unknown) => unknown) => Promise.resolve(run()).then(done),
    };
    return query;
  };
  const auth = { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@example.com` } } }) } };
  return { rows, client: { from, auth } as unknown as SupabaseClient };
}

function mailer(ok = true) {
  const sent: { to: string; subject: string; text: string; html: string }[] = [];
  return { sent, send: async (mail: { to: string; subject: string; text: string; html: string }) => (sent.push(mail), ok ? { ok: true as const } : { ok: false as const, reason: "unreachable" as const }) };
}

beforeEach(() => {
  forgetCrashes();
  setLogSink(() => {});
});
afterEach(() => {
  setErrorReporter(null);
  setLogSink(null);
  vi.restoreAllMocks();
});

describe("telling the owner when the app breaks", () => {
  it("emails the platform's owner the first time, at once", async () => {
    const db = database();
    const mail = mailer();
    expect(await raiseCrash(crash(), { admin: db.client, mailer: mail, env: ENV, now: NOW })).toBe("told");
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({ to: "p-owner@example.com", subject: "WonderHome broke: /bills/[id]" });
    expect(mail.sent[0]!.text).toContain("Reference: 123456");
  });

  it("does not repeat itself the same day, then says how often it has happened", async () => {
    const db = database();
    const mail = mailer();
    const tell = (now: Date) => raiseCrash(crash(), { admin: db.client, mailer: mail, env: ENV, now });
    await tell(NOW);
    expect(await tell(later(5_000))).toBe("counted");
    expect(await tell(later(HOUR))).toBe("counted");
    expect(await tell(later(25 * HOUR))).toBe("told");
    expect(mail.sent.map((one) => one.subject)).toEqual(["WonderHome broke: /bills/[id]", "WonderHome is still breaking: /bills/[id]"]);
    expect(mail.sent[1]!.text).toContain("Seen at least 3 times");
  });

  it("sends once when two servers meet the same crash together", async () => {
    const db = database();
    const mail = mailer();
    const deps = { admin: db.client, mailer: mail, env: ENV, now: NOW };
    const first = raiseCrash(crash(), deps);
    forgetCrashes();
    expect((await Promise.all([first, raiseCrash(crash(), deps)])).sort()).toEqual(["counted", "told"]);
    expect(mail.sent).toHaveLength(1);
  });

  it("stops at a few a day, and a noisy browser never uses up the server's", async () => {
    const db = database();
    const mail = mailer();
    for (let n = 0; n < 10; n += 1) await raiseCrash(crash({ kind: "browser", where: `/${"a".repeat(n + 1)}` }), { admin: db.client, mailer: mail, env: ENV, now: NOW });
    expect(mail.sent).toHaveLength(MAX_CRASH_EMAILS_A_DAY.browser);
    expect(db.rows.size).toBe(10);
    expect(await raiseCrash(crash(), { admin: db.client, mailer: mail, env: ENV, now: NOW })).toBe("told");
  });

  it("tries again next time when no email could be sent", async () => {
    const db = database();
    expect(await raiseCrash(crash(), { admin: db.client, mailer: mailer(false), env: ENV, now: NOW })).toBe("unsent");
    expect(await raiseCrash(crash(), { admin: db.client, mailer: mailer(), env: ENV, now: later(2 * 60_000) })).toBe("told");
  });

  it("still tells, once, when the database is what is down", async () => {
    const db = database({ down: true });
    const mail = mailer();
    expect(await raiseCrash(crash(), { admin: db.client, mailer: mail, env: ENV, now: NOW })).toBe("told");
    expect(await raiseCrash(crash({ where: "/meals" }), { admin: db.client, mailer: mail, env: ENV, now: later(1_000) })).toBe("held");
    expect(mail.sent.map((one) => one.to)).toEqual(["spare@example.com"]);
  });

  it("goes where the owner chose in the portal, and is not owed again once switched off there", async () => {
    const env = { ...ENV, PORTAL_EMAIL_KEY: "k".repeat(43) };
    const portal = vi.spyOn(globalThis, "fetch");
    const mail = mailer();
    const db = database();
    portal.mockResolvedValueOnce(Response.json({ ok: true, to: ["chosen@example.com"] }));
    expect(await raiseCrash(crash(), { admin: db.client, mailer: mail, env, now: NOW })).toBe("told");
    portal.mockResolvedValueOnce(Response.json({ ok: true, to: [] }));
    expect(await raiseCrash(crash({ where: "/meals" }), { admin: db.client, mailer: mail, env, now: NOW })).toBe("told");
    portal.mockRejectedValueOnce(new TypeError("down"));
    expect(await raiseCrash(crash({ where: "/school" }), { admin: db.client, mailer: mail, env, now: NOW })).toBe("told");
    expect(mail.sent.map((one) => one.to)).toEqual(["chosen@example.com", "p-owner@example.com"]);
  });

  it("forgets a kind not seen for two months", async () => {
    const db = database();
    await raiseCrash(crash(), { admin: db.client, mailer: mailer(), env: ENV, now: NOW });
    await raiseCrash(crash({ where: "/meals" }), { admin: db.client, mailer: mailer(), env: ENV, now: later(61 * 24 * HOUR) });
    expect([...db.rows.values()].map((row) => row.last_error)).toEqual(["/meals · TypeError: x is undefined"]);
  });
});

describe("what an alert may say", () => {
  it("never carries what somebody typed, an address or an id", () => {
    expect(whatBroke(new Error("No bill called Asha's school fees"))).toBe("Error");
    expect(whatBroke(new SyntaxError(`Unexpected token 'h', "hello mum" is not valid JSON`))).toBe("SyntaxError");
    expect(whatBroke(new TypeError(`Invalid URL "https://x.test/a?token=1" for asha@example.com`))).toBe("TypeError: Invalid URL … for …");
    expect(whereOf("/api/v1/households/3f0c9d5e-1b2a-4c3d-8e9f-001122334455/bills?name=asha")).toBe("/api/v1/households/:id/bills");
    expect(whereOf("/e/AbCdEfGh")).toBe("/e/:id");
    expect(whereOf("/(auth)/sign-in/page")).toBe("/sign-in");
    expect(whereOf("/meals/recipe-card/[id]/route")).toBe("/meals/recipe-card/[id]");
  });

  it("keeps what helps: the type, the engine's words, the database's code", () => {
    expect(whatBroke(new TypeError("Cannot read properties of undefined (reading 'map')"))).toBe("TypeError: Cannot read properties of undefined (reading map)");
    expect(whatBroke(new Error("createBill failed: 23514"))).toBe("createBill failed: 23514");
    expect(whatBroke({ code: "PGRST116", message: "row for Asha" })).toBe("Error (PGRST116)");
    expect(whatBroke("a string")).toBe("Error");
    expect(whatBroke(null)).toBe("Error");
  });

  it("escapes what it shows", () => {
    expect(crashMail(crash({ what: "<img src=x>" }), { count: 1, since: NOW }, "https://home.example", NOW).html).not.toContain("<img src=x>");
  });

  it("leaves ordinary traffic out", () => {
    for (const thrown of [{ digest: "NEXT_REDIRECT;replace;/;307;" }, { digest: "NEXT_HTTP_ERROR_FALLBACK;404" }, { name: "AbortError" }, { name: "ChunkLoadError" }, { message: "aborted", code: "ECONNRESET" }, new Error('Failed to find Server Action "x"')]) {
      expect(isOrdinary(thrown), JSON.stringify(thrown)).toBe(true);
    }
    expect(isOrdinary(new TypeError("x is not a function"))).toBe(false);
  });
});

describe("switched on for the live site alone", () => {
  const LIVE = { VERCEL_ENV: "production" };
  const enable = (env: Record<string, string>) => {
    const tasks: unknown[] = [];
    enableCrashAlerts({ admin: () => database().client, schedule: (task) => void tasks.push(task), env });
    return tasks;
  };

  it("does nothing on test, a preview or a laptop", () => {
    for (const env of [{}, { VERCEL_ENV: "preview" }, { VERCEL_ENV: "production", WONDERHOME_ENV: "test" }]) {
      const tasks = enable(env as Record<string, string>);
      crashed(crash());
      expect(tasks).toEqual([]);
    }
  });

  it("hears a save that failed, though its screen answered the person itself; a refusal is not a crash", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tasks = enable(LIVE);
    toErrorBody(new Error("createBill failed: 42501"), "finance");
    expect(tasks).toHaveLength(0);
    toErrorBody(new Error("createBill failed: 23514"), "finance");
    expect(tasks).toHaveLength(1);
    crashedWith({ digest: "NEXT_REDIRECT;x" }, "/", null);
    expect(tasks).toHaveLength(1);
  });

  it("says when GitHub's jobs, and the outside watch with them, have been quiet for over an hour", () => {
    const tasks = enable(LIVE);
    noteWatchStopped([], NOW);
    noteWatchStopped([later(-30 * 60_000), later(-3 * HOUR)], NOW);
    expect(tasks).toHaveLength(0);
    noteWatchStopped([later(-2 * HOUR)], NOW);
    expect(tasks).toHaveLength(1);
    expect(crashMail(crash({ kind: "watch" }), { count: 1, since: NOW }, "https://home.example", NOW).subject).toBe("WonderHome's helper jobs on GitHub have stopped");
  });
});
