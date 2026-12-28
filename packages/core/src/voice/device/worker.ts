/**
 * The device's own speech reading, off the page's thread so typing and
 * scrolling stay smooth while it works (04-045). `engine.ts` talks to it.
 */
import * as ort from "onnxruntime-web/wasm";

import { SPEECH_MODEL, SPEECH_MODEL_BYTES, SPEECH_MODEL_CACHE, type ModelFile } from "./model";
import { favouredWords } from "./home-words";
import { pieceSplitter, readTokens, tokenReader, withoutLoops, wordEnder, wordTree, type Favour, type Runtime, type Tensor, type TokenizerFile } from "./moonshine";
import type { FromWorker, ToWorker } from "./engine";

const post = (message: FromWorker) => self.postMessage(message);

async function sha256(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** From this device if it is there, else downloaded, checked and kept. */
async function fileBytes(file: ModelFile, onBytes: (count: number) => void): Promise<ArrayBuffer> {
  // A private window may refuse the store: the model then lasts as long as the page.
  const cache = await caches.open(SPEECH_MODEL_CACHE).catch(() => null);
  const kept = await cache?.match(file.url).catch(() => undefined);
  if (kept) {
    const bytes = await kept.arrayBuffer();
    if (bytes.byteLength === file.bytes) {
      onBytes(file.bytes);
      return bytes;
    }
  }

  const response = await fetch(file.url, { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!response.ok || !response.body) throw new Error(`The speech files answered ${response.status}.`);
  const bytes = new Uint8Array(file.bytes);
  const reader = response.body.getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > bytes.length) throw new Error("A speech file is longer than it should be.");
    bytes.set(value, at);
    at += value.length;
    onBytes(value.length);
  }
  if (at !== file.bytes || (await sha256(bytes.buffer)) !== file.sha256) throw new Error("A speech file did not arrive whole.");
  // No room to keep it is not a reason to refuse to listen now.
  await cache?.put(file.url, new Response(bytes)).catch(() => undefined);
  return bytes.buffer;
}

type Read = (samples: Float32Array, names: readonly string[] | null) => Promise<string>;

async function load(): Promise<Read> {
  let received = 0;
  let told = -1;
  const onBytes = (count: number) => {
    received += count;
    const percent = Math.floor((received / SPEECH_MODEL_BYTES) * 100);
    if (percent === told) return;
    told = percent;
    post({ type: "progress", percent });
  };
  const [encoderBytes, decoderBytes, tokenizerBytes] = await Promise.all([
    fileBytes(SPEECH_MODEL.encoder, onBytes),
    fileBytes(SPEECH_MODEL.decoder, onBytes),
    fileBytes(SPEECH_MODEL.tokenizer, onBytes),
  ]);

  // One thread: more need a page cut off from every other origin, which would break the payment frame.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = { wasm: new URL("onnxruntime-web/ort-wasm-simd-threaded.wasm", import.meta.url).href };
  const encoder = await ort.InferenceSession.create(encoderBytes, { executionProviders: ["wasm"] });
  const decoder = await ort.InferenceSession.create(decoderBytes, { executionProviders: ["wasm"] });
  const tokenizer = JSON.parse(new TextDecoder().decode(tokenizerBytes)) as TokenizerFile;
  const text = tokenReader(tokenizer);
  const piecesOf = pieceSplitter(tokenizer);
  const endsWord = wordEnder(tokenizer);
  let favour: { names: string; words: Favour } | null = null;
  const favourFor = (names: readonly string[]): Favour => {
    const key = names.join("\n");
    if (favour?.names !== key) favour = { names: key, words: { words: wordTree(favouredWords(names), piecesOf), endsWord } };
    return favour.words;
  };

  const runtime: Runtime = {
    float: (data, dims) => new ort.Tensor("float32", data, dims) as Tensor,
    ints: (data, dims) => new ort.Tensor("int64", BigInt64Array.from(data, BigInt), dims) as Tensor,
    flag: (value) => new ort.Tensor("bool", [value], [1]) as Tensor,
    encode: (feeds) => encoder.run(feeds as Record<string, ort.Tensor>),
    decode: (feeds) => decoder.run(feeds as Record<string, ort.Tensor>),
  };
  return async (samples, names) => withoutLoops(text(await readTokens(runtime, samples, names ? favourFor(names) : undefined)));
}

let reading: ReturnType<typeof load> | null = null;

self.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === "load") {
    try {
      reading ??= load();
      await reading;
      post({ type: "ready" });
    } catch (thrown) {
      reading = null;
      post({ type: "failed", message: thrown instanceof Error ? thrown.message : String(thrown) });
    }
    return;
  }
  try {
    if (!reading) throw new Error("The speech files are not loaded.");
    post({ type: "heard", id: data.id, text: await (await reading)(data.samples, data.names) });
  } catch {
    post({ type: "heard", id: data.id, text: null });
  }
};
