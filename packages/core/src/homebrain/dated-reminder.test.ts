import { describe, expect, it } from "vitest";
import { datedThingInReminder, datedThingSentence, titleOf } from "./dated-reminder";

const NAMES = ["Avni Sengupta", "Mihir", "Rajat Sengupta"];
const read = (what: string, when: string | null, utterance = `remind me about ${what}`) => datedThingInReminder({ what, when, utterance }, NAMES);

describe("a reminder that names a dated thing (the owner, 2026-11-22)", () => {
  it("reads the exam in \"add a reminder for avnis music exam on 24th\"", () => {
    expect(read("avnis music exam", "24th", "add a reminder for avnis music exam on 24th")).toEqual({ title: "Avni's music exam" });
  });

  it("reads a PTM, a match, a recital and a Hinglish exam", () => {
    expect(read("Avni's PTM", "tomorrow")?.title).toBe("Avni's PTM");
    expect(read("Mihir's football match", "saturday")?.title).toBe("Mihir's football match");
    expect(read("avni ka music exam", "kal", "reminder kal Avni ka music exam")?.title).toBe("Avni's music exam");
    expect(read("the dance recital on 2 Oct", "2 Oct")?.title).toBe("Dance recital");
  });

  it("leaves a reminder to do something as a reminder", () => {
    expect(read("call mum", "today", "remind me to call mum at 6")).toBeNull();
    expect(read("pack Avni's bag for the exam", "tomorrow")).toBeNull();
    expect(read("book the PTM slot", "tomorrow")).toBeNull();
  });

  it("never reads health or money here (Health and Bills keep their own rules)", () => {
    expect(read("Avni's dentist appointment", "tomorrow")).toBeNull();
    expect(read("electricity bill payment", "25th")).toBeNull();
    expect(read("school fees", "friday")).toBeNull();
  });

  it("needs a day", () => {
    expect(read("Avni's music exam", null)).toBeNull();
  });

  it("says it the way the household tells HomeTalk about a dated thing", () => {
    expect(datedThingSentence({ title: "Avni's music exam" }, "Tuesday 24 November 2026", null)).toBe("Avni's music exam is on Tuesday 24 November 2026");
    expect(datedThingSentence({ title: "Avni's PTM" }, "Monday 23 November 2026", "11am")).toBe("Avni's PTM is on Monday 23 November 2026 at 11am");
  });

  it("keeps the thing's own words", () => {
    expect(titleOf("my annual day practice for the play", NAMES)).toBe("Annual day practice for the play");
    expect(titleOf("mihir's swimming class at 5pm on friday", NAMES)).toBe("Mihir's swimming class");
  });
});
