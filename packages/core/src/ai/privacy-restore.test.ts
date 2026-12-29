import { describe, expect, it } from "vitest";
import { reidentifyIntent } from "./privacy";

const people = [{ id: "m-avni", displayName: "Avni Shah", role: "child" }] as unknown as Parameters<typeof reidentifyIntent>[3];
const pseudonyms = { "m-avni": "Child A" };

describe("reidentifyIntent puts names back everywhere a model wrote a placeholder (I-26)", () => {
  it("restores an event target's reference and nested parameters", () => {
    const intent = reidentifyIntent(
      { utterance: "x", target: { kind: "event", reference: "Child A's birthday party" }, parameters: { items: [{ title: "Child A party" }], about: { who: "Child A" } } },
      "Who is coming to Avni's birthday party?",
      pseudonyms,
      people,
    );
    expect(intent.target.reference).toBe("Avni's birthday party");
    expect(JSON.stringify(intent.parameters)).not.toMatch(/Child A/);
  });

  it("restores names in the parts of a message with several requests (AI first, 2026-12-09)", () => {
    const intent = reidentifyIntent(
      { utterance: "x", target: { kind: "list" }, parameters: {}, understanding: { parts: ["add milk", "remind Child A to buy it"] } },
      "add milk and remind Avni to buy it",
      pseudonyms,
      people,
    );
    expect(intent.understanding?.parts).toEqual(["add milk", "remind Avni to buy it"]);
  });
});
