import { describe, expect, it } from "vitest";

import { favouredWords } from "./home-words";
import { pieceSplitter, readTokens, tokenReader, withoutLoops, wordEnder, wordTree, type Feeds, type Runtime, type Tensor } from "./moonshine";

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

  describe("careful, with favoured words", () => {
    // 5 "▁pan", 6 "eer", 7 "nier", 8 "▁to"; the model slightly prefers "pannier" to "paneer".
    const tokenizer = { model: { vocab: { "▁": 3, p: 11, a: 12, n: 13, e: 14, r: 15, "▁pan": 5, eer: 6, nier: 7, "▁to": 8 }, merges: ["▁ p", "▁p a", "▁pa n", "e e", "ee r"] }, added_tokens: [] };
    const likes: Record<string, Record<number, number>> = { "": { 5: 5 }, "5": { 7: 3, 6: 2 }, "5,7": { 2: 5 }, "5,6": { 2: 5 } };
    const runtime = (table: typeof likes): Runtime => {
      const { runtime: base } = runtimeSaying([2]);
      return {
        ...base,
        decode: async (feeds) => {
          const said = [...((feeds["past_key_values.0.decoder.key"]!.data as number[]) ?? [])];
          const token = (feeds.input_ids!.data as number[])[0]!;
          if (token !== 1) said.push(token);
          const scores = new Float32Array(50).fill(-20);
          for (const [id, score] of Object.entries(table[said.join()] ?? { 2: 5 })) scores[Number(id)] = score;
          return { logits: { data: scores, dims: [1, 1, 50] }, "present.0.decoder.key": { data: said, dims: [1] } };
        },
      };
    };
    const second = new Float32Array(16_000);
    const favour = (words: string[]) => ({ words: wordTree(words, () => [5, 6]), endsWord: wordEnder(tokenizer) });

    it("lets a favoured word win a close call, and only a close one", async () => {
      expect(await readTokens(runtime(likes), second)).toEqual([5, 7]);
      expect(await readTokens(runtime(likes), second, favour([]))).toEqual([5, 7]);
      expect(await readTokens(runtime(likes), second, favour(["paneer"]))).toEqual([5, 6]);
      expect(await readTokens(runtime({ ...likes, "5": { 7: 9, 6: 2 } }), second, favour(["paneer"]))).toEqual([5, 7]);
    });

    it("splits a word into the model's own pieces, and skips one it can't write", () => {
      const piecesOf = pieceSplitter(tokenizer);
      expect(piecesOf("pan")).toEqual([5]);
      expect(piecesOf("eerpan")).toEqual([3, 6, 11, 12, 13]);
      expect(piecesOf("मीरा")).toBeNull();
    });

    it("favours each part of the family's names, and leaves out what it can't use", () => {
      const words = favouredWords(["Asha Sharma", "Asha Rao", "Jo", "मीरा"]);
      expect(words.slice(0, 3)).toEqual(["Asha", "Sharma", "Rao"]);
      expect(words).toContain("paneer");
      expect(words).not.toContain("Jo");
      expect(words).not.toContain("मीरा");
    });
  });

  it("keeps a loop once and leaves ordinary repeats alone", () => {
    expect(withoutLoops("Sunita is on leave to leave to leave to leave")).toBe("Sunita is on leave to leave");
    expect(withoutLoops("Tell Rohan about milk. Tell Rohan about milk. Tell")).toBe("Tell Rohan about milk. Tell");
    expect(withoutLoops("It was very very good, two two litre packs")).toBe("It was very very good, two two litre packs");
    expect(withoutLoops("")).toBe("");
  });

  it("turns tokens into text, letters sent byte by byte included, and leaves markers out", () => {
    const read = tokenReader({ model: { vocab: { "<s>": 1, "▁Add": 5, "▁pan": 6, eer: 7, "<0xC3>": 8, "<0xA9>": 9, "▁caf": 10 }, merges: [] }, added_tokens: [{ id: 1 }] });
    expect(read([1, 5, 6, 7])).toBe("Add paneer");
    expect(read([10, 8, 9])).toBe("café");
  });
});
