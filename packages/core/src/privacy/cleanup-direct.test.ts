import { describe, expect, it } from "vitest";

import { cleanSetAsideHomeSend, cleanSettledNotifications } from "./cleanup-direct";
import { makeDb, type Row, type Tables } from "./cleanup-fake";

const NOW = new Date("2027-01-10T00:00:00.000Z");
const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString();
const chose = (householdId: string, days: number | null): Row => ({ household_id: householdId, category: "privacy", name: "Clean up passed entries after", active: true, rule: { days } });
const ids = (rows: Row[] | undefined) => (rows ?? []).map((row) => row.id);

describe("cleanSettledNotifications", () => {
  const notice = (id: string, status: string, daysAgo: number, household = "h1"): Row => ({ id, household_id: household, status, updated_at: iso(daysAgo) });

  it("deletes settled ones past the window, never an open or a recent one", async () => {
    const tables: Tables = {
      notifications: [notice("acted", "acted", 61), notice("dismissed", "dismissed", 61), notice("expired", "expired", 61), notice("resolved", "resolved", 61), notice("open", "delivered", 170), notice("seen", "seen", 170), notice("recent", "acted", 59)],
      retention_cleanup_runs: [],
    };
    const summary = await cleanSettledNotifications(makeDb(tables), NOW);
    expect(ids(tables.notifications)).toEqual(["open", "seen", "recent"]);
    expect(summary.marked).toBe(4);
    expect(tables.retention_cleanup_runs).toMatchObject([{ household_id: "h1", category: "notifications", phase: "purge", affected: 4 }]);
  });

  it("follows each household's own choice, and keeps 60 days for reminder timing whatever it is", async () => {
    const tables: Tables = {
      policies: [chose("off", null), chose("long", 180), chose("short", 30)],
      notifications: [notice("a", "acted", 170, "off"), notice("b", "acted", 170, "long"), notice("c", "acted", 45, "short"), notice("d", "acted", 61, "short")],
    };
    await cleanSettledNotifications(makeDb(tables), NOW);
    expect(ids(tables.notifications)).toEqual(["a", "b", "c"]);
  });
});

describe("cleanSetAsideHomeSend", () => {
  const item = (id: string, more: Row = {}): Row => ({
    id,
    household_id: "h1",
    status: "archived",
    classified_kind: "unknown",
    archive_reason: "not_household",
    parent_item_id: null,
    file_path: `h1/${id}`,
    updated_at: iso(91),
    ...more,
  });

  it("deletes a set-aside item with its file, 30 days after the window", async () => {
    const tables: Tables = { home_send_items: [item("old"), item("recent", { updated_at: iso(89) })], retention_cleanup_runs: [] };
    const removed: string[] = [];
    const summary = await cleanSetAsideHomeSend(makeDb(tables, { removed }), NOW);
    expect(ids(tables.home_send_items)).toEqual(["recent"]);
    expect(removed).toEqual(["h1/old"]);
    expect(summary.marked).toBe(1);
  });

  it("keeps money, health, household notes, and anything still in use or waiting", async () => {
    const tables: Tables = {
      home_send_items: [
        item("bill", { classified_kind: "bill" }),
        item("receipt", { classified_kind: "receipt" }),
        item("health", { classified_kind: "health_document" }),
        item("note", { archive_reason: "kept_as_note" }),
        item("routed", { status: "routed" }),
        item("waiting", { status: "classified" }),
        item("live-entry"),
        item("undone-bill-part", { status: "undone" }),
        item("undone-event", { status: "undone", classified_kind: "event" }),
      ],
      homesend_changes: [
        { id: "1", intake_id: "live-entry", domain: "event", undone_at: null },
        { id: "2", intake_id: "undone-bill-part", domain: "bill", undone_at: iso(100) },
        { id: "3", intake_id: "undone-event", domain: "event", undone_at: iso(100) },
      ],
    };
    const removed: string[] = [];
    await cleanSetAsideHomeSend(makeDb(tables, { removed }), NOW);
    expect(ids(tables.home_send_items)).toEqual(["bill", "receipt", "health", "note", "routed", "waiting", "live-entry", "undone-bill-part"]);
    expect(removed).toEqual(["h1/undone-event"]);
  });

  it("keeps an email whose attachment must be kept, and takes the attachments' files with one that goes", async () => {
    const attachment = (id: string, parent: string, more: Row = {}) => item(id, { parent_item_id: parent, updated_at: iso(1), ...more });
    const tables: Tables = {
      home_send_items: [item("mail-a", { file_path: null }), attachment("a-bill", "mail-a", { classified_kind: "bill" }), item("mail-b", { file_path: null }), attachment("b-advert", "mail-b")],
    };
    const removed: string[] = [];
    await cleanSetAsideHomeSend(makeDb(tables, { removed }), NOW);
    expect(ids(tables.home_send_items)).toContain("mail-a");
    expect(ids(tables.home_send_items)).not.toContain("mail-b");
    expect(removed).toEqual(["h1/b-advert"]);
  });

  it("keeps the items when their files can't be removed, or their entries can't be read", async () => {
    for (const options of [{ storageFails: true }, { failing: { "homesend_changes.select": "boom" } }]) {
      const tables: Tables = { home_send_items: [item("old")] };
      const summary = await cleanSetAsideHomeSend(makeDb(tables, options), NOW);
      expect(ids(tables.home_send_items)).toEqual(["old"]);
      expect(summary.outcomes[0]!.error).toBeTruthy();
    }
  });

  it("deletes nothing for a household that keeps everything, or when the choices can't be read", async () => {
    const off: Tables = { policies: [chose("h1", null)], home_send_items: [item("old", { updated_at: iso(900) })] };
    await cleanSetAsideHomeSend(makeDb(off), NOW);
    expect(ids(off.home_send_items)).toEqual(["old"]);
    const unread: Tables = { home_send_items: [item("old", { updated_at: iso(900) })] };
    expect((await cleanSetAsideHomeSend(makeDb(unread, { failing: { "policies.select": "boom" } }), NOW)).skipped).toBe("windows_unreadable");
    expect(ids(unread.home_send_items)).toEqual(["old"]);
  });
});
