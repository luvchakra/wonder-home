import { describe, expect, it } from "vitest";

import { earlySpeech, pickVoice } from "./use-live-voice";

describe("picking a voice for live conversation", () => {
  it("returns null when the device offers no voices at all", () => {
    expect(pickVoice([], "en-IN")).toBeNull();
  });

  it("prefers a voice whose name reads as male, in the requested language", () => {
    const voices = [
      { name: "Samantha", lang: "en-US" },
      { name: "Daniel", lang: "en-US" },
      { name: "Veena", lang: "en-IN" },
    ];
    expect(pickVoice(voices, "en-US")?.name).toBe("Daniel");
  });

  it("falls back to a voice that does not read as female when no male name matches", () => {
    const voices = [
      { name: "Samantha", lang: "en-US" },
      { name: "Google US English", lang: "en-US" },
    ];
    expect(pickVoice(voices, "en-US")?.name).toBe("Google US English");
  });

  it("prefers the requested language over an unmatched one", () => {
    const voices = [
      { name: "David", lang: "en-GB" },
      { name: "Ravi", lang: "hi-IN" },
    ];
    expect(pickVoice(voices, "hi-IN")?.name).toBe("Ravi");
  });

  it("falls back to any voice when none match the requested language", () => {
    const voices = [{ name: "David", lang: "en-GB" }];
    expect(pickVoice(voices, "fr-FR")?.name).toBe("David");
  });

  it("falls back to the first voice when every one of them reads as female", () => {
    const voices = [
      { name: "Samantha", lang: "en-US" },
      { name: "Victoria", lang: "en-US" },
    ];
    expect(pickVoice(voices, "en-US")?.name).toBe("Samantha");
  });
});

describe("a spoken reply that starts before it is whole", () => {
  const recorder = () => {
    const said: string[] = [];
    return { said, speak: async (text: string) => void said.push(text) };
  };

  it("says the opening at once and only the rest when the reply settles", async () => {
    const { said, speak } = recorder();
    const early = earlySpeech(speak, () => false);
    early.sayNow("You have two bills due:");
    expect(said).toEqual(["You have two bills due:"]);
    await early.finish("You have two bills due: Water. Power.");
    expect(said).toEqual(["You have two bills due:", "Water. Power."]);
  });

  it("waits for the opening to finish before it says the rest", async () => {
    const said: string[] = [];
    let release = () => {};
    const early = earlySpeech((text) => (said.push(text), said.length === 1 ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve()), () => false);
    early.sayNow("You have two bills due.");
    const done = early.finish("You have two bills due. Water is first.");
    await Promise.resolve();
    expect(said).toHaveLength(1);
    release();
    await done;
    expect(said).toEqual(["You have two bills due.", "Water is first."]);
  });

  it("says a reply that settled differently whole, and one with nothing more not at all", async () => {
    const changed = recorder();
    const first = earlySpeech(changed.speak, () => false);
    first.sayNow("You have two bills due.");
    await first.finish("Call 112 now. Stay with them.");
    expect(changed.said.at(-1)).toBe("Call 112 now. Stay with them.");

    const same = recorder();
    const second = earlySpeech(same.speak, () => false);
    second.sayNow("You have two bills due.");
    await second.finish("You have two bills due.");
    expect(same.said).toHaveLength(1);
  });

  it("starts nothing once paused or stopped", async () => {
    const { said, speak } = recorder();
    let paused = false;
    const early = earlySpeech(speak, () => paused);
    early.sayNow("You have two bills due.");
    paused = true;
    await early.finish("You have two bills due. Water is first.");
    expect(said).toHaveLength(1);
    const late = earlySpeech(speak, () => true);
    late.sayNow("Never heard by anyone.");
    expect(said).toHaveLength(1);
  });

  it("reports a voice that failed on the opening when the turn ends, as before", async () => {
    const early = earlySpeech(() => Promise.reject(new Error("voice off")), () => false);
    early.sayNow("You have two bills due.");
    await expect(early.finish("You have two bills due.")).rejects.toThrow("voice off");
  });
});
