import { describe, expect, it } from "vitest";

import { finishedPart, heldWords } from "./reply-stream";

describe("The finished part of an answer", () => {
  it.each([
    ["Dinner is dal", ""],
    ["Dinner is dal.", ""],
    ["Dinner is dal. Then ri", "Dinner is dal."],
    ["Two things:\n- **Dal", "Two things:"],
    ["Two things:\n- **Dal** at 8pm\n- ", "Two things:\n- **Dal** at 8pm"],
    ["See **Dr. Rao", ""],
    ["Due Friday → [Bills. All](/bi", ""],
    ["It costs ₹3.5 now", ""],
  ])("%j is %j", (text, finished) => expect(finishedPart(text)).toBe(finished));
});

describe("Words held until the turn is a question", () => {
  it("shows the latest once opened, then each as it comes, and none after closing", () => {
    const shown: string[] = [];
    const words = heldWords((text) => shown.push(text));
    words.say("One.");
    words.say("One. Two.");
    expect(shown).toEqual([]);
    expect(words.firstShownAt()).toBeNull();
    words.open();
    words.say("One. Two. Three.");
    words.close();
    words.open();
    words.say("Four.");
    expect(shown).toEqual(["One. Two.", "One. Two. Three."]);
    expect(words.firstShownAt()).not.toBeNull();
  });

  it("never shows a turn that is never opened, and is silent with nobody watching", () => {
    const shown: string[] = [];
    heldWords((text) => shown.push(text)).say("Paid.");
    expect(shown).toEqual([]);
    const nobody = heldWords(null);
    nobody.open();
    nobody.say("One.");
    expect(nobody.firstShownAt()).toBeNull();
  });
});
