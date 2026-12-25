import { describe, expect, it } from "vitest";

import { startersEn } from "../i18n/messages/areas/starters/en";
import { NO_FACTS, STARTER_KEYS, forRecord, nextStepsFor, screenOfPath, startersFor, type StarterFacts } from "./starters";

const EVERYTHING: StarterFacts = { tomorrow: true, week: true, openBills: true, nextBill: "Electricity", toBuy: true, groceries: true, dinnerTonight: true, childWithSchool: "Asmi", appointment: true };
const ID = "3f2b7a10-0c1d-4e5f-8a9b-0c1d2e3f4a5b";
const today = "2026-12-23";
const keys = (starters: readonly { key: string }[]) => starters.map((starter) => starter.key);

describe("what HomeTalk offers to be asked", () => {
  it("names only what this household has on record", () => {
    const empty = startersFor({ screen: null, record: null, facts: NO_FACTS, today });
    expect(empty.near).toEqual([]);
    expect(keys(empty.anytime)).toEqual(["needs", "outing", "coriander", "canDo"]);
    expect(JSON.stringify(startersFor({ screen: null, record: null, facts: EVERYTHING, today }))).not.toMatch(/Anaya|Priya/);
  });

  it("leads with the next bill, the day and the child who has something ahead", () => {
    const { anytime } = startersFor({ screen: null, record: null, facts: EVERYTHING, today });
    expect(anytime).toHaveLength(6);
    expect(anytime.map((starter) => starter.utterance)).toEqual(expect.arrayContaining(["When is the Electricity bill due?", "What does Asmi have coming up at school?", "What's on tomorrow?"]));
  });

  it("follows the screen it was opened from, without saying a thing twice", () => {
    const { near, anytime } = startersFor({ screen: "bills", record: null, facts: EVERYTHING, today });
    expect(keys(near)).toEqual(["billWhen", "billsDue"]);
    expect(keys(anytime)).not.toContain("billWhen");
    expect(near.length + anytime.length).toBeLessThanOrEqual(6);
    // A screen with nothing on record offers nothing of its own.
    expect(startersFor({ screen: "bills", record: null, facts: NO_FACTS, today }).near).toEqual([]);
    expect(startersFor({ screen: "settings", record: null, facts: EVERYTHING, today }).near).toEqual([]);
  });

  it("asks about the record that was open, and offers a reminder only for a day still to come", () => {
    expect(forRecord({ kind: "bill", id: ID, label: "Electricity", date: "2026-12-28" }, today)[0]?.utterance).toBe("Remind me about this on 27 December 2026 at 9am.");
    expect(forRecord({ kind: "bill", id: ID, label: "Electricity", date: "2026-12-24" }, today)).toEqual([]);
    expect(forRecord({ kind: "bill", id: ID, label: "Electricity", date: null }, today)).toEqual([]);
    expect(keys(forRecord({ kind: "event", id: ID, label: "Sports Day", date: "2026-12-30" }, today))).toEqual(["remindBefore", "clash"]);
    expect(forRecord({ kind: "event", id: ID, label: "Sports Day", date: "2026-12-01" }, today)).toEqual([]);
    expect(keys(forRecord({ kind: "consumable", id: ID, label: "Milk", date: null }, today))).toEqual(["addThis", "lastBought"]);
  });

  it("knows the screen a path belongs to", () => {
    expect(screenOfPath(`/bills/${ID}`)).toBe("bills");
    expect(screenOfPath("/calendar/events/x")).toBe("calendar");
    expect(screenOfPath("/settings/profile")).toBe("profile");
    expect(screenOfPath("/settings/ai")).toBe("settings");
    expect(screenOfPath("/")).toBe("home");
    expect(screenOfPath("/billsomething")).toBeNull();
  });
});

describe("one tap after something was done", () => {
  it("offers Undo exactly where undo works", () => {
    expect(keys(nextStepsFor({ actionType: "add_to_list", status: "executed" }))).toEqual(["undo", "shopping"]);
    expect(keys(nextStepsFor({ actionType: "set_reminder", status: "executed" }))).toEqual(["undo"]);
    expect(keys(nextStepsFor({ actionType: "record_bill_payment", status: "executed" }))).toEqual(["billsDue"]);
  });

  it("offers nothing when nothing was done", () => {
    expect(nextStepsFor(null)).toEqual([]);
    expect(nextStepsFor({ actionType: "add_to_list", status: "proposed" })).toEqual([]);
    expect(nextStepsFor({ actionType: "add_to_list", status: "failed" })).toEqual([]);
    expect(nextStepsFor({ actionType: "add_to_list", status: "executed", unchanged: true })).toEqual([]);
  });
});

it("has words for every starter", () => {
  for (const key of STARTER_KEYS) expect(startersEn, key).toHaveProperty([`hometalk.starter.${key}`]);
});
