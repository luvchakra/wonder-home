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

/** Readings weighed side by side when there is time to be careful. */
const CAREFUL_READINGS = 4;
/** A reading this much less likely than the best one is dropped. */
const HOPELESS = 3;
/** How much a favoured word gains for each piece of it: enough to win a close call, not to be heard in anything. */
const FAVOUR = 2;
/** A favoured word is considered only where the model gives it some chance itself. */
const FAVOUR_WITHIN = 8;

/** Favoured words, piece by piece. */
export type WordTree = { next: Map<number, WordTree>; whole: boolean };

const emptyTree = (): WordTree => ({ next: new Map(), whole: false });

export function wordTree(words: readonly string[], piecesOf: (word: string) => number[] | null): WordTree {
  const root = emptyTree();
  for (const word of words) {
    const pieces = piecesOf(word);
    if (!pieces) continue;
    let at = root;
    for (const piece of pieces) {
      const next = at.next.get(piece) ?? emptyTree();
      at.next.set(piece, next);
      at = next;
    }
    at.whole = true;
  }
  return root;
}

type Reading = {
  tokens: number[];
  score: number;
  past: Feeds;
  /** Where this reading is inside a favoured word, and what that word has gained it so far. */
  at: WordTree;
  gained: number;
};

/** Which of the favoured words may be favoured, and which pieces end a word. */
export type Favour = { words: WordTree; endsWord: (token: number) => boolean };

/**
 * 16 kHz mono samples in, token numbers out.
 *
 * Quick, it takes the likeliest piece each time, which is good enough for words
 * that are about to change anyway. Careful (`favour` given), it weighs a few
 * readings and lets the favoured words win close calls: about three times the work.
 */
export async function readTokens(runtime: Runtime, samples: Float32Array, favour?: Favour): Promise<number[]> {
  const encoded = (await runtime.encode({ input_values: runtime.float(samples, [1, samples.length]) })).last_hidden_state!;
  const past: Feeds = {};
  for (let layer = 0; layer < LAYERS; layer += 1) {
    for (const side of ["decoder", "encoder"]) {
      for (const part of ["key", "value"]) {
        past[`past_key_values.${layer}.${side}.${part}`] = runtime.float(new Float32Array(0), [1, HEADS, 0, HEAD_SIZE]);
      }
    }
  }

  const root = favour?.words ?? emptyTree();
  const readings = favour ? CAREFUL_READINGS : 1;
  const limit = Math.ceil((samples.length / LIVE_INPUT_RATE) * PIECES_PER_SECOND) + SPARE_PIECES;
  let open: Reading[] = [{ tokens: [], score: 0, past, at: root, gained: 0 }];
  const finished: Reading[] = [];

  for (let step = 0; step < limit && open.length > 0 && finished.length < readings; step += 1) {
    const longer: Reading[] = [];
    for (const reading of open) {
      const out = await runtime.decode({
        input_ids: runtime.ints([reading.tokens.at(-1) ?? START], [1, 1]),
        encoder_hidden_states: encoded,
        use_cache_branch: runtime.flag(step > 0),
        ...reading.past,
      });
      const nextPast = { ...reading.past };
      for (const [name, tensor] of Object.entries(out)) {
        // What the audio contributes is worked out once; later steps return it empty.
        if (name.startsWith("present.") && (step === 0 || !name.includes(".encoder."))) nextPast[name.replace("present", "past_key_values")] = tensor;
      }
      const scores = out.logits!.data as Float32Array;
      const likely = likeliest(scores, readings);
      const best = scores[likely[0]!]!;
      const everything = favour ? logSum(scores, best) : 0;
      const options = new Set(likely);
      if (favour) for (const token of [...reading.at.next.keys(), ...root.next.keys()]) if (scores[token]! > best - FAVOUR_WITHIN) options.add(token);
      for (const token of options) {
        longer.push({
          tokens: [...reading.tokens, token],
          past: nextPast,
          ...favoured(reading, token, root, favour?.endsWord),
          score: reading.score + scores[token]! - everything + gain(reading, token, root, favour?.endsWord),
        });
      }
    }
    longer.sort((a, b) => b.score - a.score);
    open = [];
    for (const reading of longer.slice(0, readings)) {
      if (reading.score < longer[0]!.score - HOPELESS) break;
      if (reading.tokens.at(-1) === END) finished.push({ ...reading, tokens: reading.tokens.slice(0, -1) });
      else open.push(reading);
    }
    if (readings === 1 && finished.length > 0) break;
  }

  // Compared by the piece, or the shortest reading would always win.
  const perPiece = (reading: Reading) => reading.score / (reading.tokens.length + 1);
  const complete = finished.length > 0 ? finished : open;
  return complete.sort((a, b) => perPiece(b) - perPiece(a))[0]?.tokens ?? [];
}

/** Where `token` leaves a reading among the favoured words. */
function favoured(reading: Reading, token: number, root: WordTree, endsWord?: (token: number) => boolean): Pick<Reading, "at" | "gained"> {
  const further = reading.at.next.get(token);
  if (further && endsWord) return { at: further, gained: reading.gained + FAVOUR };
  const fresh = root.next.get(token);
  return fresh && endsWord ? { at: fresh, gained: FAVOUR } : { at: root, gained: 0 };
}

/** What `token` gains a reading, less what a favoured word that came to nothing had gained it. */
function gain(reading: Reading, token: number, root: WordTree, endsWord?: (token: number) => boolean): number {
  if (!endsWord) return 0;
  if (reading.at.next.has(token)) return FAVOUR;
  const cameTrue = reading.at.whole && endsWord(token);
  return (root.next.has(token) ? FAVOUR : 0) - (cameTrue ? 0 : reading.gained);
}

/** The `count` highest scores' places, highest first. */
function likeliest(scores: Float32Array, count: number): number[] {
  const top: number[] = [];
  for (let index = 0; index < scores.length; index += 1) {
    if (top.length === count && scores[index]! <= scores[top[count - 1]!]!) continue;
    let at = top.length;
    while (at > 0 && scores[index]! > scores[top[at - 1]!]!) at -= 1;
    top.splice(at, 0, index);
    if (top.length > count) top.pop();
  }
  return top;
}

function logSum(scores: Float32Array, highest: number): number {
  let sum = 0;
  for (const score of scores) sum += Math.exp(score - highest);
  return Math.log(sum) + highest;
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

export type TokenizerFile = { model: { vocab: Record<string, number>; merges: (string | [string, string])[] }; added_tokens: { id: number }[] };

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

/** A word as the pieces the model writes it with, a space before it; null when it has no such piece. */
export function pieceSplitter(file: TokenizerFile): (word: string) => number[] | null {
  const order = new Map(file.model.merges.map((merge, index) => [typeof merge === "string" ? merge : merge.join(" "), index]));
  return (word) => {
    const parts = ["▁", ...word];
    for (;;) {
      let best = -1;
      let soonest = Number.POSITIVE_INFINITY;
      for (let index = 0; index + 1 < parts.length; index += 1) {
        const rank = order.get(`${parts[index]} ${parts[index + 1]}`);
        if (rank !== undefined && rank < soonest) [best, soonest] = [index, rank];
      }
      if (best < 0) break;
      parts.splice(best, 2, `${parts[best]}${parts[best + 1]}`);
    }
    const pieces = parts.map((part) => file.model.vocab[part]);
    return pieces.every((piece) => piece !== undefined) ? (pieces as number[]) : null;
  };
}

/** Whether a piece starts a new word or isn't a letter, so the word before it is over. */
export function wordEnder(file: TokenizerFile): (token: number) => boolean {
  const carriesOn = new Set<number>();
  for (const [piece, id] of Object.entries(file.model.vocab)) if (/^\p{L}/u.test(piece)) carriesOn.add(id);
  return (token) => !carriesOn.has(token);
}
