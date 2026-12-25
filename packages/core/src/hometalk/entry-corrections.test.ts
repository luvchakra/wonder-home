import { describe, expect, it } from "vitest";

import { judgeFrom } from "../homebrain/judge";
import { patchFor, whichEntry } from "./entry-corrections";

const people = [
  { id: "kabir", displayName: "Kabir", memberType: "child" as const },
  { id: "meera", displayName: "Meera", memberType: "child" as const },
  { id: "asha", displayName: "Asha", memberType: "adult" as const, nickname: "Mum" },
];
const context = { timezone: "Asia/Kolkata", now: new Date("2026-11-14T06:30:00Z") };

describe("plain corrections of a recent HomeSend entry (the owner, 2026-11-14)", () => {
  it("a new day for a bill, a school notice or a health document", () => {
    expect(patchFor({ field: "date", text: "12 Dec" }, "bill", people, context)).toEqual({ dueDate: "2026-12-12" });
    expect(patchFor({ field: "date", text: "12 Dec" }, "school_item", people, context)).toEqual({ dueDate: "2026-12-12" });
    expect(patchFor({ field: "date", text: "12 Dec" }, "health_document", people, context)).toEqual({ documentDate: "2026-12-12" });
  });

  it("who a school notice is for, only when exactly one person has that name", () => {
    expect(patchFor({ field: "person", to: "Kabir", from: "Meera" }, "school_item", people, context)).toEqual({ subjectMemberId: "kabir", subjectMemberName: "Kabir" });
    expect(patchFor({ field: "person", to: "Rohan", from: null }, "school_item", people, context)).toBeNull();
    // A bill isn't filed under a child.
    expect(patchFor({ field: "person", to: "Kabir", from: null }, "bill", people, context)).toBeNull();
  });

  it("an amount only for a bill", () => {
    expect(patchFor({ field: "amount", text: "1,240" }, "bill", people, context)).toEqual({ amount: 1240 });
    expect(patchFor({ field: "amount", text: "1,240" }, "school_item", people, context)).toBeNull();
  });
});

describe("which recent entry a correction is about, by the household's model (plan \"AI for every decision\", T5)", () => {
  const entries = [
    { kind: "bill" as const, extracted: { title: "Water bill" }, before: { dueDate: "2026-11-10" } },
    { kind: "school_item" as const, extracted: { title: "Kabir's science fair" }, before: { dueDate: "2026-11-11" } },
  ];
  const people = [{ id: "m-kabir", displayName: "Kabir", memberType: "child" as const }];

  it("takes the entry the model picks, and shows it names as roles", async () => {
    let prompt = "";
    const judge = judgeFrom("anthropic", async (text) => {
      prompt = text;
      return { pick: "C2", confidence: 0.92, reason: "" };
    });
    expect(await whichEntry({ utterance: "No, Kabir's fair is on the 12th", people }, entries, judge)).toBe(entries[1]);
    expect(prompt).not.toContain("Kabir");
    expect(prompt).toContain("Child A");
  });

  it("is null (the newest, as before) with one entry, no model, none or an unsure pick", async () => {
    const answering = (pick: string, confidence = 0.95) => judgeFrom("anthropic", async () => ({ pick, confidence, reason: "" }));
    expect(await whichEntry({ utterance: "it's on the 12th", people }, entries.slice(0, 1), answering("C1"))).toBeNull();
    expect(await whichEntry({ utterance: "it's on the 12th", people }, entries, null)).toBeNull();
    expect(await whichEntry({ utterance: "it's on the 12th", people }, entries, answering("none"))).toBeNull();
    expect(await whichEntry({ utterance: "it's on the 12th", people }, entries, answering("C2", 0.6))).toBeNull();
  });
});
