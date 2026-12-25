import { describe, expect, it } from "vitest";

import { nextRepeat, planRepeat, readRepeat } from "./repeat-phrase";
import { resolveRuleIntent } from "./rules";

/** HOME-19: "take pills every day" is read as coming back, from the words alone. */

const TZ = "Asia/Kolkata";
// Thursday 24 December 2026, 11 pm in Kolkata.
const NOW = new Date("2026-12-24T17:30:00Z");
const read = (utterance: string) => resolveRuleIntent(utterance, { actorMemberId: "m", channel: "text" });
const planned = (utterance: string) => {
  const { what, time, repeat } = read(utterance).parameters as Record<string, string | undefined>;
  const plan = repeat ? planRepeat(repeat, time ?? null, { timezone: TZ, now: NOW, context: what }) : null;
  return plan?.ok ? { what, words: plan.words, time: plan.time, first: plan.date } : plan && { what, asks: plan.slot };
};

describe("how often, read from the sentence", () => {
  it.each([
    ["remind me to take pills every day at 9am", { what: "take pills", words: "every day", time: "9am", first: "2026-12-25" }],
    ["take pills every day at 9am", { what: "take pills", words: "every day", time: "9am", first: "2026-12-25" }],
    ["remind me every day at 9am to take pills", { what: "take pills", words: "every day", time: "9am", first: "2026-12-25" }],
    ["set a daily reminder to take pills at 8pm", { what: "take pills", words: "every day", time: "8pm", first: "2026-12-25" }],
    ["remind me every morning to take vitamins", { what: "take vitamins", words: "every day", time: "8am", first: "2026-12-25" }],
    ["remind me at 9 every night to lock the door", { what: "lock the door", words: "every day", time: "9pm", first: "2026-12-25" }],
    ["remind me every other day at 6pm to call mum", { what: "call mum", words: "every other day", time: "6pm", first: "2026-12-25" }],
    ["remind me to water the plants every Sunday at 8am", { what: "water the plants", words: "every Sunday", time: "8am", first: "2026-12-27" }],
    ["every alternate Sunday remind me to water the terrace plants at 8am", { what: "water the terrace plants", words: "every 2 weeks on Sunday", time: "8am", first: "2026-12-27" }],
    ["remind me every monday and thursday at 7pm to put the bins out", { what: "put the bins out", words: "every Monday and Thursday", time: "7pm", first: "2026-12-28" }],
    ["remind me on weekdays at 7am to pack lunch", { what: "pack lunch", words: "every weekday", time: "7am", first: "2026-12-25" }],
    ["remind me to pay the maid on the 1st of every month at 10am", { what: "pay the maid", words: "every month on the 1st", time: "10am", first: "2027-01-01" }],
    ["remind me to take antibiotics every day at 9pm for 5 days", { what: "take antibiotics", words: "every day until Tue 29 Dec", time: "9pm", first: "2026-12-25" }],
    ["remind me to take pills every day from tomorrow until 31 dec at 8am", { what: "take pills", words: "every day until Thu 31 Dec", time: "8am", first: "2026-12-25" }],
  ])("%s", (utterance, expected) => expect(planned(utterance)).toEqual(expected));

  it("asks for the time rather than choosing one", () => {
    expect(planned("remind me to take pills every day")).toEqual({ what: "take pills", asks: "time" });
    expect(planned("remind me every 4 hours to take medicine")).toEqual({ what: "take medicine", asks: "time" });
  });

  it("says one time a day is kept when more were asked for", () => {
    const { repeat, time } = read("remind me to take pills every day at 9am and 9pm").parameters as Record<string, string>;
    expect(planRepeat(repeat!, time!, { timezone: TZ, now: NOW })).toMatchObject({ ok: true, time: "9am", several: true });
  });

  it.each(["remind me to buy daily bread tomorrow at 9", "remind me to pay the monthly bill tomorrow", "remind me tomorrow at 9 to call every plumber", "remind me on friday to call mum"])("%s: once", (utterance) => {
    expect(read(utterance).action).toBe("set_reminder");
    expect(read(utterance).parameters.repeat).toBeUndefined();
  });

  it("reads its own phrase back the same", () => {
    const first = readRepeat("take pills every day at 9am and 9pm from tomorrow for 2 weeks")!;
    expect(readRepeat(first.phrase)).toMatchObject({ freq: "daily", start: "tomorrow", days: 14, several: true });
  });
});

describe("the next time", () => {
  it("is always ahead of now: days missed are skipped, and an ended one has none", () => {
    expect(nextRepeat({ freq: "daily" }, "2026-12-25", 540, TZ, new Date("2026-12-29T10:00:00Z"))?.toISOString()).toBe("2026-12-30T03:30:00.000Z");
    expect(nextRepeat({ freq: "daily", until: "2026-12-29" }, "2026-12-25", 540, TZ, new Date("2026-12-29T10:00:00Z"))).toBeNull();
    expect(nextRepeat({ freq: "monthly" }, "2027-01-31", 0, TZ, new Date("2027-02-01T00:00:00Z"))?.toISOString()).toBe("2027-03-30T18:30:00.000Z");
  });

  it("keeps its hour on the clock when the clocks change", () => {
    // New York goes back an hour on 1 November 2026: 9am is 13:00 UTC before and 14:00 UTC after.
    expect(nextRepeat({ freq: "daily" }, "2026-10-30", 540, "America/New_York", new Date("2026-10-31T13:00:00Z"))?.toISOString()).toBe("2026-11-01T14:00:00.000Z");
  });
});
