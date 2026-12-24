import { describe, expect, it } from "vitest";

import { PURGE_GRACE_DAYS, purgeSoftDeleted, runRetentionCleanup } from "./cleanup";
import { makeDb, type Row, type Tables } from "./cleanup-fake";
import { DEFAULT_RETENTION_WINDOW_DAYS } from "./retention-window-repository";

const DAY = 86_400_000;
const NOW = new Date("2026-10-28T00:00:00.000Z");
const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY).toISOString();
const dayKey = (daysAgo: number) => iso(daysAgo).slice(0, 10);

const windowPolicy = (householdId: string, days: number | null): Row => ({
  household_id: householdId,
  category: "privacy",
  name: "Clean up passed entries after",
  active: true,
  rule: { days },
});

describe("runRetentionCleanup", () => {
  it("marks rows past the window, leaves recent ones, and audits counts only", async () => {
    const tables: Tables = {
      policies: [], // no window row → the default, 60 days
      availability_exceptions: [
        { id: "a-old", household_id: "h1", on_date: dayKey(200), soft_deleted_at: null },
        { id: "a-recent", household_id: "h1", on_date: dayKey(10), soft_deleted_at: null },
      ],
      family_event_changes: [
        { id: "c-old", household_id: "h1", created_at: iso(100), soft_deleted_at: null },
        { id: "c-recent", household_id: "h1", created_at: iso(30), soft_deleted_at: null },
      ],
      retention_cleanup_runs: [],
    };
    const summary = await runRetentionCleanup(makeDb(tables), NOW);

    expect(summary.marked).toBe(2);
    expect(tables.availability_exceptions!.find((r) => r.id === "a-old")!.soft_deleted_at).toBe(NOW.toISOString());
    expect(tables.availability_exceptions!.find((r) => r.id === "a-recent")!.soft_deleted_at).toBeNull();
    expect(tables.family_event_changes!.find((r) => r.id === "c-old")!.soft_deleted_at).toBe(NOW.toISOString());
    expect(tables.family_event_changes!.find((r) => r.id === "c-recent")!.soft_deleted_at).toBeNull();

    // Audit: counts, window and phase only — never an id or content.
    expect(tables.retention_cleanup_runs!).toHaveLength(2);
    for (const run of tables.retention_cleanup_runs!) {
      expect(run).toMatchObject({ household_id: "h1", phase: "soft_delete", affected: 1, window_days: DEFAULT_RETENTION_WINDOW_DAYS });
      expect(Object.keys(run)).not.toContain("id");
      expect(Object.keys(run)).not.toContain("title");
    }
  });

  it("is idempotent: a second run marks nothing new", async () => {
    const tables: Tables = {
      policies: [],
      availability_exceptions: [{ id: "a-old", household_id: "h1", on_date: dayKey(200), soft_deleted_at: null }],
      family_event_changes: [],
      retention_cleanup_runs: [],
    };
    const db = makeDb(tables);
    const first = await runRetentionCleanup(db, NOW);
    const second = await runRetentionCleanup(db, NOW);
    expect(first.marked).toBe(1);
    expect(second.marked).toBe(0);
    expect(tables.retention_cleanup_runs!).toHaveLength(1); // no new audit row on the empty run
  });

  it("respects the window boundary (just inside is kept, just outside is marked)", async () => {
    const tables: Tables = {
      policies: [],
      availability_exceptions: [
        { id: "inside", household_id: "h1", on_date: dayKey(59), soft_deleted_at: null },
        { id: "outside", household_id: "h1", on_date: dayKey(61), soft_deleted_at: null },
      ],
      family_event_changes: [],
      retention_cleanup_runs: [],
    };
    await runRetentionCleanup(makeDb(tables), NOW);
    expect(tables.availability_exceptions!.find((r) => r.id === "inside")!.soft_deleted_at).toBeNull();
    expect(tables.availability_exceptions!.find((r) => r.id === "outside")!.soft_deleted_at).toBe(NOW.toISOString());
  });

  it("skips a household that turned cleanup off", async () => {
    const tables: Tables = {
      policies: [windowPolicy("h-off", null)],
      availability_exceptions: [{ id: "a", household_id: "h-off", on_date: dayKey(500), soft_deleted_at: null }],
      family_event_changes: [],
      retention_cleanup_runs: [],
    };
    const summary = await runRetentionCleanup(makeDb(tables), NOW);
    expect(summary.marked).toBe(0);
    expect(tables.availability_exceptions![0]!.soft_deleted_at).toBeNull();
  });

  it("uses a shorter configured window", async () => {
    const tables: Tables = {
      policies: [windowPolicy("h1", 30)],
      availability_exceptions: [{ id: "a", household_id: "h1", on_date: dayKey(45), soft_deleted_at: null }],
      family_event_changes: [],
      retention_cleanup_runs: [],
    };
    await runRetentionCleanup(makeDb(tables), NOW);
    expect(tables.availability_exceptions![0]!.soft_deleted_at).toBe(NOW.toISOString());
  });

  it("cleans a passed one-off event but keeps protected, birthday, appointment and recent ones", async () => {
    const tables: Tables = {
      policies: [],
      availability_exceptions: [],
      family_event_changes: [],
      family_events: [
        { id: "past-outing", household_id: "h1", ends_at: iso(200), kind: "outing", protected: false, recurrence: null, soft_deleted_at: null },
        { id: "protected", household_id: "h1", ends_at: iso(200), kind: "outing", protected: true, recurrence: null, soft_deleted_at: null },
        { id: "birthday", household_id: "h1", ends_at: iso(200), kind: "birthday", protected: false, recurrence: null, soft_deleted_at: null },
        { id: "appointment", household_id: "h1", ends_at: iso(200), kind: "appointment", protected: false, recurrence: null, soft_deleted_at: null },
        { id: "recurring", household_id: "h1", ends_at: iso(200), kind: "outing", protected: false, recurrence: "FREQ=WEEKLY", soft_deleted_at: null },
        { id: "recent", household_id: "h1", ends_at: iso(10), kind: "outing", protected: false, recurrence: null, soft_deleted_at: null },
      ],
      retention_cleanup_runs: [],
    };
    await runRetentionCleanup(makeDb(tables), NOW);
    const marked = (id: string) => tables.family_events!.find((r) => r.id === id)!.soft_deleted_at;
    expect(marked("past-outing")).toBe(NOW.toISOString());
    expect(marked("protected")).toBeNull();
    expect(marked("birthday")).toBeNull();
    expect(marked("appointment")).toBeNull();
    expect(marked("recurring")).toBeNull();
    expect(marked("recent")).toBeNull();
  });

  it("skips the whole run when the windows cannot be read (fail-safe to keep)", async () => {
    const chain: Record<string, unknown> = {};
    Object.assign(chain, {
      select: () => chain,
      eq: () => chain,
      order: () => chain,
      range: async () => ({ data: null, error: { code: "boom" } }),
    });
    const db = { from: () => chain } as never;
    const summary = await runRetentionCleanup(db, NOW);
    expect(summary.skipped).toBe("windows_unreadable");
    expect(summary.marked).toBe(0);
  });
});

describe("the default the owner set (2026-12-24)", () => {
  it("is two months, and hidden entries wait 30 days more", () => {
    expect(DEFAULT_RETENTION_WINDOW_DAYS).toBe(60);
    expect(PURGE_GRACE_DAYS).toBe(30);
  });
});

describe("purgeSoftDeleted", () => {
  const hidden = (id: string, daysAgo: number | null, more: Row = {}): Row => ({
    id,
    household_id: "h1",
    ends_at: iso(500),
    kind: "outing",
    protected: false,
    recurrence: null,
    integration_id: null,
    soft_deleted_at: daysAgo === null ? null : iso(daysAgo),
    ...more,
  });
  const left = (tables: Tables) => tables.family_events!.map((row) => row.id);

  it("deletes for good only what has been hidden longer than the grace, and records counts only", async () => {
    const tables: Tables = { family_events: [hidden("ripe", 31), hidden("fresh", 29), hidden("live", null)], retention_cleanup_runs: [] };
    const summary = await purgeSoftDeleted(makeDb(tables), NOW);
    expect(left(tables)).toEqual(["fresh", "live"]);
    expect(summary.marked).toBe(1);
    expect(tables.retention_cleanup_runs).toEqual([
      { household_id: "h1", category: "family_events", phase: "purge", affected: 1, window_days: 60, ran_at: NOW.toISOString() },
    ]);
  });

  it("never deletes for a household that has since chosen to keep everything", async () => {
    const tables: Tables = { policies: [windowPolicy("h1", null)], family_events: [hidden("ripe", 400)] };
    await purgeSoftDeleted(makeDb(tables), NOW);
    expect(left(tables)).toEqual(["ripe"]);
  });

  it("deletes nothing when the households' choices cannot be read", async () => {
    const tables: Tables = { family_events: [hidden("ripe", 400)] };
    const summary = await purgeSoftDeleted(makeDb(tables, { failing: { "policies.select": "boom" } }), NOW);
    expect(summary.skipped).toBe("windows_unreadable");
    expect(left(tables)).toEqual(["ripe"]);
  });

  it("keeps a hidden event with a gift plan or an appointment, an imported one, and one since protected", async () => {
    const tables: Tables = {
      family_events: [hidden("gift", 400), hidden("health", 400), hidden("imported", 400, { integration_id: "i1" }), hidden("protected", 400, { protected: true }), hidden("plain", 400)],
      gift_plans: [{ id: "g", event_id: "gift" }],
      health_appointments: [{ id: "a", family_event_id: "health" }],
    };
    await purgeSoftDeleted(makeDb(tables), NOW);
    expect(left(tables)).toEqual(["gift", "health", "imported", "protected"]);
  });

  it("deletes nothing when what points at an event cannot be read, and says so", async () => {
    const tables: Tables = { family_events: [hidden("ripe", 400)] };
    const summary = await purgeSoftDeleted(makeDb(tables, { failing: { "gift_plans.select": "boom" } }), NOW);
    expect(left(tables)).toEqual(["ripe"]);
    expect(summary.outcomes.find((outcome) => outcome.category === "family_events")!.error).toBe("boom");
  });

  it("gets past a household that keeps everything, however many rows it has", async () => {
    const kept = Array.from({ length: 1200 }, (_, index) => hidden(`a${String(index).padStart(5, "0")}`, 400, { household_id: "h-off" }));
    const tables: Tables = { policies: [windowPolicy("h-off", null)], family_events: [...kept, hidden("z", 400)] };
    await purgeSoftDeleted(makeDb(tables), NOW);
    expect(tables.family_events).toHaveLength(1200);
    expect(left(tables)).not.toContain("z");
  });
});
