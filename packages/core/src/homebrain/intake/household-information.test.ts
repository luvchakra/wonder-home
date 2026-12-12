import { describe, expect, it } from "vitest";

import { judgeFrom } from "../judge";
import { judgeHouseholdInformation, notHouseholdInformation } from "./household-information";

const answering = (pick: string, confidence = 0.95) => judgeFrom("anthropic", async () => ({ pick, confidence, reason: "test" }));
const PAGE = "Accept all cookies. Privacy policy. Shop now, 20% off. All rights reserved © 2026.";

describe("is it household information (S14)", () => {
  it("the rule alone: two web signs set it aside, a family's message stays", () => {
    expect(notHouseholdInformation(PAGE)).toBe(true);
    expect(notHouseholdInformation("Swim class moved to 5pm on Thursday")).toBe(false);
    expect(notHouseholdInformation("")).toBe(false);
  });

  it("the model's C2 sets it aside and C1 keeps it, whatever the rule would say", async () => {
    expect(await judgeHouseholdInformation("Swim class moved to 5pm", answering("C2"))).toBe(true);
    expect(await judgeHouseholdInformation(PAGE, answering("C1"))).toBe(false);
  });

  it("no model, empty text, an unsure answer or a failure leaves it to the rule", async () => {
    expect(await judgeHouseholdInformation(PAGE, null)).toBeNull();
    expect(await judgeHouseholdInformation("   ", answering("C2"))).toBeNull();
    expect(await judgeHouseholdInformation(PAGE, answering("C2", 0.5))).toBeNull();
    expect(await judgeHouseholdInformation(PAGE, judgeFrom("anthropic", async () => null))).toBeNull();
    expect(await judgeHouseholdInformation(PAGE, judgeFrom("anthropic", async () => { throw new Error("down"); }))).toBeNull();
  });

  it("a made-up label is rejected, never read as an answer", async () => {
    expect(await judgeHouseholdInformation(PAGE, answering("C7"))).toBeNull();
  });

  it("the text reaches the model fenced, cut to 4,000 characters", async () => {
    const prompts: string[] = [];
    await judgeHouseholdInformation("x".repeat(9_000), judgeFrom("anthropic", async (prompt) => { prompts.push(prompt); return null; }));
    expect(prompts).toHaveLength(1);
    expect(prompts[0]!.includes("x".repeat(4_001))).toBe(false);
  });
});
