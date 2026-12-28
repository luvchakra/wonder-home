import { describe, expect, it, vi } from "vitest";

import { startDeviceDictation } from "./dictation";
import type { SpeechEngine } from "./engine";

const RATE = 16_000;
const CHUNK = 1_600; // a tenth of a second
const loud = () => new Float32Array(CHUNK).fill(0.2);
const quiet = () => new Float32Array(CHUNK);
/** Past the moment Stop waits for the last sound. */
const stopped = () => new Promise((resolve) => setTimeout(resolve, 330));
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function dictate(options: { hear?: (samples: Float32Array) => Promise<string>; load?: () => Promise<void>; microphone?: Promise<never> } = {}) {
  let push: (samples: Float32Array) => void = () => {};
  const close = vi.fn();
  const said = { ready: vi.fn(), words: vi.fn(), settling: vi.fn(), done: vi.fn(), problem: vi.fn() };
  const hear = vi.fn<SpeechEngine["hear"]>(options.hear ?? (async (samples: Float32Array) => `${(samples.length / RATE).toFixed(1)}s`));
  const engine: SpeechEngine = { load: options.load ?? (async () => {}), hear };
  const dictation = startDeviceDictation({
    engine,
    openMicrophone: async (onSamples) => {
      if (options.microphone) await options.microphone;
      push = onSamples;
      return { close };
    },
    names: ["Asha"],
    onReady: said.ready,
    onWords: said.words,
    onSettling: said.settling,
    onDone: said.done,
    onProblem: said.problem,
  });
  const speak = async (seconds: number, make = loud) => {
    for (let index = 0; index < Math.round(seconds * 10); index += 1) {
      push(make());
      if (index % 5 === 4) await settled();
    }
    await settled();
  };
  return { dictation, said, hear, close, speak };
}

describe("dictation read on the device", () => {
  it("shows words while they are being said, then gives them all on stop", async () => {
    const { dictation, said, close, speak } = dictate();
    await settled();
    expect(said.ready).toHaveBeenCalled();
    await speak(2);
    expect(said.words).toHaveBeenCalled();
    expect(said.done).not.toHaveBeenCalled();
    await speak(0.3);
    dictation.stop();
    expect(said.settling).toHaveBeenCalled();
    // The end of the last word is still on its way from the microphone.
    await speak(0.2);
    await stopped();
    expect(close).toHaveBeenCalled();
    expect(said.settling).toHaveBeenCalledOnce();
    expect(said.done).toHaveBeenCalledExactlyOnceWith({ text: "2.5s", confidence: 0.5 });
  });

  it("doesn't read again after stop when nothing was added", async () => {
    const { dictation, hear, said, speak } = dictate();
    await settled();
    await speak(2);
    await speak(1, quiet);
    const reads = hear.mock.calls.length;
    dictation.stop();
    await settled();
    expect(said.done).toHaveBeenCalledOnce();
    expect(hear.mock.calls.length - reads).toBeLessThanOrEqual(1);
  });

  it("reads quickly while words are coming, and carefully with the family's names once there is a pause", async () => {
    const { dictation, hear, said, speak } = dictate();
    await settled();
    await speak(2);
    expect(hear.mock.calls.every(([, names]) => names === undefined)).toBe(true);
    await speak(0.5, quiet);
    expect(hear.mock.calls.at(-1)![1]).toEqual(["Asha"]);
    // The careful reading is already in hand, so Stop has nothing left to wait for.
    const reads = hear.mock.calls.length;
    dictation.stop();
    expect(said.done).toHaveBeenCalledOnce();
    expect(hear.mock.calls).toHaveLength(reads);
  });

  it("stops by itself after a few quiet seconds", async () => {
    const { said, speak } = dictate();
    await settled();
    await speak(1);
    await speak(4.2, quiet);
    expect(said.done).toHaveBeenCalledOnce();
  });

  it("says so when nothing was said, and never asks the model about silence", async () => {
    const { said, hear, speak } = dictate();
    await settled();
    await speak(12.2, quiet);
    expect(said.problem).toHaveBeenCalledExactlyOnceWith("no_words");
    expect(hear).not.toHaveBeenCalled();
  });

  it("cuts a long message at a pause and keeps both parts", async () => {
    let reads = 0;
    const { dictation, said, hear, speak } = dictate({ hear: async (samples) => (reads++, samples.length > RATE * 5 ? "first" : reads > 10 ? "second" : "…") });
    await settled();
    await speak(9);
    await speak(1, quiet);
    await speak(2);
    dictation.stop();
    await stopped();
    expect(said.done.mock.calls[0]![0].text).toBe("first second");
    expect(Math.max(...hear.mock.calls.map(([samples]) => samples.length))).toBeLessThan(RATE * 10);
  });

  it("keeps what is said while the model is still getting ready", async () => {
    let ready = () => {};
    const loading = new Promise<void>((resolve) => (ready = resolve));
    const { dictation, said, speak } = dictate({ load: () => loading, hear: async () => (await loading, "all of it") });
    await settled();
    await speak(2);
    dictation.stop();
    await stopped();
    expect(said.done).not.toHaveBeenCalled();
    ready();
    await settled();
    expect(said.done.mock.calls[0]![0].text).toBe("all of it");
  });

  it("names a blocked microphone, and any other failure, instead of going quiet", async () => {
    const blocked = dictate({ microphone: Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" })) });
    await settled();
    expect(blocked.said.problem).toHaveBeenCalledExactlyOnceWith("denied");

    const broken = dictate({ load: () => Promise.reject(new Error("no model")) });
    await settled();
    expect(broken.said.problem).toHaveBeenCalledExactlyOnceWith("failed");
    expect(broken.close).toHaveBeenCalled();
  });

  it("gives nothing back once cancelled", async () => {
    const { dictation, said, close, speak } = dictate();
    await settled();
    await speak(2);
    dictation.cancel();
    said.words.mockClear();
    await speak(5, quiet);
    expect(close).toHaveBeenCalled();
    expect(said.words).not.toHaveBeenCalled();
    expect(said.done).not.toHaveBeenCalled();
    expect(said.problem).not.toHaveBeenCalled();
  });
});
