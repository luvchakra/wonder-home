import { describe, expect, it } from "vitest";

import { CONFIRM_TRANSCRIPT_BELOW, converse, pendingFrom, replyFor, type TurnInput } from "./engine";
import { canExecute } from "./executor";
import { groundIntent } from "./grounding";
import { NO_REFERENCES } from "./references";

const NOW = new Date("2026-09-17T09:00:00.000Z");

const turn = (over: Partial<TurnInput> = {}): TurnInput => ({
  utterance: "Add coriander to the grocery list.",
  channel: "text",
  actor: { memberId: "priya", roles: ["adult"], memberType: "adult" },
  pending: null,
  autonomyFor: () => "prepare",
  entitledFor: () => true,
  sessionId: "session-1",
  now: NOW,
  ...over,
});

describe("one turn of conversation", () => {
  it("turns a request into a proposal and a short reply", async () => {
    // "Ask before acting on what I say" turns the request into a proposal; without it, it is recorded (record first, 2026-11-14).
    const result = await converse(turn({ utterance: "Sunita won't be here tomorrow.", confirmRequestedChanges: true }));

    expect(result.kind).toBe("reply");
    if (result.kind !== "reply") return;
    expect(result.intent.action).toBe("record_absence");
    expect(result.proposal.kind).toBe("needs_approval");
    expect(result.text).toMatch(/shall i go ahead/i);
    expect(result.record).toBe(true);
  });

  it("never says done unless a tool actually did it", async () => {
    // Drafting is harmless, so autonomy lets it execute — but nothing is wired
    // to add to a list yet, so the honest answer is "prepared".
    const withoutTool = await converse(turn());
    expect(withoutTool.kind).toBe("reply");
    if (withoutTool.kind !== "reply") return;
    expect(withoutTool.proposal.kind).toBe("prepared");
    expect(withoutTool.text).toMatch(/not done it/);

    const withTool = await converse(turn({ executable: () => true }));
    if (withTool.kind !== "reply") return;
    expect(withTool.proposal.kind).toBe("executed");
  });

  it("asks rather than guesses when it did not follow", async () => {
    const result = await converse(turn({ utterance: "Do the thing with the stuff." }));

    expect(result.kind).toBe("reply");
    if (result.kind !== "reply") return;
    expect(result.proposal.kind).toBe("clarify");
    expect(result.record).toBe(false);
  });

  it("reads a shaky voice transcript back before acting on money", async () => {
    const result = await converse(
      turn({ utterance: "Pay the electricity bill.", channel: "voice", transcriptConfidence: CONFIRM_TRANSCRIPT_BELOW - 0.1 }),
    );

    expect(result.kind).toBe("confirm_transcript");
  });

  it("does not bother confirming a shaky transcript of something harmless", async () => {
    const result = await converse(
      turn({ utterance: "Add coriander to the grocery list.", channel: "voice", transcriptConfidence: 0.3 }),
    );

    expect(result.kind).toBe("reply");
  });

  it("treats a yes as consent only for what was just proposed", async () => {
    const pending = pendingFrom({ id: "action-1", summary: "Add coriander to the grocery list", createdAt: NOW });

    await expect(converse(turn({ utterance: "Yes", pending }))).resolves.toMatchObject({ kind: "approve", actionId: "action-1" });
    await expect(converse(turn({ utterance: "No", pending }))).resolves.toMatchObject({ kind: "reject", actionId: "action-1" });
  });

  it("does not take a stale yes as consent", async () => {
    const old = pendingFrom({ id: "action-1", summary: "Pay the electricity bill", createdAt: new Date("2026-09-17T08:00:00.000Z") });
    const result = await converse(turn({ utterance: "yes", pending: old }));

    expect(result.kind).toBe("reply");
    expect(result.text).toMatch(/a while ago/i);
  });

  it("says so when there is nothing to say yes to", async () => {
    const result = await converse(turn({ utterance: "ok" }));

    expect(result.kind).toBe("reply");
    expect(result.text).toMatch(/nothing waiting/i);
  });

  it("remembers a stated preference as confirmed, for an Admin to remove later (the owner, 2026-10-19)", async () => {
    const result = await converse(turn({ utterance: "We prefer dinner at 8.", executable: canExecute }));

    expect(result.kind).toBe("reply");
    if (result.kind !== "reply") return;
    expect(result.memory?.status).toBe("confirmed");
    expect(result.memory?.sourceType).toBe("conversation");
  });

  it("keeps nothing a child or a helper says about the family until a grown-up has said yes (2026-12-24)", async () => {
    for (const memberType of ["child", "helper"] as const) {
      const result = await converse(turn({ utterance: "We prefer dinner at 8.", executable: canExecute, actor: { memberId: memberType, roles: [memberType], memberType } }));
      expect(result.kind).toBe("reply");
      if (result.kind !== "reply") return;
      expect(result.proposal.kind).toBe("needs_approval");
      expect(result.memory).toBeNull();
    }
  });

  it("keeps nothing of a grown-up's either while the household asks first", async () => {
    const result = await converse(turn({ utterance: "We prefer dinner at 8.", executable: canExecute, confirmRequestedChanges: true }));
    expect(result.kind === "reply" && result.proposal.kind).toBe("needs_approval");
    expect(result.kind === "reply" && result.memory).toBeNull();
  });

  it("refuses in plain words when the plan does not cover it", async () => {
    const result = await converse(turn({ utterance: "Pay the electricity bill.", entitledFor: () => false }));

    expect(result.kind).toBe("reply");
    if (result.kind !== "reply") return;
    expect(result.proposal.kind).toBe("refused");
    expect(result.text).toMatch(/plan/i);
  });

  it("never lets a child pay a bill, whatever they say", async () => {
    const result = await converse(
      turn({ utterance: "Pay the electricity bill.", actor: { memberId: "aarav", roles: ["child"], memberType: "child" } }),
    );

    expect(result.kind).toBe("reply");
    if (result.kind !== "reply") return;
    expect(result.proposal.kind).toBe("refused");
  });
});

describe("a live provider behind the same seam", () => {
  it("awaits an asynchronous understanding, not just a synchronous one", async () => {
    const result = await converse(
      turn({
        utterance: "anything at all",
        understand: async (utterance, context) => ({
          action: "ask_status",
          actorMemberId: context.actorMemberId,
          target: { kind: "unspecified" },
          parameters: {},
          confidence: 1,
          channel: context.channel,
          utterance,
        }),
      }),
    );

    expect(result.kind).toBe("reply");
    if (result.kind !== "reply") return;
    expect(result.intent.action).toBe("ask_status");
  });

  const modelSaid = (action: "set_reminder" | "add_to_list", parameters: Record<string, unknown>): TurnInput["understand"] =>
    async (utterance, context) => ({
      action,
      actorMemberId: context.actorMemberId,
      target: { kind: "unspecified" },
      parameters,
      confidence: 0.9,
      channel: context.channel,
      utterance,
      understanding: { source: "model", provider: "google" },
    });

  it("a detail the model left out is read from the words when the rules agree on what was asked", async () => {
    const result = await converse(
      turn({
        utterance: "remind me to pick up some coriander this evening",
        understand: modelSaid("set_reminder", { what: "pick up some coriander" }),
      }),
    );

    expect(result.kind).toBe("reply");
    if (result.kind !== "reply") return;
    expect(result.intent.action).toBe("set_reminder");
    expect(result.intent.parameters).toMatchObject({ what: "pick up some coriander", when: "this evening" });
  });

  it("what the model did say is never overwritten, and a different reading adds nothing", async () => {
    const kept = await converse(
      turn({
        utterance: "remind me to pick up some coriander this evening",
        understand: modelSaid("set_reminder", { what: "buy coriander", when: "tonight" }),
      }),
    );
    if (kept.kind !== "reply") throw new Error("expected a reply");
    expect(kept.intent.parameters).toMatchObject({ what: "buy coriander", when: "tonight" });

    const other = await converse(
      turn({
        utterance: "remind me to pick up some coriander this evening",
        understand: modelSaid("add_to_list", { item: "coriander" }),
      }),
    );
    if (other.kind !== "reply") throw new Error("expected a reply");
    expect(other.intent.parameters).toEqual({ item: "coriander" });
  });
});

describe("a model that leaves the when inside what to be reminded of (live, 24 Sep)", () => {
  const EVENING = new Date("2026-09-24T15:04:00Z");
  const said = (parameters: Record<string, unknown>): TurnInput["understand"] =>
    async (utterance, context) => ({
      action: "set_reminder",
      actorMemberId: context.actorMemberId,
      target: { kind: "unspecified" },
      parameters,
      confidence: 0.9,
      channel: context.channel,
      utterance,
      understanding: { source: "model", provider: "google" },
    });

  it("is not asked \"when?\": the trip home is this evening, and the reminder is the thing itself", async () => {
    const result = await converse({
      ...turn({ utterance: "remind me to pick some coriander while my back way back from office", understand: said({ what: "pick some coriander while my back way back from office" }) }),
      now: EVENING,
      ground: (intent) => groundIntent(intent, { people: [], viewerMemberId: "m-1", timezone: "Asia/Kolkata", now: EVENING, references: async () => NO_REFERENCES }),
    });
    expect(result.kind).toBe("reply");
    if (result.kind !== "reply") return;
    expect(result.proposal.kind).not.toBe("clarify");
    expect(result.intent.parameters.what).toBe("pick some coriander");
    expect(result.intent.parameters.remindAtResolved).toMatchObject({ day: "today (Thu 24 Sep)", time: "9pm" });
  });
});

describe("what the assistant says", () => {
  it("keeps 'prepared' and 'done' unmistakably different", () => {
    const preview = { summary: "Place the order", changes: [], because: "", reversible: false };

    expect(replyFor({ kind: "prepared", preview })).toMatch(/not done it/);
    expect(replyFor({ kind: "executed", preview })).toMatch(/^Done/);
  });
});

describe("HomeBrain 2.0 modes in the engine (Wave 2 §11)", () => {
  it("never says done on a yes — the route says what actually ran", async () => {
    const pending = pendingFrom({ id: "a-1", summary: "Pay the electricity bill", createdAt: NOW });
    const result = await converse(turn({ utterance: "yes", pending }));
    expect(result.kind).toBe("approve");
    expect(result.text).not.toMatch(/\bdone\b/i);
  });

  it("a yes or a no in the person's own language settles the proposal like the English one (story 22-005)", async () => {
    const pending = pendingFrom({ id: "a-1", summary: "Pay the electricity bill", createdAt: NOW });
    expect((await converse(turn({ utterance: "हाँ", pending }))).kind).toBe("approve");
    expect((await converse(turn({ utterance: "नहीं", pending }))).kind).toBe("reject");
    // "Yes, but…" in any language is not a yes.
    expect((await converse(turn({ utterance: "हाँ, पर कल", pending }))).kind).not.toBe("approve");
  });

  it("reads 'why are you asking me this?' as a question about the question, not its answer", async () => {
    const result = await converse(
      turn({
        utterance: "Why are you asking me this?",
        clarifying: { action: "add_to_list", target: { kind: "list", reference: "groceries" }, parameters: {}, question: "Which items should I add?", utterance: "add stuff", asked: 1 },
      }),
    );
    expect(result.kind).toBe("reply");
    if (result.kind !== "reply") return;
    expect(result.intent.action).toBe("ask_status");
    expect(result.intent.parameters.explain).toBe("why_question");
  });
});


// The owner, 2026-10-27: a tapped "Skip" to "How much maps link should I add?" must leave things as they are.
describe("\"skip\", \"leave it\", \"never mind\"", () => {
  const howMuch = { action: "add_to_list" as const, target: { kind: "list" as const, reference: "groceries" }, parameters: { item: "maps link", awaiting: "quantity", quantityFor: ["maps link"] }, question: "How much maps link should I add?", utterance: "add maps link", asked: 1 };
  const who = { action: "assign_responsibility" as const, target: { kind: "unspecified" as const }, parameters: { awaiting: "member" }, question: "Who should take it on?", utterance: "assign the laundry", asked: 1 };

  it("to a how-much question leave the list as it is, never \"nothing waiting for a yes\"", async () => {
    for (const utterance of ["skip", "leave it", "never mind", "no thanks", "that's enough"]) {
      const result = await converse(turn({ utterance, clarifying: howMuch }));
      expect(result.kind === "reply" && result.intent, utterance).toMatchObject({ action: "add_to_list", parameters: { keepAsIs: true } });
    }
  });

  it("to any other question close it, nothing done, said politely", async () => {
    for (const utterance of ["skip", "Never mind.", "leave it", "no thanks"]) {
      const result = await converse(turn({ utterance, clarifying: who }));
      expect(result, utterance).toMatchObject({ kind: "reply", text: "Okay, I've left it as it is. Nothing was added or changed.", proposal: { kind: "answer" }, clarification: null, record: false });
    }
  });

  it("with nothing asked and nothing waiting, say so; with a proposal waiting, \"leave it\" still declines it", async () => {
    const lone = await converse(turn({ utterance: "skip" }));
    expect(lone).toMatchObject({ kind: "reply", text: "Okay. Nothing is waiting on you, so I've left everything as it is.", record: false });
    const pending = pendingFrom({ id: "a-9", summary: "Add coriander to the grocery list", createdAt: NOW });
    expect(await converse(turn({ utterance: "leave it", pending, clarifying: who }))).toMatchObject({ kind: "reject", actionId: "a-9" });
  });
});

// The owner, 2026-10-27, 14:54 IST: "where can we go this weekend, add maps link" was asked "How much maps link should I add?".
describe("a link is never a thing to buy", () => {
  const ground: TurnInput["ground"] = (intent) =>
    groundIntent(intent, { people: [], viewerMemberId: "priya", timezone: "Asia/Kolkata", now: NOW, references: async () => NO_REFERENCES, groceries: async () => [] });
  const modelAdds = (item: string): TurnInput["understand"] =>
    async (utterance, context) => ({ action: "add_to_list", actorMemberId: context.actorMemberId, target: { kind: "list", reference: "groceries" }, parameters: { item }, confidence: 0.9, channel: context.channel, utterance, understanding: { source: "model", provider: "anthropic" } });

  it("the whole question is a place question with map links, never a list add or a how-much question", async () => {
    // Expected: find_places, read with the map links; nothing proposed for the list.
    const result = await converse(turn({ utterance: "where can we go this weekend, add maps link", ground }));
    expect(result.kind === "reply" && result.intent).toMatchObject({ action: "find_places" });
    expect(result.kind === "reply" && result.text).not.toMatch(/how much/i);
  });

  it("\"add maps link\" is never put on the list or asked how much, whether the rules or a model read it", async () => {
    // Expected: not add_to_list, no "how much", no clarification awaiting a quantity.
    for (const understand of [undefined, modelAdds("maps link")]) {
      const result = await converse(turn({ utterance: "add maps link", ground, ...(understand ? { understand } : {}) }));
      expect(result.kind === "reply" && result.intent.action).not.toBe("add_to_list");
      expect(result.kind === "reply" && result.text).not.toMatch(/how much/i);
      expect(result.kind === "reply" ? result.clarification?.parameters.awaiting : null).not.toBe("quantity");
    }
  });

  it("\"add milk\" is added at once, never asked how much (the owner, 2026-11-20, replacing 2026-10-26)", async () => {
    const result = await converse(turn({ utterance: "add milk", ground }));
    expect(result.kind === "reply" && result.intent).toMatchObject({ action: "add_to_list", parameters: { item: "milk" } });
    expect(result.kind === "reply" && result.text).not.toMatch(/How much/);
    expect(result.kind === "reply" ? result.clarification?.parameters.awaiting : null).not.toBe("quantity");
  });
});

// AI first (owner, 2026-12-09: "i want the hometalk to use AI primarily"): a model sure of its reading leads, and the
// rules' reading of a question they answer themselves stands only where the model was not sure.
describe("the model leads a question the rules also answer", () => {
  const modelReads = (scope: string, confidence: number): TurnInput["understand"] =>
    async (utterance, context) => ({ action: "ask_status", actorMemberId: context.actorMemberId, target: { kind: "unspecified" }, parameters: { scope }, confidence, channel: context.channel, utterance, understanding: { source: "model", provider: "anthropic" } });

  it("keeps a confident model reading", async () => {
    const result = await converse(turn({ utterance: "who is in the family?", understand: modelReads("schedule", 0.9) }));
    expect(result.kind === "reply" && result.intent.parameters.scope).toBe("schedule");
  });

  it("takes the rules' reading when the model was not sure", async () => {
    const result = await converse(turn({ utterance: "who is in the family?", understand: modelReads("home", 0.5) }));
    expect(result.kind === "reply" && result.intent.parameters.scope).toBe("people");
  });

  it("never answers \"who is Asmi's class teacher?\" with how the family is related (live run, 2026-12-24, HT-141)", async () => {
    const understand: TurnInput["understand"] = async (utterance, context) => ({ action: "ask_status", actorMemberId: context.actorMemberId, target: { kind: "member", reference: "Asmi" }, parameters: { scope: "relations" }, confidence: 0.4, channel: context.channel, utterance, understanding: { source: "model", provider: "anthropic" } });
    const asked = await converse(turn({ utterance: "Who is Asmi's class teacher?", understand }));
    expect(asked.kind === "reply" && asked.intent.parameters.scope).toBe("home");
  });

  it("answers about the one person a \"people\" reading names (live run, 2026-12-12, HT-117)", async () => {
    const understand: TurnInput["understand"] = async (utterance, context) => ({ action: "ask_status", actorMemberId: context.actorMemberId, target: { kind: "member", reference: "Asmi" }, parameters: { scope: "people" }, confidence: 0.9, channel: context.channel, utterance, understanding: { source: "model", provider: "anthropic" } });
    const about = await converse(turn({ utterance: "What do you know about Asmi?", understand }));
    expect(about.kind === "reply" && about.intent.parameters.scope).toBe("home");
    const roster = await converse(turn({ utterance: "who is in the family?", understand }));
    expect(roster.kind === "reply" && roster.intent.parameters.scope).toBe("people");
  });

  it("reads the person a likes question names as its subject", async () => {
    const understand: TurnInput["understand"] = async (utterance, context) => ({ action: "ask_status", actorMemberId: context.actorMemberId, target: { kind: "member", reference: "Asmi" }, parameters: { scope: "likes" }, confidence: 0.9, channel: context.channel, utterance, understanding: { source: "model", provider: "anthropic" } });
    const result = await converse(turn({ utterance: "anything Asmi is keen on eating?", understand }));
    expect(result.kind === "reply" && result.intent.parameters.subject).toBe("Asmi");
  });
});

describe("a reminder about something already on record (2026-12-23)", () => {
  const party = { utterance: "Remind me about Asmi's birthday party on 21 November 2026 at 9am." };

  it("writes a new dated thing down with its reminder, but never the record open on the screen a second time", async () => {
    const fresh = await converse(turn(party));
    const open = await converse(turn({ ...party, alreadyOnRecord: true }));
    if (fresh.kind !== "reply" || open.kind !== "reply") throw new Error("expected replies");
    expect(fresh.intent.parameters.recordsThing).toBe(true);
    expect(open.intent.action).toBe("set_reminder");
    expect(open.intent.parameters.recordsThing).toBeUndefined();
  });
});
