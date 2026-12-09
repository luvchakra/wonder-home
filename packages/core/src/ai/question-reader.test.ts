import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { QuestionModelReading, QuestionReaderInput } from "../homebrain/question-model";

/**
 * HomeBrain's question reader against each provider, with the provider's
 * client mocked (owner, 2026-12-09: "write test cases for home brain to test
 * the ai features"). The reader is the one model boundary #655 added: every
 * answer it hands HomeBrain has parsed against `QuestionReadingSchema`, and
 * every failure — a refusal, an outage, JSON that is not a reading — is null,
 * so the rules read the question instead. Nothing here reaches a network.
 */

const calls: { provider: string; request: unknown }[] = [];
const replies: { anthropic: () => unknown; google: () => unknown; openai: () => unknown } = {
  anthropic: () => null,
  google: () => null,
  openai: () => null,
};

vi.mock("./provider-clients", async (original) => ({
  ...(await original<typeof import("./provider-clients")>()),
  anthropicClient: () => ({
    messages: {
      parse: async (request: unknown) => {
        calls.push({ provider: "anthropic", request });
        return replies.anthropic();
      },
    },
  }),
  geminiClient: () => ({
    models: {
      generateContent: async (request: unknown) => {
        calls.push({ provider: "google", request });
        return replies.google();
      },
    },
  }),
  openaiClient: () => ({
    chat: {
      completions: {
        parse: async (request: unknown) => {
          calls.push({ provider: "openai", request });
          return replies.openai();
        },
      },
    },
  }),
}));

const { createQuestionReader } = await import("./model-client");
const { QuestionReadingSchema, QUESTION_READER_SYSTEM_PROMPT } = await import("../homebrain/question-model");

const INPUT: QuestionReaderInput = {
  question: "Does Child A have homework tomorrow?",
  history: [{ role: "member", text: "What's on today?" }],
  localNow: "Wed 23 Sep, 11:30am",
  today: "2026-09-23",
  viewer: "Adult",
  people: ["Adult A (adult)", "Child A (child)"],
};

const GOOD: QuestionModelReading = {
  domains: ["school"],
  focus: ["school"],
  people: ["Child A"],
  time: { label: "tomorrow", from: "2026-09-24", to: "2026-09-24" },
  goal: "check",
  followUp: false,
  wantsConflicts: false,
  needs: false,
  broad: false,
  aboutFamily: false,
};

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  calls.length = 0;
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => errors.mockRestore());

describe("the question reader, per provider", () => {
  it("Anthropic: returns the parsed reading, with the reader's prompt and the question last", async () => {
    replies.anthropic = () => ({ stop_reason: "end_turn", parsed_output: GOOD });
    expect(await createQuestionReader("anthropic", "k")(INPUT)).toEqual(GOOD);
    const request = calls[0]!.request as { system: { text: string }[]; messages: { content: string }[] };
    expect(request.system[0]!.text).toBe(QUESTION_READER_SYSTEM_PROMPT);
    expect(request.messages[0]!.content.endsWith("QUESTION: Does Child A have homework tomorrow?")).toBe(true);
  });

  it("Anthropic: a refusal, no parsed output or an outage is no reading", async () => {
    replies.anthropic = () => ({ stop_reason: "refusal", parsed_output: GOOD });
    expect(await createQuestionReader("anthropic", "k")(INPUT)).toBeNull();
    replies.anthropic = () => ({ stop_reason: "end_turn", parsed_output: null });
    expect(await createQuestionReader("anthropic", "k")(INPUT)).toBeNull();
    replies.anthropic = () => {
      throw Object.assign(new Error("overloaded"), { status: 529 });
    };
    expect(await createQuestionReader("anthropic", "k")(INPUT)).toBeNull();
    expect(errors).toHaveBeenCalled();
    // What is logged is a code, never the question.
    expect(JSON.stringify(errors.mock.calls)).not.toContain("homework");
  });

  it("Gemini: parses the JSON it returns against the schema", async () => {
    replies.google = () => ({ text: JSON.stringify(GOOD) });
    expect(await createQuestionReader("google", "k")(INPUT)).toEqual(GOOD);
  });

  it.each([
    ["no text", { text: undefined }],
    ["a domain off the list", { text: JSON.stringify({ ...GOOD, domains: ["finance"] }) }],
    ["a goal off the list", { text: JSON.stringify({ ...GOOD, goal: "pay" }) }],
    ["a missing field", { text: JSON.stringify({ ...GOOD, followUp: undefined }) }],
    ["too many people", { text: JSON.stringify({ ...GOOD, people: ["A", "B", "C", "D", "E", "F", "G"] }) }],
    ["an empty mention", { text: JSON.stringify({ ...GOOD, people: [" "] }) }],
    ["a day with no label", { text: JSON.stringify({ ...GOOD, time: { label: "", from: "2026-09-24", to: "2026-09-24" } }) }],
  ])("Gemini: %s is no reading", async (_, reply) => {
    replies.google = () => reply;
    expect(await createQuestionReader("google", "k")(INPUT)).toBeNull();
  });

  it("Gemini: text that is not JSON is no reading, and does not throw", async () => {
    replies.google = () => ({ text: "Sure! The question is about school." });
    await expect(createQuestionReader("google", "k")(INPUT)).resolves.toBeNull();
  });

  it("OpenAI: returns the parsed reading; none or an outage is no reading", async () => {
    replies.openai = () => ({ choices: [{ message: { parsed: GOOD } }] });
    expect(await createQuestionReader("openai", "k")(INPUT)).toEqual(GOOD);
    replies.openai = () => ({ choices: [] });
    expect(await createQuestionReader("openai", "k")(INPUT)).toBeNull();
    replies.openai = () => {
      throw new Error("timeout");
    };
    expect(await createQuestionReader("openai", "k")(INPUT)).toBeNull();
  });
});

describe("the reading's schema (closed lists)", () => {
  it("accepts a whole good reading and a reading with no time", () => {
    expect(QuestionReadingSchema.safeParse(GOOD).success).toBe(true);
    expect(QuestionReadingSchema.safeParse({ ...GOOD, time: null }).success).toBe(true);
  });

  it("trims a mention and refuses one too long to be a mention", () => {
    expect(QuestionReadingSchema.parse({ ...GOOD, people: ["  Child A  "] }).people).toEqual(["Child A"]);
    expect(QuestionReadingSchema.safeParse({ ...GOOD, people: ["x".repeat(61)] }).success).toBe(false);
  });

  it("never carries a field the schema does not name", () => {
    const parsed = QuestionReadingSchema.parse({ ...GOOD, memberId: "kunal", answer: "Yes" });
    expect(parsed).not.toHaveProperty("memberId");
    expect(parsed).not.toHaveProperty("answer");
  });
});
