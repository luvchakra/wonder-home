import { describe, expect, it } from "vitest";

import { settingDefinition } from "../platform/settings/registry";
import { makeDb, type Row, type Tables } from "./cleanup-fake";
import { cleanPlatformRetention } from "./cleanup-platform";
import { PLATFORM_RETENTION, platformRetention, type PlatformRetentionKey } from "./platform-retention";

const NOW = new Date("2027-01-10T00:00:00.000Z");
const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString();
const ids = (rows: Row[] | undefined) => (rows ?? []).map((row) => row.id);
const message = (id: string, daysAgo: number, more: Row = {}): Row => ({ id, household_id: "h1", received_at: iso(daysAgo), updated_at: iso(1), processing_status: "processed", ...more });
const feedback = (id: string, daysAgo: number, more: Row = {}): Row => ({ id, household_id: "h1", created_at: iso(daysAgo), updated_at: iso(1), status: "new", ...more });
const saved = (env: Record<string, string>) => (key: PlatformRetentionKey) => platformRetention(key, env, "loaded");

describe("cleanPlatformRetention", () => {
  it("deletes WhatsApp messages after two months and feedback after a year, by when they were sent", async () => {
    const tables: Tables = {
      whatsapp_messages: [message("w61", 61), message("w59", 59), message("stuck", 61, { processing_status: "received" })],
      app_feedback: [feedback("f366", 366), feedback("f364", 364), feedback("answered", 366, { status: "done" })],
      home_send_items: [{ id: "item", household_id: "h1" }],
      retention_cleanup_runs: [],
    };
    const summary = await cleanPlatformRetention(makeDb(tables), NOW, saved({}));
    expect(ids(tables.whatsapp_messages)).toEqual(["w59"]);
    expect(ids(tables.app_feedback)).toEqual(["f364"]);
    expect(ids(tables.home_send_items)).toEqual(["item"]);
    expect(summary).toMatchObject({ marked: 4, outcomes: [{ category: "whatsapp_messages", marked: 2 }, { category: "app_feedback", marked: 2 }] });
    expect(tables.retention_cleanup_runs).toMatchObject([
      { category: "whatsapp_messages", phase: "purge", affected: 2, window_days: 60 },
      { category: "app_feedback", phase: "purge", affected: 2, window_days: 365 },
    ]);
  });

  it("follows the times saved in Platform admin, each on its own", async () => {
    const tables: Tables = { whatsapp_messages: [message("w61", 61), message("w91", 91)], app_feedback: [feedback("f91", 91), feedback("f89", 89)] };
    await cleanPlatformRetention(makeDb(tables), NOW, saved({ WONDERHOME_WHATSAPP_RETENTION_DAYS: "90", WONDERHOME_FEEDBACK_RETENTION_DAYS: "90" }));
    expect(ids(tables.whatsapp_messages)).toEqual(["w61"]);
    expect(ids(tables.app_feedback)).toEqual(["f89"]);
  });

  it("deletes nothing, and says so, while the saved times can't be read", async () => {
    const tables: Tables = { whatsapp_messages: [message("w900", 900)], app_feedback: [feedback("f900", 900)] };
    const summary = await cleanPlatformRetention(makeDb(tables), NOW, (key) => platformRetention(key, {}, "not_loaded"));
    expect(ids(tables.whatsapp_messages)).toEqual(["w900"]);
    expect(ids(tables.app_feedback)).toEqual(["f900"]);
    expect(summary.skipped).toBe("windows_unreadable");
  });

  it("deletes nothing on a value it can't make sense of", async () => {
    const tables: Tables = { whatsapp_messages: [message("w900", 900)] };
    await cleanPlatformRetention(makeDb(tables), NOW, saved({ WONDERHOME_WHATSAPP_RETENTION_DAYS: "soon" }));
    expect(ids(tables.whatsapp_messages)).toEqual(["w900"]);
  });

  it("still cleans one when the other fails, and reports the failure", async () => {
    const tables: Tables = { whatsapp_messages: [message("w61", 61)], app_feedback: [feedback("f366", 366)] };
    const summary = await cleanPlatformRetention(makeDb(tables, { failing: { "whatsapp_messages.delete": "57014" } }), NOW, saved({}));
    expect(ids(tables.whatsapp_messages)).toEqual(["w61"]);
    expect(ids(tables.app_feedback)).toEqual([]);
    expect(summary.outcomes[0]).toMatchObject({ error: "57014", marked: 0 });
  });
});

describe("the Platform admin settings", () => {
  it("start at the times the cleanup uses, and every choice is one it understands", () => {
    for (const key of Object.keys(PLATFORM_RETENTION) as PlatformRetentionKey[]) {
      const { setting, defaultDays } = PLATFORM_RETENTION[key];
      const definition = settingDefinition(setting)!;
      expect(definition.defaultValue).toBe(String(defaultDays));
      if (definition.input.type !== "choice") throw new Error("a choice is picked, not typed");
      for (const { value } of definition.input.options) expect(platformRetention(key, { [setting]: value }, "loaded").days).toBe(Number(value));
    }
  });
});
