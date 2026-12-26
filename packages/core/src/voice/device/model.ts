/**
 * The speech model a browser without a working recogniser of its own runs on
 * the device (04-045): Moonshine base, English, MIT licence, 8-bit.
 *
 * It is fetched from its public home on Hugging Face, pinned to one revision
 * and checked against these hashes before it is used, so nothing but the
 * files tested here can ever run. Nothing a person says goes there: the
 * request asks for a public file, and the audio never leaves the browser.
 */
const REVISION = "b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad";
const HOME = `https://huggingface.co/onnx-community/moonshine-base-ONNX/resolve/${REVISION}`;

export type ModelFile = { url: string; bytes: number; sha256: string };

export const SPEECH_MODEL = {
  encoder: { url: `${HOME}/onnx/encoder_model_quantized.onnx`, bytes: 20_513_063, sha256: "1dd9ab0a7f987113d30affcba5a068d11c8f90fa0223caa3e491ade431ad9751" },
  decoder: { url: `${HOME}/onnx/decoder_model_merged_quantized.onnx`, bytes: 42_498_870, sha256: "cc9f3cd6698a369c6008b41aa60aa3fb3322e7f03c9bdf19d8e6b7200afca4f3" },
  tokenizer: { url: `${HOME}/tokenizer.json`, bytes: 3_761_754, sha256: "7b913404bdd039af4756783218af4440bc07fb7d6d8258d677e34f95b3ec416f" },
} as const satisfies Record<string, ModelFile>;

export const SPEECH_MODEL_BYTES = Object.values(SPEECH_MODEL).reduce((sum, file) => sum + file.bytes, 0);

/** The browser's own store for the files: public, the same for everyone, and nothing of the household's. */
export const SPEECH_MODEL_CACHE = "wh-speech-model-1";

/** The model knows English only; every other language keeps the browser's recogniser or Chrome. */
export function deviceSpeechSpeaks(lang: string): boolean {
  return /^en\b/i.test(lang);
}

/** Whether the files are already on this device. False wherever that can't be told, so the person is asked. */
export async function speechModelStored(): Promise<boolean> {
  try {
    const cache = await caches.open(SPEECH_MODEL_CACHE);
    const found = await Promise.all(Object.values(SPEECH_MODEL).map((file) => cache.match(file.url)));
    return found.every(Boolean);
  } catch {
    return false;
  }
}
