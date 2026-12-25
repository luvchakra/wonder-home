import type { PartialDraft } from "../ai/partial-draft";
import { validateAnswer, type ValidationContext } from "./validate";

/**
 * Showing an answer as it is written, without ever showing a word nobody
 * checked (14-057).
 *
 * A model's draft is read a finished sentence or line at a time. Everything
 * finished so far is put through the same `validateAnswer` the whole draft
 * goes through, against the facts the draft has already said it rests on; the
 * first sentence that fails ends the stream for good. The whole draft is still
 * validated afterwards, and whatever that decides — this draft, a second one,
 * the facts themselves — is the reply and replaces what was shown.
 */

/** The part of a text that is finished: up to its last whole sentence or line, never inside bold or a link. */
export function finishedPart(text: string): string {
  let end = 0;
  for (const match of text.matchAll(/\n+|[.?!]["”')]?(?=\s)/g)) {
    const upTo = match.index + match[0].length;
    if (isWhole(text.slice(0, upTo))) end = upTo;
  }
  return text.slice(0, end).trimEnd();
}

function isWhole(text: string): boolean {
  if ((text.match(/\*\*/g)?.length ?? 0) % 2 !== 0) return false;
  // "[Bills](/bills" and "[Bills]" are links still being written.
  return !/\[[^\]]*$|\[[^\]]*\]\([^)]*$/.test(text);
}

/**
 * Listens to a draft and passes on what may be shown: the reply so far, whole
 * sentences only, each time there is more of it.
 */
export function checkedWords(input: {
  validation: ValidationContext;
  /** Whether an answer resting on these facts could be the reply at all (`turn.ts`: not one that is unfounded). */
  mayAnswer: (usedFacts: readonly string[]) => boolean;
  show: (text: string) => void;
}): (draft: PartialDraft) => void {
  let shown = "";
  let stopped = false;
  return (draft) => {
    if (stopped) return;
    // A question back, or "not on record", is WonderHome's to word: only an answer is shown as it comes.
    if (draft.mode !== "answer" || !input.mayAnswer(draft.usedFacts)) {
      stopped = true;
      return;
    }
    const text = finishedPart(draft.text);
    if (text.length <= shown.length) return;
    if (!validateAnswer({ text, usedFacts: draft.usedFacts }, input.validation).ok) {
      stopped = true;
      return;
    }
    shown = text;
    input.show(text);
  };
}

/**
 * Words held until the turn knows they answer it. HomeBrain starts on a
 * question while the request is still being understood (14-056); only once the
 * turn has settled that it is a question may what it says be shown.
 */
export type HeldWords = { say: (text: string) => void; open: () => void; close: () => void; firstShownAt: () => number | null };

export function heldWords(show: ((text: string) => void) | null | undefined): HeldWords {
  let state: "held" | "open" | "closed" = "held";
  let latest: string | null = null;
  let firstShownAt: number | null = null;
  const pass = (text: string) => {
    if (!show) return;
    firstShownAt ??= Date.now();
    show(text);
  };
  return {
    say(text) {
      latest = text;
      if (state === "open") pass(text);
    },
    open() {
      if (state !== "held") return;
      state = "open";
      if (latest !== null) pass(latest);
    },
    close() {
      state = "closed";
    },
    firstShownAt: () => firstShownAt,
  };
}
