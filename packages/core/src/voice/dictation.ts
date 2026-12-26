import type { RecognitionConstructor, RecognitionLike } from "./recognition";

/**
 * Speaking into the box with the browser's own recogniser (04-043).
 *
 * The words are shown as they are said, and Stop hands over what is on screen
 * at once. It used to ask only for the finished sentence: nothing showed while
 * the person spoke, Stop waited for the browser's servers, and when they
 * settled on nothing the attempt ended without a word (owner, 2026-12-26).
 *
 * The recogniser may still polish the sentence after Stop; that comes as
 * `onRevised`, for the caller to use only where nobody has touched the words.
 * An attempt always ends in exactly one of `onDone` or `onProblem`, unless it
 * is cancelled.
 */

/**
 * `no_service`: the browser's speech service could not be reached or does not
 * know the language, so tapping again here is unlikely to help.
 */
export type DictationProblem = "denied" | "failed" | "no_words" | "no_service";

/** After words, this long without another one ends the attempt: a pause to think, not a gap. */
export const QUIET_AFTER_WORDS_MS = 4000;
/** Nothing heard for this long since the microphone opened. */
export const NOTHING_HEARD_MS = 12_000;
/** Stop pressed before any word showed: how long the last sounds get to become words. */
export const LAST_WORDS_MS = 2500;
/** After the words were handed over, how long a polished version may still replace them. */
export const REVISE_MS = 5000;

export type Heard = { text: string; confidence: number };

type Results = ArrayLike<ArrayLike<{ transcript: string; confidence: number }>>;

const UNSURE = 0.5;

/** Chinese and Japanese put no space between stretches of speech. */
function separator(lang: string): string {
  return /^(zh|ja)\b/i.test(lang) ? "" : " ";
}

/**
 * Everything heard so far, settled or not, as one line.
 *
 * Chrome on Android repeats itself in a long listen: each result starts again
 * from the first word ("add", "add milk", "add milk and eggs"). A stretch that
 * begins with all that came before it therefore replaces it.
 */
export function heardSoFar(results: Results, lang: string): Heard {
  let text = "";
  const sure: number[] = [];
  for (let index = 0; index < results.length; index += 1) {
    const best = results[index]?.[0];
    const piece = best?.transcript?.trim();
    if (!best || !piece) continue;
    const repeats = text !== "" && `${piece.toLowerCase()} `.startsWith(`${text.toLowerCase()} `);
    text = text === "" || repeats ? piece : `${text}${separator(lang)}${piece}`;
    if (Number.isFinite(best.confidence) && best.confidence > 0) sure.push(best.confidence);
  }
  return { text, confidence: sure.length > 0 ? sure.reduce((sum, value) => sum + value, 0) / sure.length : UNSURE };
}

export type Dictation = {
  /** Enough: hand over what was said. */
  stop: () => void;
  /** Never mind: nothing is handed over, now or later. */
  cancel: () => void;
};

export function startDictation(input: {
  Recognition: RecognitionConstructor;
  lang: string;
  /** The microphone is open: from here, what is said is heard. */
  onReady: () => void;
  onWords: (text: string) => void;
  /** Stop was pressed before any word showed, and the last sounds are being read. */
  onSettling: () => void;
  onDone: (heard: Heard) => void;
  /** A better reading of words already handed over. */
  onRevised: (heard: Heard) => void;
  onProblem: (problem: DictationProblem) => void;
}): Dictation {
  const { lang } = input;
  let phase: "listening" | "settling" | "handed-over" | "over" = "listening";
  let heard: Heard = { text: "", confidence: UNSURE };
  let ready = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const recognition: RecognitionLike = new input.Recognition();
  recognition.lang = lang;
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  const wait = (ms: number, then: () => void) => {
    clearTimeout(timer);
    timer = setTimeout(then, ms);
  };

  /** Closes the microphone for good. */
  const close = () => {
    phase = "over";
    clearTimeout(timer);
    try {
      recognition.abort();
    } catch {
      // Already closed.
    }
  };

  const problem = (kind: DictationProblem) => {
    close();
    input.onProblem(kind);
  };

  const handOver = () => {
    phase = "handed-over";
    input.onDone(heard);
    wait(REVISE_MS, close);
  };

  const stop = () => {
    if (phase !== "listening") return;
    if (!ready) {
      // The microphone never opened: there are no last sounds to wait for.
      problem("failed");
      return;
    }
    if (heard.text) {
      handOver();
    } else {
      phase = "settling";
      input.onSettling();
      wait(LAST_WORDS_MS, () => problem("no_words"));
    }
    try {
      recognition.stop();
    } catch {
      // Never started; the wait above ends it.
    }
  };

  const opened = () => {
    if (ready || phase !== "listening") return;
    ready = true;
    input.onReady();
    wait(NOTHING_HEARD_MS, stop);
  };

  recognition.onstart = opened;

  recognition.onresult = (event) => {
    if (phase === "over") return;
    opened();
    const next = heardSoFar(event.results, lang);
    if (!next.text) return;
    const changed = next.text !== heard.text || next.confidence !== heard.confidence;
    heard = next;
    if (phase === "listening") {
      input.onWords(next.text);
      wait(QUIET_AFTER_WORDS_MS, stop);
    } else if (phase === "settling") {
      handOver();
    } else if (changed) {
      input.onRevised(next);
    }
  };

  recognition.onerror = (event) => {
    // Once the words are handed over, nothing that goes wrong is the person's concern.
    if (phase === "over" || phase === "handed-over") return;
    if (heard.text) {
      // The connection dropped mid-sentence: what was heard is still theirs.
      handOver();
      return;
    }
    if (event.error === "not-allowed" || event.error === "service-not-allowed") problem("denied");
    else if (event.error === "network" || event.error === "language-not-supported") problem("no_service");
    else problem(event.error === "no-speech" || event.error === "aborted" ? "no_words" : "failed");
  };

  // The browser may end a listen by itself, with or without words.
  recognition.onend = () => {
    if (phase === "handed-over") {
      phase = "over";
      clearTimeout(timer);
    } else if (phase !== "over") {
      if (heard.text) {
        handOver();
        close();
      } else {
        problem("no_words");
      }
    }
  };

  try {
    recognition.start();
  } catch {
    // Told once the caller holds the handle, as every other ending is.
    wait(0, () => problem("failed"));
  }

  return { stop, cancel: close };
}
