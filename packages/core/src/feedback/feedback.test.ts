import { readFileSync } from "node:fs";

import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { en } from "../i18n/messages/en";
import { feedbackNeed } from "../platform/overview";
import type { PlatformAdmin } from "../platform/admin";
import { FEEDBACK_AREAS, FEEDBACK_KINDS, FEEDBACK_MAX, FEEDBACK_STATUSES, feedbackAreaKey, feedbackAreasFor, feedbackMessage } from "./feedback";
import { answerFeedback, countNewFeedback, FEEDBACK_VIEWS, listFeedbackForStaff, listOwnFeedback, sendFeedback } from "./repository";

const migration = readFileSync(new URL("../../../../supabase/migrations/20261223110000_app_feedback.sql", import.meta.url), "utf8");
const kinds = readFileSync(new URL("../../../../supabase/migrations/20261229090000_feedback_complaints.sql", import.meta.url), "utf8");
const listed = (values: readonly string[]) => `(${values.map((value) => `'${value}'`).join(", ")})`;

describe("what feedback can be", () => {
  it("has the same kinds and statuses as the database", () => {
    expect(kinds).toContain(`kind in ${listed(FEEDBACK_KINDS)}`);
    expect(migration).toContain(`status in ${listed(FEEDBACK_STATUSES)}`);
  });

  it("names every part of the app in words, and in a shape the database keeps", () => {
    for (const area of FEEDBACK_AREAS) {
      expect(en[feedbackAreaKey(area)], area).toBeTruthy();
      expect(area).toMatch(/^[a-z]{2,30}$/);
    }
  });

  it("offers only the parts this person has", () => {
    const child = feedbackAreasFor(["school", "meals"]);
    expect(child).toEqual(["app", "home", "calendar", "ai", "family", "school", "meals", "notifications"]);
    expect(child).not.toContain("bills");
  });

  it("puts every status in exactly one of the team's views", () => {
    expect(Object.values(FEEDBACK_VIEWS).flat().sort()).toEqual([...FEEDBACK_STATUSES].sort());
  });
});

describe("the words", () => {
  it("keeps line breaks as one character and drops the space around", () => {
    expect(feedbackMessage("  one\r\ntwo\rthree \n")).toBe("one\ntwo\nthree");
  });
  it("refuses too little and too much", () => {
    expect(feedbackMessage("  a ")).toBeNull();
    expect(feedbackMessage("a".repeat(FEEDBACK_MAX))).toHaveLength(FEEDBACK_MAX);
    expect(feedbackMessage("a".repeat(FEEDBACK_MAX + 1))).toBeNull();
  });
});

/** A client whose every query answers `result`, whatever is chained on it. */
function client(result: unknown) {
  const from = vi.fn(() => {
    const chain: unknown = new Proxy({}, { get: (_target, key) => (key === "then" ? (done: (value: unknown) => void) => done(result) : () => chain) });
    return chain;
  });
  return { client: { from } as unknown as SupabaseClient, from };
}

describe("reading and sending", () => {
  const words = { kind: "idea", area: "meals", message: "hello", householdId: "h", profileId: "p" } as const;

  it("says why a send was refused", async () => {
    expect(await sendFeedback(client({ error: null }).client, words)).toEqual({ ok: true });
    expect(await sendFeedback(client({ error: { code: "WH429" } }).client, words)).toEqual({ ok: false, reason: "limit" });
    expect(await sendFeedback(client({ error: { code: "PGRST205" } }).client, words)).toEqual({ ok: false, reason: "unavailable" });
    expect(await sendFeedback(client({ error: { code: "42501" } }).client, words)).toEqual({ ok: false, reason: "failed" });
  });

  it("never fails the page when the list cannot be read", async () => {
    expect(await listOwnFeedback(client({ data: null, error: { code: "PGRST205" } }).client, "p")).toBeNull();
  });
});

describe("the team's side", () => {
  const support: PlatformAdmin = { profileId: "s", role: "support" };
  const stranger = { profileId: "x", role: "support" } as PlatformAdmin;

  it("reads a page with who sent each, and says when the table is missing", async () => {
    const row = { id: "1", kind: "issue", area: "gone", message: "m", status: "new", reply: null, created_at: "2026-12-23T00:00:00Z", handled_at: null, sender: { display_name: "Priya" } };
    expect(await listFeedbackForStaff(client({ data: [row], error: null, count: 26 }).client, support, { view: "new", page: 1 })).toEqual({
      total: 26,
      rows: [{ id: "1", kind: "issue", area: "app", message: "m", status: "new", reply: null, createdAt: "2026-12-23T00:00:00Z", handledAt: null, from: "Priya" }],
    });
    expect(await listFeedbackForStaff(client({ data: null, error: { code: "42P01" } }).client, support, { view: "new", page: 1 })).toBeNull();
    expect(await listFeedbackForStaff(client({ data: null, error: { code: "PGRST103" } }).client, support, { view: "new", page: 9 })).toEqual({ total: 0, rows: [] });
  });

  it("says when the writer has removed it before the answer was saved", async () => {
    expect(await answerFeedback(client({ data: [], error: null }).client, support, { id: "1", status: "done", reply: null })).toBe(false);
  });

  it("asks for the capability before touching the service role", async () => {
    vi.resetModules();
    vi.doMock("../platform/admin", () => ({ platformCan: () => false }));
    const guarded = await import("./repository");
    const db = client({ data: [], error: null, count: 0 });
    await expect(guarded.listFeedbackForStaff(db.client, stranger, { view: "new", page: 1 })).rejects.toThrow(/cannot read feedback/);
    await expect(guarded.countNewFeedback(db.client, stranger)).rejects.toThrow(/cannot read feedback/);
    await expect(guarded.answerFeedback(db.client, stranger, { id: "1", status: "done", reply: null })).rejects.toThrow(/cannot read feedback/);
    expect(db.from).not.toHaveBeenCalled();
    vi.doUnmock("../platform/admin");
  });

  it("raises a Needs you only when something is unread", async () => {
    expect(await countNewFeedback(client({ count: 2, error: null }).client, support)).toBe(2);
    expect(feedbackNeed(0)).toBeNull();
    expect(feedbackNeed(null)).toBeNull();
    expect(feedbackNeed(1)?.title).toBe("1 message from people is waiting to be read");
    expect(feedbackNeed(2)?.severity).toBe("tidy");
  });
});
