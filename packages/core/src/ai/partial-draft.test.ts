import { describe, expect, it } from "vitest";

import { partialDraft } from "./partial-draft";

const WHOLE = JSON.stringify({ usedFacts: ["F2", "[f5]"], mode: "answer", answer: 'It\'s "Dal" 🍛 tonight.\n\n- **Rice** — ₹20 \\ day', grounded: true });

describe("Reading an answer while it is being written", () => {
  it("is nothing until the facts and the mode are known", () => {
    for (const written of ["", "{", '{"usedFacts":["F2"', '{"usedFacts":["F2"],"mode":"ans', '{"usedFacts":["F2"],"mode":"answer","answer":']) expect(partialDraft(written)).toBeNull();
  });

  it("only ever grows, cut anywhere, into the whole answer", () => {
    let last = "";
    for (let end = 0; end <= WHOLE.length; end += 1) {
      const draft = partialDraft(WHOLE.slice(0, end));
      if (!draft) continue;
      expect(draft).toMatchObject({ mode: "answer", usedFacts: ["F2", "F5"] });
      if (!/[\uD800-\uDBFF]$/.test(draft.text)) expect(draft.text.startsWith(last)).toBe(true);
      last = /[\uD800-\uDBFF]$/.test(draft.text) ? last : draft.text;
    }
    expect(last).toBe('It\'s "Dal" 🍛 tonight.\n- **Rice** — ₹20 \\ day');
  });

  it("holds an escaped character until all of it is here", () => {
    expect(partialDraft('{"usedFacts":[],"mode":"answer","answer":"a\\')?.text).toBe("a");
    expect(partialDraft('{"usedFacts":[],"mode":"answer","answer":"a\\ud83c')?.text).toBe("a");
    expect(partialDraft('{"usedFacts":[],"mode":"answer","answer":"a\\ud83c\\udf5b')?.text).toBe("a🍛");
  });

  it("refuses fields in another order: words before their facts can't be checked", () => {
    expect(partialDraft('{"answer":"Paid.","usedFacts":["F1"],"mode":"answer"}')).toBeNull();
    expect(partialDraft('{"usedFacts":[1],"mode":"answer","answer":"x')).toBeNull();
  });
});
