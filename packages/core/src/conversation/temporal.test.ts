import { describe, expect, it } from "vitest";

import { resolveCalendarSpan, resolveDay, resolveTemporal, tomorrowIn } from "./temporal";

// Wednesday 23 September 2026, 10:00 in Kolkata.
const WED = { timezone: "Asia/Kolkata", now: new Date("2026-09-23T04:30:00Z") };
const at = (phrase: string, options = WED) => resolveTemporal(phrase, options);

describe("temporal grounding (Wave 4 §7) — the phrase is the model's, the date is ours", () => {
  it("resolves the everyday words to the household's own local day", () => {
    expect(at("today")?.date).toBe("2026-09-23");
    expect(at("tomorrow")?.date).toBe("2026-09-24");
    expect(at("tomorrow")?.label).toBe("tomorrow (Thu 24 Sep)");
    expect(at("day after tomorrow")?.date).toBe("2026-09-25");
    expect(at("yesterday")?.date).toBe("2026-09-22");
  });

  it("reads a Hinglish part of the day as a real model passes it on (live run, 2026-12-12, HU-007)", () => {
    expect(at("kal subah")).toMatchObject({ date: "2026-09-24", precision: "part_of_day", window: { from: "06:00", to: "12:00" } });
    expect(at("aaj shaam")).toMatchObject({ date: "2026-09-23", precision: "part_of_day" });
    expect(at("parso raat")?.date).toBe("2026-09-25");
  });

  it("reads the day in the household's zone, not the server's — late evening in UTC is already tomorrow in Kolkata", () => {
    const lateUtc = new Date("2026-09-22T20:00:00Z"); // 01:30 on the 23rd in Kolkata
    expect(at("today", { timezone: "Asia/Kolkata", now: lateUtc })?.date).toBe("2026-09-23");
    expect(at("today", { timezone: "UTC", now: lateUtc })?.date).toBe("2026-09-22");
  });

  it("tonight is today's evening window, not a guessed time", () => {
    expect(at("tonight")).toMatchObject({ date: "2026-09-23", precision: "part_of_day", window: { from: "18:00", to: "23:00" } });
  });

  it("this Friday and next Friday are different days", () => {
    expect(at("friday")?.date).toBe("2026-09-25");
    expect(at("this friday")?.date).toBe("2026-09-25");
    expect(at("on fri")?.date).toBe("2026-09-25");
    expect(at("next friday")?.date).toBe("2026-10-02");
    expect(at("next monday")?.date).toBe("2026-09-28");
  });

  it("a weekday that is today means today; next week's is a week on", () => {
    expect(at("wednesday")?.date).toBe("2026-09-23");
    expect(at("next wednesday")?.date).toBe("2026-09-30");
    expect(at("tuesday")?.date).toBe("2026-09-29");
  });

  it("this weekend, next week and this week are ranges", () => {
    expect(at("this weekend")).toMatchObject({ precision: "range", date: "2026-09-26", endDate: "2026-09-27" });
    expect(at("next weekend")).toMatchObject({ date: "2026-10-03", endDate: "2026-10-04" });
    expect(at("next week")).toMatchObject({ precision: "range", date: "2026-09-28", endDate: "2026-10-04" });
    expect(at("this week")).toMatchObject({ date: "2026-09-23", endDate: "2026-09-27" });
  });

  it("two days said with \"to\" are every day between them, never a guess past a month", () => {
    expect(at("friday to sunday")).toMatchObject({ precision: "range", date: "2026-09-25", endDate: "2026-09-27", label: "Fri 25 Sep to Sun 27 Sep" });
    expect(at("from 2 oct till 5 oct")).toMatchObject({ date: "2026-10-02", endDate: "2026-10-05" });
    expect(at("sunday to tuesday")).toMatchObject({ date: "2026-09-27", endDate: "2026-09-29" });
    // Said on a Wednesday: from Monday to this coming Friday can only end the Friday after.
    expect(at("monday to friday")).toMatchObject({ date: "2026-09-28", endDate: "2026-10-02" });
    expect(at("5 oct to 2 oct")).toBeNull();
    expect(at("friday to nowhere")).toBeNull();
  });

  it("this weekend, said on a Sunday, is today", () => {
    const sunday = { timezone: "Asia/Kolkata", now: new Date("2026-09-27T05:00:00Z") };
    expect(at("this weekend", sunday)).toMatchObject({ date: "2026-09-27", endDate: "2026-09-27" });
  });

  it("this week, said on a Sunday, is the week ahead, not the one day left (2026-11-22)", () => {
    const sunday = { timezone: "Asia/Kolkata", now: new Date("2026-11-22T17:14:00Z") };
    expect(at("this week", sunday)).toMatchObject({ date: "2026-11-22", endDate: "2026-11-29" });
  });

  it("after school and before dinner are windows, on today or on the day named", () => {
    expect(at("after school")).toMatchObject({ date: "2026-09-23", precision: "part_of_day", window: { from: "15:30", to: "18:00" } });
    expect(at("tomorrow after school")).toMatchObject({ date: "2026-09-24", window: { from: "15:30", to: "18:00" } });
    expect(at("before dinner")).toMatchObject({ window: { from: "17:00", to: "19:00" } });
    expect(at("friday evening")).toMatchObject({ date: "2026-09-25", window: { from: "17:00", to: "21:00" } });
    expect(at("this morning")).toMatchObject({ date: "2026-09-23", window: { from: "06:00", to: "12:00" } });
  });

  it("an explicit date is taken as said; without a year, a passed date means next year's", () => {
    expect(at("2026-10-02")?.date).toBe("2026-10-02");
    expect(at("2 oct")?.date).toBe("2026-10-02");
    expect(at("october 2nd")?.date).toBe("2026-10-02");
    expect(at("5 january")?.date).toBe("2027-01-05");
    expect(at("31 feb")).toBeNull();
  });

  it("anything it cannot pin down is null, so the caller asks rather than guesses", () => {
    expect(at("sometime soon")).toBeNull();
    expect(at("whenever")).toBeNull();
    expect(at("next week after school")).toBeNull();
  });

  it("resolveDay refuses a range: an absence or appointment needs one day", () => {
    expect(resolveDay("next week", WED)).toBeNull();
    expect(resolveDay("tomorrow after school", WED)).toBe("2026-09-24");
    expect(resolveDay("next friday", WED)).toBe("2026-10-02");
  });
});

describe("calendar spans — month-sized questions", () => {
  const span = (phrase: string, options = WED) => resolveCalendarSpan(phrase, options);

  it("reads a month by name as this year's, or next year's once it has passed", () => {
    expect(span("December")).toEqual({ from: "2026-12-01", to: "2026-12-31", label: "December 2026" });
    expect(span("in december")).toMatchObject({ from: "2026-12-01" });
    expect(span("march")).toMatchObject({ from: "2027-03-01", to: "2027-03-31", label: "March 2027" });
    expect(span("September")).toMatchObject({ from: "2026-09-01", to: "2026-09-30" });
    expect(span("february 2028")).toMatchObject({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("reads this month, next month, and the months ahead", () => {
    expect(span("this month")).toEqual({ from: "2026-09-23", to: "2026-09-30", label: "the rest of September 2026" });
    expect(span("next month")).toEqual({ from: "2026-10-01", to: "2026-10-31", label: "October 2026" });
    expect(span("the next few months")).toMatchObject({ from: "2026-09-23", to: "2026-12-23" });
    expect(span("next 2 months")).toMatchObject({ to: "2026-11-23" });
    expect(span("the months ahead")).toMatchObject({ to: "2026-12-23" });
    expect(span("rest of the year")).toMatchObject({ from: "2026-09-23", to: "2026-12-31" });
    // December's next month is January of the next year.
    expect(span("next month", { timezone: "Asia/Kolkata", now: new Date("2026-12-10T04:30:00Z") })).toMatchObject({ from: "2027-01-01", to: "2027-01-31" });
  });

  it("leaves day- and week-sized phrases to resolveTemporal", () => {
    for (const phrase of ["today", "next week", "friday", "this weekend", "nonsense"]) expect(span(phrase), phrase).toBeNull();
  });
});

describe("tomorrow in the small hours", () => {
  // 12:02 am on Wed 21 Oct in Kolkata is 18:32 UTC on the 20th.
  const justAfterMidnight = new Date("2026-10-20T18:32:00Z");
  const evening = new Date("2026-10-20T16:30:00Z"); // 10 pm on Tue 20 Oct
  it("is the day just begun before 4 am, the next day after", () => {
    expect(tomorrowIn(justAfterMidnight, "Asia/Kolkata")).toEqual({ date: "2026-10-21", smallHours: true });
    expect(tomorrowIn(evening, "Asia/Kolkata")).toEqual({ date: "2026-10-21", smallHours: false });
    expect(tomorrowIn(new Date("2026-10-20T23:00:00Z"), "Asia/Kolkata")).toEqual({ date: "2026-10-22", smallHours: false }); // 4:30 am
  });
  it("resolves \"tomorrow\" and \"day after tomorrow\" from it", () => {
    expect(resolveTemporal("tomorrow", { timezone: "Asia/Kolkata", now: justAfterMidnight })?.date).toBe("2026-10-21");
    expect(resolveTemporal("tomorrow evening", { timezone: "Asia/Kolkata", now: justAfterMidnight })?.date).toBe("2026-10-21");
    expect(resolveTemporal("day after tomorrow", { timezone: "Asia/Kolkata", now: justAfterMidnight })?.date).toBe("2026-10-22");
    expect(resolveTemporal("today", { timezone: "Asia/Kolkata", now: justAfterMidnight })?.date).toBe("2026-10-21");
  });
});

describe("a weekday and a date said together (paid run, 2026-12-25, HT-15 and HT-19)", () => {
  const XMAS = { timezone: "Asia/Kolkata", now: new Date("2026-12-25T06:00:00Z") };
  it.each([
    ["Saturday the 2 January", "2027-01-02"],
    ["sunday the 3 january", "2027-01-03"],
    ["Sunday the 3rd", "2027-01-03"],
    ["Saturday, 2nd of January", "2027-01-02"],
    ["on sunday 3 jan", "2027-01-03"],
  ])("%s", (phrase, date) => expect(resolveDay(phrase, XMAS)).toBe(date));

  it("asks when the date is not that weekday, rather than choosing one", () => {
    expect(resolveDay("Wednesday 5 January", XMAS)).toBeNull();
    expect(resolveDay("Monday the 3rd", XMAS)).toBeNull();
  });
});
