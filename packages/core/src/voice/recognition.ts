/**
 * The browser's own speech recogniser, such as it is.
 *
 * `SpeechRecognition` is not a standard — it is a Chrome-era API the other
 * browsers picked up unevenly, with no TypeScript definitions in the DOM
 * lib — so the shape it is used through is written out here by hand rather
 * than pretended into existence with `any`. Only the members WonderHome
 * actually touches are declared; the rest of the API exists but nothing
 * here should grow to depend on it.
 *
 * This is the free fallback. A household with a speech provider configured
 * goes through `voice/capture.ts` and the server instead, which works the
 * same way in every browser.
 */

export type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string; confidence: number }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  /** The service has started hearing — what a live conversation waits for before saying "speak now". */
  onstart?: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

export type RecognitionConstructor = new () => RecognitionLike;

/**
 * Firefox on a computer has had a recogniser of its own since version 160. It
 * asks for a 141 MB download and then returns no words: checked on 162.0.2 with
 * clear speech, with and without WonderHome's code, and on the owner's own
 * computer (2026-12-26). Nobody is asked to download that for nothing: dictation
 * there uses WonderHome's own model on the device instead (`device/`), in
 * English, and says to use Chrome in other languages. Try a newer Firefox now
 * and then, and remove this once it returns words.
 */
export function listensWithoutWords(userAgent: string): boolean {
  return /\bFirefox\/\d/.test(userAgent);
}

/** Null where the browser has no recogniser that works, which the caller must handle. */
export function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined" || listensWithoutWords(window.navigator?.userAgent ?? "")) return null;
  const candidate = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return candidate.SpeechRecognition ?? candidate.webkitSpeechRecognition ?? null;
}
