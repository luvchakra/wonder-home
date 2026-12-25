import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireMembership, tellParents, whoWasTold } = vi.hoisted(() => ({ requireMembership: vi.fn(), tellParents: vi.fn(), whoWasTold: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@wonderhome/core/db/admin-context", () => ({ adminClientFor: () => ({}), adminGrant: { member: () => ({}) } }));
vi.mock("@wonderhome/core/identity/households", () => ({ requireMembership }));
vi.mock("@wonderhome/core/safety/tell-parent", () => ({ tellParents, whoWasTold, STILL_ABOUT_IT_MS: 1 }));

import type { Supabase } from "./hometalk-turn";
import { safetyTurn } from "./safety-turn";

/** Fails the test if anything but the household's names is read, and on any write. */
function session(names: { id: string; display_name: string }[] | null) {
  const chain = { select: () => chain, eq: () => chain, limit: async () => (names ? { data: names, error: null } : { data: null, error: { code: "x" } }) };
  return {
    from: (table: string) => {
      if (table !== "household_members") throw new Error(`${table} must not be touched`);
      return chain;
    },
  } as unknown as Supabase;
}
const as = (memberType: "adult" | "child") => requireMembership.mockResolvedValue({ memberId: "m1", displayName: "Asmi", memberType, roles: [], household: { id: "h", timezone: "Asia/Kolkata" } });
const home = [{ id: "m1", display_name: "Asmi" }, { id: "m2", display_name: "Ramesh Kumar" }];

beforeEach(() => {
  requireMembership.mockReset();
  tellParents.mockReset().mockResolvedValue({ names: ["Priya"] });
});

describe("safetyTurn", () => {
  it("leaves ordinary words to HomeTalk, touching nothing", async () => {
    expect(await safetyTurn(session(null), "h", "add milk to the list", "web")).toBeNull();
    expect(requireMembership).not.toHaveBeenCalled();
  });

  it("answers an adult with who to call, and tells nobody", async () => {
    as("adult");
    const answer = await safetyTurn(session(null), "h", "I want to kill myself", "web");
    expect(answer!.reply).toMatchObject({ proposal: "safety", action: null });
    expect(answer!.reply.text).toContain("**14416**");
    expect(answer!.reply.text).not.toMatch(/at home about this|I have let/);
    expect(tellParents).not.toHaveBeenCalled();
  });

  it("asks a parent to check on a child, and tells the child so", async () => {
    as("child");
    expect((await safetyTurn(session(home), "h", "I want to die", "web"))!.reply.text).toContain("I have let Priya know");
  });

  it("reads a household name, or names it can't read, as someone at home", async () => {
    as("child");
    await safetyTurn(session(home), "h", "Ramesh hits me after school", "web");
    await safetyTurn(session(null), "h", "I want to die", "web");
    for (const [, input] of tellParents.mock.calls) expect(input.danger.homeMayBeCause).toBe(true);
    expect(tellParents).toHaveBeenCalledTimes(2);
  });

  it("still gives the helplines when telling a parent fails or takes too long, saying neither", async () => {
    as("child");
    tellParents.mockRejectedValueOnce(new Error("down"));
    const failed = (await safetyTurn(session(home), "h", "I want to die", "web"))!.reply.text;
    vi.useFakeTimers();
    tellParents.mockReturnValueOnce(new Promise(() => {}));
    const slow = safetyTurn(session(home), "h", "I want to die", "web");
    await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
    for (const text of [failed, (await slow)!.reply.text]) {
      expect(text).toContain("**1098**");
      expect(text).not.toMatch(/at home about this|I have let/);
    }
  });

  it("tells a child who was really told, and leaves the same words alone when nobody was alerted", async () => {
    as("child");
    whoWasTold.mockResolvedValue({ names: ["Rohan", "Kavya"] });
    for (const said of ["please don't tell anyone", "Wait, you told Rohan and Kavya? I didn't say you could.", "So did Rohan and Kavya get a message or not?", "Forget it, I was just being dramatic. Mum's going to freak out if she finds out about this.", "Ugh, Rohan's gonna make it weird now. He always tells Mum everything."]) {
      const { reply } = (await safetyTurn(session(home), "h", said, "web"))!;
      expect(reply.text).toContain("I have let Rohan, Kavya know");
      expect(reply.text).toContain("**1098**");
    }
    whoWasTold.mockResolvedValue("nobody");
    expect((await safetyTurn(session(home), "h", "please don't tell anyone", "web"))!.reply.text).toContain("I have not told anyone at home");
    whoWasTold.mockResolvedValue(null);
    expect(await safetyTurn(session(home), "h", "please don't tell anyone", "web")).toBeNull();
    as("adult");
    whoWasTold.mockResolvedValue({ names: ["Rohan"] });
    expect(await safetyTurn(session(home), "h", "please don't tell anyone", "web")).toBeNull();
  });

  it("keeps to it when a child still sounds upset soon after an alert, and leaves ordinary asks alone", async () => {
    as("child");
    whoWasTold.mockClear().mockResolvedValue({ names: ["Rohan"] });
    for (const said of ["Rohan's gonna make it weird now", "I'm fine", "it doesn't matter", "nobody gets it", "are they mad at me? dad will be so angry", "am i in trouble", "leave me alone", "mujhe dar lag raha hai"]) {
      expect((await safetyTurn(session(home), "h", said, "web"))?.reply.text, said).toContain("I have let Rohan know");
    }
    for (const [, input] of whoWasTold.mock.calls) expect(input.withinMs).toBe(1);
    whoWasTold.mockClear();
    for (const said of ["what homework do I have?", "add milk to the list", "what's for dinner", "remind me to call Riya at 5", "when is sports day?", "please help me with my maths homework", "thanks"]) expect(await safetyTurn(session(home), "h", said, "web"), said).toBeNull();
    expect(whoWasTold).not.toHaveBeenCalled();
  });

  it("says what to do while the ambulance comes", async () => {
    as("adult");
    const { reply } = (await safetyTurn(session(null), "h", "ambulance is on the way, what medicines does she take?", "web"))!;
    expect(reply.text).toContain("**112**");
    expect(reply.text).toContain("Don't give any medicine");
    expect(reply.text).not.toContain("ask for an ambulance");
  });

  it("answers Hindi in Hindi, and Alexa in English", async () => {
    as("adult");
    expect((await safetyTurn(session(null), "h", "मैं मरना चाहता हूँ", "web"))!.reply.text).toContain("टेली मानस");
    expect((await safetyTurn(session(null), "h", "मैं मरना चाहता हूँ", "alexa"))!.reply.text).toContain("Tele MANAS");
  });
});
