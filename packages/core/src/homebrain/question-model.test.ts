import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { zodResponseFormat } from "openai/helpers/zod";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createQuestionReader } from "../ai/model-client";
import { QuestionReadingSchema, questionReaderMessage, saysNothing } from "./question-model";

describe("the question reader's contract", () => {
  it("converts to every provider's structured output", () => {
    expect(() => zodOutputFormat(QuestionReadingSchema)).not.toThrow();
    expect(() => zodResponseFormat(QuestionReadingSchema, "question_reading")).not.toThrow();
    expect(z.toJSONSchema(QuestionReadingSchema)).toHaveProperty("properties.domains");
    for (const provider of ["anthropic", "google", "openai"] as const) expect(typeof createQuestionReader(provider, "test-key")).toBe("function");
  });

  it("puts the question last, one line, after the moment and the people", () => {
    const message = questionReaderMessage({ question: "Is Child A\nfree?", history: [], localNow: "Wed 23 Sep, 11:30 am", today: "2026-09-23", viewer: "Adult", people: ["Child A (child)"] });
    expect(message.endsWith("QUESTION: Is Child A free?")).toBe(true);
    expect(message).toContain("Today: 2026-09-23");
    expect(message).toContain("Child A (child)");
  });

  it("treats a reading that names nothing as no reading", () => {
    const empty = { domains: [], focus: [], people: [], time: null, goal: "find_out", followUp: false, wantsConflicts: false, needs: false, broad: false, aboutFamily: false } as const;
    expect(saysNothing({ ...empty, domains: [], focus: [], people: [] })).toBe(true);
    expect(saysNothing({ ...empty, broad: true, domains: [], focus: [], people: [] })).toBe(false);
  });
});
