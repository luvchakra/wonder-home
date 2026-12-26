/**
 * Reading speech with Moonshine, apart from the runtime that does the sums:
 * the word-by-word decoding loop and turning token numbers back into text.
 * The runtime is passed in, so this is tested without a model.
 */
import { LIVE_INPUT_RATE } from "../pcm";

const LAYERS = 8;
const HEADS = 8;
/** hidden_size 416 over 8 heads. */
const HEAD_SIZE = 52;
const START = 1;
const END = 2;
/** Nobody says more word pieces than this in a second; past it the model is repeating itself. */
const PIECES_PER_SECOND = 6.5;
const SPARE_PIECES = 6;

export type Tensor = { data: unknown; dims: readonly number[] };
export type Feeds = Record<string, Tensor>;
export type Runtime = {
  float: (data: Float32Array, dims: number[]) => Tensor;
  ints: (data: number[], dims: number[]) => Tensor;
  flag: (value: boolean) => Tensor;
  encode: (feeds: Feeds) => Promise<Feeds>;
  decode: (feeds: Feeds) => Promise<Feeds>;
};

/** 16 kHz mono samples in, token numbers out. */
export async function readTokens(runtime: Runtime, samples: Float32Array): Promise<number[]> {
  const encoded = (await runtime.encode({ input_values: runtime.float(samples, [1, samples.length]) })).last_hidden_state!;
  const past: Feeds = {};
  for (let layer = 0; layer < LAYERS; layer += 1) {
    for (const side of ["decoder", "encoder"]) {
      for (const part of ["key", "value"]) {
        past[`past_key_values.${layer}.${side}.${part}`] = runtime.float(new Float32Array(0), [1, HEADS, 0, HEAD_SIZE]);
      }
    }
  }

  const limit = Math.ceil((samples.length / LIVE_INPUT_RATE) * PIECES_PER_SECOND) + SPARE_PIECES;
  const tokens: number[] = [];
  let next = START;
  while (tokens.length < limit) {
    const first = tokens.length === 0;
    const out = await runtime.decode({
      input_ids: runtime.ints([next], [1, 1]),
      encoder_hidden_states: encoded,
      use_cache_branch: runtime.flag(!first),
      ...past,
    });
    next = largest(out.logits!.data as Float32Array);
    if (next === END) break;
    tokens.push(next);
    for (const [name, tensor] of Object.entries(out)) {
      if (!name.startsWith("present.")) continue;
      // What the audio contributes is worked out once; later steps return it empty.
      if (!first && name.includes(".encoder.")) continue;
      past[name.replace("present", "past_key_values")] = tensor;
    }
  }
  return tokens;
}

/**
 * A model cut off mid-word sometimes says the same thing over and over ("on
 * leave to leave to leave to"). Three times in a row is kept once, and so is
 * a whole phrase of three words or more said twice.
 */
export function withoutLoops(text: string): string {
  const words = text.split(/\s+/).filter(Boolean);
  const same = (a: number, b: number, size: number) => {
    for (let index = 0; index < size; index += 1) {
      if (words[a + index]?.toLowerCase() !== words[b + index]?.toLowerCase()) return false;
    }
    return b + size <= words.length;
  };
  for (let size = 1; size <= 8; size += 1) {
    for (let at = 0; at + size < words.length; at += 1) {
      let repeats = 0;
      while (same(at, at + size * (repeats + 1), size)) repeats += 1;
      if (repeats >= (size >= 3 ? 1 : 2)) words.splice(at + size, size * repeats);
    }
  }
  return words.join(" ");
}

function largest(scores: Float32Array): number {
  let best = 0;
  for (let index = 1; index < scores.length; index += 1) if (scores[index]! > scores[best]!) best = index;
  return best;
}

export type TokenizerFile = { model: { vocab: Record<string, number> }; added_tokens: { id: number }[] };

/** Token numbers back to text: "▁" is a space, `<0xE2>` one byte of a letter, and markers say nothing. */
export function tokenReader(file: TokenizerFile): (tokens: readonly number[]) => string {
  const pieces: string[] = [];
  for (const [piece, id] of Object.entries(file.model.vocab)) pieces[id] = piece;
  for (const { id } of file.added_tokens) pieces[id] = "";
  return (tokens) => {
    const bytes: number[] = [];
    const encoder = new TextEncoder();
    for (const token of tokens) {
      const piece = pieces[token] ?? "";
      const byte = /^<0x([0-9A-F]{2})>$/.exec(piece);
      if (byte) bytes.push(Number.parseInt(byte[1]!, 16));
      else bytes.push(...encoder.encode(piece.replaceAll("▁", " ")));
    }
    return new TextDecoder().decode(new Uint8Array(bytes)).trim();
  };
}
