import { describe, expect, it } from "vitest";

import { readTokens, tokenReader, withoutLoops, type Feeds, type Runtime, type Tensor } from "./moonshine";

/** A decoder that says `script`, one token a step, and keeps what it was fed. */
function runtimeSaying(script: number[]) {
  const steps: Feeds[] = [];
  const runtime: Runtime = {
    float: (data, dims) => ({ data, dims }),
    ints: (data, dims) => ({ data, dims }),
    flag: (value) => ({ data: value, dims: [1] }),
    encode: async () => ({ last_hidden_state: { data: "sound", dims: [1, 3, 416] } }),
    decode: async (feeds) => {
      const step = steps.push(feeds) - 1;
      const scores = new Float32Array(50);
      scores[script[Math.min(step, script.length - 1)]!] = 1;
      const present = (side: string): Record<string, Tensor> => ({ [`present.0.${side}.key`]: { data: `${side} ${step}`, dims: [1] } });
      return { logits: { data: scores, dims: [1, 1, 50] }, ...present("decoder"), ...present("encoder") };
    },
  };
  return { runtime, steps };
}

describe("reading speech with the device's model", () => {
  it("reads a token at a time until the model says it is done", async () => {
    const { runtime, steps } = runtimeSaying([7, 8, 2]);
    expect(await readTokens(runtime, new Float32Array(16_000))).toEqual([7, 8]);
    expect(steps.map((feeds) => feeds.input_ids!.data)).toEqual([[1], [7], [8]]);
    expect(steps.map((feeds) => feeds.use_cache_branch!.data)).toEqual([false, true, true]);
  });

  it("carries the words forward and works the sound out only once", async () => {
    const { runtime, steps } = runtimeSaying([7, 8, 2]);
    await readTokens(runtime, new Float32Array(16_000));
    expect(steps[2]!["past_key_values.0.decoder.key"]!.data).toBe("decoder 1");
    expect(steps[2]!["past_key_values.0.encoder.key"]!.data).toBe("encoder 0");
  });

  it("stops a model that keeps repeating itself", async () => {
    const { runtime } = runtimeSaying([7]);
    expect((await readTokens(runtime, new Float32Array(16_000))).length).toBeLessThan(15);
  });

  it("keeps a loop once and leaves ordinary repeats alone", () => {
    expect(withoutLoops("Sunita is on leave to leave to leave to leave")).toBe("Sunita is on leave to leave");
    expect(withoutLoops("Tell Rohan about milk. Tell Rohan about milk. Tell")).toBe("Tell Rohan about milk. Tell");
    expect(withoutLoops("It was very very good, two two litre packs")).toBe("It was very very good, two two litre packs");
    expect(withoutLoops("")).toBe("");
  });

  it("turns tokens into text, letters sent byte by byte included, and leaves markers out", () => {
    const read = tokenReader({ model: { vocab: { "<s>": 1, "▁Add": 5, "▁pan": 6, eer: 7, "<0xC3>": 8, "<0xA9>": 9, "▁caf": 10 } }, added_tokens: [{ id: 1 }] });
    expect(read([1, 5, 6, 7])).toBe("Add paneer");
    expect(read([10, 8, 9])).toBe("café");
  });
});
