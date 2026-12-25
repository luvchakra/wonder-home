import { describe, expect, it } from "vitest";

import { namesGrade } from "./memory-resolve";

describe("a notice that names a child's class (resolvePerson, 2026-11-21)", () => {
  it("matches roman and arabic numerals either way, with or without a section", () => {
    expect(namesGrade("Std. III students will visit the museum", "3")).toBe(true);
    expect(namesGrade("Class 4-B parents meeting", "IV-B")).toBe(true);
    expect(namesGrade("Grade 5B sports day", "5")).toBe(true);
    expect(namesGrade("class V picnic", "Grade 5")).toBe(true);
  });
  it("never matches another class, another section, or a word that only starts like a numeral", () => {
    expect(namesGrade("Class 4-A parents meeting", "4B")).toBe(false);
    expect(namesGrade("Std. III students", "4")).toBe(false);
    expect(namesGrade("class visit on Friday", "6")).toBe(false);
    expect(namesGrade("Class 12 boards", "1")).toBe(false);
  });
});

describe("a class named without the word class, or in Hindi (paid run, 2026-12-25, HS-06 and HS-11)", () => {
  it("reads it", () => {
    expect(namesGrade("Dear parents of 2A, quick reminders", "2")).toBe(true);
    expect(namesGrade("कक्षा 2A के बच्चों का टीकाकरण शिविर", "2")).toBe(true);
    expect(namesGrade("इयत्ता २ ची सहल", "2")).toBe(true);
    expect(namesGrade("2A parents please note", "2")).toBe(true);
  });
  it("never reads a number that is not a class", () => {
    expect(namesGrade("Two parents of 2 children", "2")).toBe(false);
    expect(namesGrade("कक्षा 2A के बच्चे", "8")).toBe(false);
    expect(namesGrade("bring 2 apples", "2")).toBe(false);
  });
});
