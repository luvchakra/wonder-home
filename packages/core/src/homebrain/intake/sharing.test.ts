import { describe, expect, it } from "vitest";

import { DEFAULT_DATA_USE, type DataUsePolicy } from "../../ai/privacy";
import { endingFor } from "../../homesend/deadlines";
import { ingestFile, ingestText } from "../../homesend/ingest";
import { readByRulesOnly } from "../../homesend/model-unavailable";
import { fakeSupabase } from "../../homesend/testing";
import { acknowledgementFor } from "../../whatsapp/intake";
import { defaultClassify, defaultTranscribe, strongerClassify } from "./readers";
import { INTAKE_CLASSES, intakeSharing, mayShareIntake } from "./sharing";

const actor = { householdId: "11111111-1111-4111-8111-111111111111", memberId: "22222222-2222-4222-8222-222222222222" };
const NO_KEY = { provider: null, source: "none" } as const;
const everything: DataUsePolicy = { ...DEFAULT_DATA_USE, allowProviderContent: true, allowedClasses: [...INTAKE_CLASSES] };

/** The household's saved choice as the policies table answers it. */
const answering = (answer: { data: unknown; error: unknown }) => {
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq"]) query[method] = () => query;
  query.maybeSingle = async () => answer;
  return { from: () => query } as never;
};
const unreadable = answering({ data: null, error: { code: "57014" } });

describe("what is sent to HomeSend goes to AI only where the household shares it (HOME-26)", () => {
  it("goes while sharing is on with every kind allowed", () => {
    expect(mayShareIntake(everything, NO_KEY)).toBe(true);
  });

  it("goes nowhere with sharing off, or with any one kind held back", () => {
    expect(mayShareIntake({ ...everything, allowProviderContent: false }, NO_KEY)).toBe(false);
    for (const held of INTAKE_CLASSES) {
      expect(mayShareIntake({ ...everything, allowedClasses: INTAKE_CLASSES.filter((entry) => entry !== held) }, NO_KEY), held).toBe(false);
    }
  });

  it("never takes a choice it can't read as a yes", async () => {
    expect(await intakeSharing(unreadable, actor.householdId, NO_KEY)).toBe("unknown");
    expect(await intakeSharing(answering({ data: null, error: null }), actor.householdId, NO_KEY)).toBe("shared");
  });

  it("stops every default reader before a provider when the choice can't be read", async () => {
    const source = { text: "HDFC Bank statement" };
    expect(await defaultClassify(actor.householdId, source, {} as never, unreadable)).toEqual({ failed: "unreachable" });
    expect(await strongerClassify(actor.householdId, source, {} as never, unreadable)).toEqual({ failed: "unreachable" });
    expect(await defaultTranscribe(unreadable, actor.householdId, { base64: "AA==", mimeType: "audio/ogg" })).toEqual({ status: "failed" });
  });
});

describe("an item the household doesn't share is kept for a person to fill in (HOME-26)", () => {
  const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));

  it("keeps a message and a photo unread, waiting, and never as failed", async () => {
    const db = fakeSupabase();
    const text = await ingestText(db.client, actor, { text: "Parents are requested to encourage reading every day." }, { classify: async () => "not_shared" });
    expect(text).toMatchObject({ state: "needs_review", notShared: true, item: { classifiedKind: "unknown", extracted: null, understanding: { readable: false, notShared: true } } });
    const photo = await ingestFile(db.client, actor, { bytes: png, claimedType: "image/png" }, { classify: async () => "not_shared" });
    expect(photo).toMatchObject({ state: "needs_review", notShared: true });
    expect(db.tables.home_send_items!.map((row) => row.status)).toEqual(["classified", "classified"]);
  });

  it("is not waited for as a missing model, set aside by a deadline, or asked about", () => {
    const row = { status: "classified", classified_kind: "unknown", understanding: { readable: false, notShared: true, contentSummary: "", facts: [] } };
    expect(readByRulesOnly(row)).toBe(false);
    const item = { status: "classified", failureReason: null, readable: false, kind: "unknown", rawText: "A notice", retryCount: 0, retryRequestedAt: null, canReadAgain: true, minutesSinceTouched: 9000, asked: new Set(), senderMemberId: actor.memberId, senderActive: true };
    const ending = (more: object) => endingFor({ ...item, ...more } as unknown as Parameters<typeof endingFor>[0]);
    expect(ending({ notShared: true })).toEqual({ action: "wait" });
    expect(ending({})).not.toEqual({ action: "wait" });
  });

  it("tells a WhatsApp sender the truth, with where to fill it in", () => {
    const { text, asks } = acknowledgementFor({ itemId: "i", duplicate: false, state: "needs_review", notShared: true } as Parameters<typeof acknowledgementFor>[0]);
    expect(text).toContain("haven't read it");
    expect(text).toContain("HomeSend");
    expect(asks).toBe(false);
  });
});
