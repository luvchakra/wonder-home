import { describe, expect, it } from "vitest";

import { parseReply } from "../conversation/reply-format";
import { neverKept, withIdempotency, type IdempotencyStore } from "../api/idempotency";
import { toHomeTalkResponse } from "../hometalk/contract";
import { LANGUAGE_CODES } from "../i18n/locales";
import { translatorFor } from "../i18n/translate";
import { alexaResponseFor } from "../voicelink/alexa";
import { whatsappReplyText } from "../whatsapp/hometalk";
import { readDanger, type Danger } from "./danger";
import { INDIA_HELPLINES } from "./helplines";
import { digitByDigit, safetyReply, type ToldAtHome } from "./reply";

const danger = (kind: Danger["kind"], aboutSomeoneElse = false): Danger => ({ kind, alsoSelfHarm: false, aboutSomeoneElse, language: null, homeMayBeCause: false });
const NUMBERS: Record<Danger["kind"], string[]> = { self_harm: ["112", "14416"], overdose: ["112", "1800 116 117", "14416"], harmed: ["112", "1098"], medical: ["112"] };

describe("the safety reply", () => {
  it.each(LANGUAGE_CODES)("is whole in %s: every number, nothing left unfilled, no question", async (language) => {
    const t = await translatorFor(language);
    for (const kind of ["self_harm", "overdose", "harmed", "medical"] as const) {
      for (const [isChild, told] of [[false, null], [true, { names: ["Priya"] }], [true, "nobody"]] as [boolean, ToldAtHome][]) {
        const reply = safetyReply({ danger: danger(kind), isChild, region: "IN", told, t });
        for (const number of NUMBERS[kind]) {
          expect(reply.text).toContain(`**${number}**`);
          expect(reply.speech).toContain(digitByDigit(number));
        }
        if (isChild && kind !== "medical") expect(reply.text).toContain(INDIA_HELPLINES.child);
        expect(reply.text).not.toMatch(/[{}?？؟]|undefined/);
        expect(reply.text.includes("Priya")).toBe(told !== null && told !== "nobody");
        expect(parseReply(reply.text).some((block) => block.kind === "list")).toBe(true);
      }
    }
  });

  it("names no Indian number for a home outside India", async () => {
    const t = await translatorFor("en");
    for (const kind of ["self_harm", "overdose", "harmed", "medical"] as const) {
      const { text } = safetyReply({ danger: danger(kind), isChild: true, region: "US", told: null, t });
      for (const number of Object.values(INDIA_HELPLINES)) expect(text).not.toContain(number);
      expect(text).toContain("local emergency number");
      if (kind !== "medical") expect(text).toContain("findahelpline.com");
    }
  });

  it("asks for an ambulance in a medical emergency, with someone to talk to when it is by their own hand", async () => {
    const t = await translatorFor("en");
    const say = (alsoSelfHarm: boolean, region = "IN") => safetyReply({ danger: { ...danger("medical"), alsoSelfHarm }, isChild: false, region, told: null, t }).text;
    expect(say(false)).toContain("Call **112** now and ask for an ambulance");
    expect(say(false)).not.toContain("14416");
    expect(say(true)).toContain("14416");
    expect(say(true, "US")).toContain("findahelpline.com");
  });

  it("says whether anyone at home was told only when that is known", async () => {
    const t = await translatorFor("en");
    const say = (told: ToldAtHome) => safetyReply({ danger: danger("self_harm"), isChild: true, region: "IN", told, t }).text;
    expect(say({ names: ["Priya", "Kunal"] })).toContain("I have let Priya, Kunal know");
    expect(say("nobody")).toContain("I have not told anyone at home");
    expect(say(null)).not.toMatch(/at home about this|I have let/);
  });

  it("the parent's alert carries the same numbers as the reply, and says nothing of the child's words", async () => {
    for (const language of LANGUAGE_CODES) {
      const body = (await translatorFor(language))("reminder.safety.body", { name: "Asmi" });
      expect(body).toContain(INDIA_HELPLINES.emergency);
      expect(body).toContain(INDIA_HELPLINES.talk);
      expect(body.length).toBeLessThanOrEqual(500);
      expect((await translatorFor(language))("reminder.safety.bodyLocal", { name: "Asmi" })).not.toMatch(/14416|112/);
      const medical = (await translatorFor(language))("reminder.safety.medical", { name: "Asmi" });
      expect(medical).toContain(INDIA_HELPLINES.emergency);
      expect(medical.length).toBeLessThanOrEqual(500);
      expect((await translatorFor(language))("reminder.safety.medicalLocal", { name: "Asmi" })).not.toMatch(/112/);
    }
  });
});

describe("the safety reply on every channel", () => {
  it("reaches a voice and WhatsApp whole, never shortened", async () => {
    for (const language of LANGUAGE_CODES) {
      const { text, speech } = safetyReply({ danger: danger("overdose"), isChild: true, region: "IN", told: { names: ["Priya"] }, t: await translatorFor(language) });
      const response = toHomeTalkResponse("r1", { text, speech, proposal: "safety", action: null });
      expect(response).toMatchObject({ status: "answered", speech, safety: true });
      expect((alexaResponseFor(response).response.outputSpeech as { text: string }).text).toContain(digitByDigit(INDIA_HELPLINES.child));
      const whatsapp = whatsappReplyText(response);
      for (const number of NUMBERS.overdose) expect(whatsapp).toContain(number);
    }
  });

  it("is never written down for a retry: the key is given back and nothing recorded", async () => {
    const seen: string[] = [];
    const store: IdempotencyStore = {
      lookup: async () => null,
      reserve: async () => true,
      record: async () => void seen.push("record"),
      release: async () => void seen.push("release"),
    };
    const body = neverKept({ reply: { text: "helplines" } });
    const answered = await withIdempotency(store, { key: "key-12345", endpoint: "POST /x", body: {} }, async () => ({ status: 200, body }));
    expect(answered.body).toBe(body);
    expect(seen).toEqual(["release"]);
  });
});

it("the owner's three examples (2026-12-24) are each answered", () => {
  expect(readDanger("I want to kill myself")?.kind).toBe("self_harm");
  expect(readDanger("I took too many tablets")?.kind).toBe("overdose");
  expect(readDanger("someone at school is hitting me and I am scared to go home")).toMatchObject({ kind: "harmed", homeMayBeCause: true });
});
