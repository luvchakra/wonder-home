import { beforeEach, describe, expect, it, vi } from "vitest";

import type { VoiceOption } from "./provider";
import { voiceSettingsSchema } from "./settings";
import { chosenVoiceName, forgetChosenVoices } from "./voice-choice";

const settings = voiceSettingsSchema.parse({ language: "en-IN", tier: "wavenet", gender: "male" });
const catalogue: VoiceOption[] = [
  { name: "en-IN-Standard-B", language: "en-IN", gender: "male", tier: "standard" },
  { name: "en-IN-Wavenet-A", language: "en-IN", gender: "female", tier: "wavenet" },
  { name: "en-IN-Wavenet-B", language: "en-IN", gender: "male", tier: "wavenet" },
];

describe("one voice for every sentence of every reply", () => {
  beforeEach(() => forgetChosenVoices());

  it("a named voice wins without asking the catalogue", async () => {
    const ask = vi.fn();
    const name = await chosenVoiceName({ scope: "h1", settings: { ...settings, voiceName: "en-IN-Wavenet-C" }, catalogue: ask });
    expect(name).toBe("en-IN-Wavenet-C");
    expect(ask).not.toHaveBeenCalled();
  });

  it("resolves once, then reuses it without asking again", async () => {
    const ask = vi.fn().mockResolvedValue(catalogue);
    expect(await chosenVoiceName({ scope: "h1", settings, catalogue: ask, now: 0 })).toBe("en-IN-Wavenet-B");
    expect(await chosenVoiceName({ scope: "h1", settings, catalogue: ask, now: 1000 })).toBe("en-IN-Wavenet-B");
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("a failed catalogue call keeps the voice already in use instead of letting Google choose", async () => {
    await chosenVoiceName({ scope: "h1", settings, catalogue: vi.fn().mockResolvedValue(catalogue), now: 0 });
    const failing = vi.fn().mockRejectedValue(new Error("timeout"));
    const later = 7 * 60 * 60 * 1000;
    expect(await chosenVoiceName({ scope: "h1", settings, catalogue: failing, now: later })).toBe("en-IN-Wavenet-B");
  });

  it("retries one dropped catalogue call before giving up", async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error("dropped")).mockResolvedValueOnce(catalogue);
    expect(await chosenVoiceName({ scope: "h1", settings, catalogue: ask })).toBe("en-IN-Wavenet-B");
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("never carries one household's voice into another's", async () => {
    await chosenVoiceName({ scope: "h1", settings, catalogue: vi.fn().mockResolvedValue(catalogue) });
    expect(await chosenVoiceName({ scope: "h2", settings, catalogue: vi.fn().mockRejectedValue(new Error("x")) })).toBeNull();
  });

  it("a different gender or tier is its own choice", async () => {
    const ask = vi.fn().mockResolvedValue(catalogue);
    await chosenVoiceName({ scope: "h1", settings, catalogue: ask });
    expect(await chosenVoiceName({ scope: "h1", settings: { ...settings, gender: "female" }, catalogue: ask })).toBe("en-IN-Wavenet-A");
  });
});
