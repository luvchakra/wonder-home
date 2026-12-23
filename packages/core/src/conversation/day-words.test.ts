import { describe, expect, it } from "vitest";

import { dayWordInEnglish } from "./day-words";

describe("a day said in another language (2026-12-23)", () => {
  it.each([
    ["कल", "tomorrow"],
    ["Mañana", "tomorrow"],
    ["后天", "day after tomorrow"],
    ["aujourd’hui", "today"],
    ["غدًا", "tomorrow"],
  ])("%s is %s", (said, english) => {
    expect(dayWordInEnglish(said)).toBe(english);
  });

  it("leaves English, and anything longer, to the date reader", () => {
    for (const said of ["tomorrow", "por la mañana", "morgen früh", "कल सुबह"]) expect(dayWordInEnglish(said)).toBeNull();
  });
});
