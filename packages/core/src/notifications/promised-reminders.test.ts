import { describe, expect, it } from "vitest";

import { checkupStageNow, runCheckupReminderSweep } from "../health/checkup-reminders";
import { checkTemplate } from "../whatsapp/self-check";
import { reconcileHouseholdReminders } from "./reconcile";
import { assetSubjects, groceriesRunningLow, petCareToRemind, type HomeAssetRow, type SourceContext, type StockedRow } from "./sources";
import { memoryDatabase } from "./test-support";
import { formatterFor } from "../i18n/format";
import { NO_MEMBER_CHOICES, parseHouseholdSettings, resolvePreferences } from "../i18n/preferences";
import { createWhatsAppAdapter } from "./whatsapp";

/**
 * Reminders the app promised and nothing ever made (2026-12-24): groceries,
 * pet care, appliances, rechecks. And why WhatsApp refused the rest.
 */

const H = "h1";
const ist = (local: string) => new Date(`${local}:00+05:30`);
const context = (local: string): SourceContext => ({
  timeZone: "Asia/Kolkata",
  now: ist(local),
  format: formatterFor(resolvePreferences(NO_MEMBER_CHOICES, parseHouseholdSettings({ timezone: "Asia/Kolkata", region: "IN", currency: "INR", language: "en" }))),
});

const milk: StockedRow = { name: "Milk", category: "grocery", low_level: 1, typical_quantity: 1, days_per_unit: null, evidence_basis: null, last_purchased_on: null, last_purchased_quantity: null, balance: null, listed: false };
const counted = (quantity: number, at: string) => ({ quantity, updated_at: ist(at).toISOString() });
const names = (rows: StockedRow[], at: string) => groceriesRunningLow(rows, context(at)).map((row) => row.name);

describe("groceries", () => {
  it("says what has just run low, and stops saying it", () => {
    const low = { ...milk, balance: counted(1, "2026-12-23T18:00") };
    expect(names([low], "2026-12-23T19:00")).toEqual(["Milk"]);
    expect(names([low], "2026-12-24T17:00")).toEqual(["Milk"]);
    expect(names([low], "2026-12-25T09:00")).toEqual([]);
  });

  it("says nothing for what is plentiful, already listed, or never counted", () => {
    expect(names([{ ...milk, balance: counted(4, "2026-12-24T08:00") }, { ...milk, balance: counted(0, "2026-12-24T08:00"), listed: true }, milk], "2026-12-24T17:00")).toEqual([]);
  });

  it("goes by past purchases only where nobody has counted", () => {
    const bought = { ...milk, days_per_unit: 10, evidence_basis: "purchase_history", last_purchased_on: "2026-12-17", last_purchased_quantity: 1 };
    // Runs out on the 27th; groceries are said three days ahead.
    expect(names([bought], "2026-12-23T17:00")).toEqual([]);
    expect(names([bought], "2026-12-24T17:00")).toEqual(["Milk"]);
    expect(names([{ ...bought, balance: counted(5, "2026-12-20T08:00") }], "2026-12-24T17:00")).toEqual([]);
  });
});

describe("pet care", () => {
  it("comes round again although nobody marked it done", () => {
    const weekly = { due_on: "2026-12-01", last_done_on: null, interval_days: 7 };
    expect(petCareToRemind(weekly, "2026-12-01")).toBe("2026-12-01");
    expect(petCareToRemind(weekly, "2026-12-02")).toBe("2026-12-08");
    expect(petCareToRemind(weekly, "2026-12-24")).toBe("2026-12-29");
  });

  it("leaves a one-off in the past alone, and counts a rhythm never done from when it was added", () => {
    expect(petCareToRemind({ due_on: "2026-12-01", last_done_on: null, interval_days: null }, "2026-12-24")).toBe("2026-12-01");
    expect(petCareToRemind({ due_on: null, last_done_on: null, interval_days: 30, created_at: "2026-12-01T10:00:00Z" }, "2026-12-24")).toBe("2026-12-31");
  });
});

const purifier: HomeAssetRow = { id: "a1", name: "Water purifier", service_interval_days: 90, last_serviced_on: "2026-10-01", warranty_expires_on: null, amc_expires_on: null, responsible_member_id: "kunal", created_at: "2026-09-01T00:00:00Z" };

function household(seed: Record<string, Record<string, unknown>[]>) {
  return memoryDatabase({
    households: [{ id: H, timezone: "Asia/Kolkata", region: "IN", currency: "INR", measurement_system: "metric", default_language: "en", status: "active" }],
    household_members: [{ id: "kunal", household_id: H, profile_id: "p1", member_type: "adult", status: "active", display_name: "Kunal", date_of_birth: null }],
    household_roles: [{ household_id: H, member_id: "kunal", role: "head" }],
    ...seed,
  });
}

describe("appliances", () => {
  it("reminds a week before a service and on the day, and clears once it is recorded", async () => {
    const asset = { ...purifier, household_id: H, status: "active" };
    const db = household({ home_assets: [asset] });
    const pass = (at: string) => reconcileHouseholdReminders(db.client, H, { now: ist(at), force: true, adapters: {} as never });
    const rows = () => (db.tables.notifications ?? []) as { title: string; body: string; status: string }[];
    // 90 days after 1 October is 30 December.
    await pass("2026-12-23T10:00");
    expect(rows()).toMatchObject([{ title: "Water purifier service", status: "delivered" }]);
    expect(rows()[0]!.body).toContain("is due on");
    await pass("2026-12-30T10:00");
    expect(rows()).toMatchObject([{ body: "Water purifier service is due today.", status: "delivered" }]);
    db.tables.home_assets![0]!.last_serviced_on = "2026-12-30";
    await pass("2026-12-30T12:00");
    expect(rows()[0]!.status).toBe("resolved");
  });

  it("brings back nothing old: a service long missed and cover long ended make no reminder", async () => {
    const db = household({ home_assets: [{ ...purifier, household_id: H, status: "active", last_serviced_on: "2025-01-01", warranty_expires_on: "2026-01-01" }] });
    await reconcileHouseholdReminders(db.client, H, { now: ist("2026-12-24T11:00"), force: true, adapters: {} as never });
    expect(db.tables.notifications ?? []).toEqual([]);
  });

  it("covers a warranty and a service contract, and is quiet once a service is asked for", () => {
    const covered = { ...purifier, warranty_expires_on: "2027-01-10", amc_expires_on: "2027-02-10" };
    expect(assetSubjects(covered, false, context("2026-12-24T10:00")).map((subject) => subject.threadKey)).toEqual(["home_asset:a1:service:2026-12-30", "home_asset:a1:warranty:2027-01-10", "home_asset:a1:amc:2027-02-10"]);
    expect(assetSubjects(covered, true, context("2026-12-24T10:00")).map((subject) => subject.threadKey)).not.toContain("home_asset:a1:service:2026-12-30");
  });
});

describe("rechecks", () => {
  it("comes a week before and on the day, from 9:00 on the household's clock", () => {
    expect(checkupStageNow("2026-12-31", ist("2026-12-24T08:59"), "Asia/Kolkata")).toBeNull();
    expect(checkupStageNow("2026-12-31", ist("2026-12-24T09:00"), "Asia/Kolkata")).toBe("week");
    expect(checkupStageNow("2026-12-31", ist("2026-12-31T09:05"), "Asia/Kolkata")).toBe("day");
    expect(checkupStageNow("2026-12-31", ist("2027-01-01T09:05"), "Asia/Kolkata")).toBeNull();
  });

  it("is sent once, to the person it is for, and not when it is already booked", async () => {
    const checkup = { household_id: H, member_id: "kunal", label: "Recheck HbA1c", status: "active", next_due_on: "2026-12-31", linked_appointment_id: null, households: { timezone: "Asia/Kolkata", region: "IN", currency: "INR", measurement_system: "metric", default_language: "en" } };
    const db = household({ health_checkups: [{ ...checkup, id: "c1" }, { ...checkup, id: "c2", linked_appointment_id: "a9" }], member_guardians: [], notification_preferences: [] });
    expect((await runCheckupReminderSweep(db.client, ist("2026-12-24T09:05"))).sent).toBe(1);
    expect((await runCheckupReminderSweep(db.client, ist("2026-12-24T09:10"))).sent).toBe(0);
    expect(db.tables.notifications).toMatchObject([{ recipient_member_id: "kunal", source_type: "health_checkup", title: "Recheck HbA1c", thread_key: "health_checkup:c1:week:2026-12-31" }]);
  });
});

describe("why WhatsApp refused", () => {
  const answer = (status: number, code: number) => createWhatsAppAdapter({ accessToken: "t", phoneNumberId: "1", templateName: "n", templateLanguage: "en", fetch: (async () => Response.json({ error: { code } }, { status })) as never });
  const note = { title: "a", body: "b", priority: "normal" } as never;

  it("keeps Meta's number, and tells a set-up fault from a busy moment", async () => {
    expect(await answer(404, 132001).send(note, "+919999999999")).toMatchObject({ ok: false, error: { code: "not_configured", retryable: false, providerCode: 132001 } });
    expect(await answer(400, 100).send(note, "+919999999999")).toMatchObject({ ok: false, error: { code: "rejected", retryable: false, providerCode: 100 } });
    expect(await answer(500, 131000).send(note, "+919999999999")).toMatchObject({ ok: false, error: { code: "unavailable", retryable: true } });
  });

  const template = (data: unknown[]) => checkTemplate({ wabaId: "w", accessToken: "t", name: "notice", language: "en", fetch: (async () => Response.json({ data })) as never });
  const body = [{ type: "BODY", text: "*{{1}}* {{2}} Sent by WonderHome." }];
  it("the admin test says what is wrong with the template", async () => {
    expect(await template([{ name: "notice_2", language: "en", status: "APPROVED", components: body }])).toMatchObject({ ok: false, title: "No template called notice" });
    expect(await template([{ name: "notice", language: "en_US", status: "APPROVED", components: body }])).toMatchObject({ ok: false, title: "Reminder template is in another language" });
    expect(await template([{ name: "notice", language: "en", status: "PENDING", components: body }])).toMatchObject({ ok: false, title: "Reminder template is not approved" });
    expect(await template([{ name: "notice", language: "en", status: "APPROVED", components: [{ type: "BODY", text: "Hello {{1}}" }] }])).toMatchObject({ ok: false, title: "Reminder template has the wrong variables" });
    expect(await template([{ name: "notice", language: "en", status: "APPROVED", components: body }])).toMatchObject({ ok: true });
  });
});
