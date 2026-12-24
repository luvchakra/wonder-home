/**
 * An answer read while it is still being written (14-057).
 *
 * The model writes `{"usedFacts": [...], "mode": "...", "answer": "...", "grounded": ...}`
 * in that order (`AnswerOutputSchema`). Once the first fields are whole, the
 * answer's text so far can be read out of the unfinished JSON. Nothing here
 * decides whether any of it may be shown: `homebrain/reply-stream.ts` does.
 */
export type PartialDraft = { text: string; mode: "answer" | "clarify" | "unknown"; usedFacts: string[] };

const HEAD = /^\s*\{\s*"usedFacts"\s*:\s*(\[(?:\s*"[^"\\]*"\s*,?)*\s*\])\s*,\s*"mode"\s*:\s*"(answer|clarify|unknown)"\s*,\s*"answer"\s*:\s*"/;

/** Fact ids as they were sent ("F3"), from however the model wrote them ("[f3]"). */
export function factIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim().replace(/^\[|\]$/g, "").toUpperCase()).filter((id) => /^F\d+$/.test(id)))];
}

/** An answer's text with no space left before a line's end, whole or still being written. */
export function tidyAnswer(text: string): string {
  return text.replace(/\s+\n/g, "\n").trim();
}

/** The draft so far, or null until its facts and mode are known, or when it is not in the order asked for. */
export function partialDraft(written: string): PartialDraft | null {
  const head = written.match(HEAD);
  if (!head) return null;
  let ids: unknown;
  try {
    ids = JSON.parse(head[1]!);
  } catch {
    return null;
  }
  if (!isStrings(ids)) return null;
  const text = openString(written.slice(head[0].length));
  return text === null ? null : { text: tidyAnswer(text), mode: head[2] as PartialDraft["mode"], usedFacts: factIds(ids) };
}

/** A JSON string whose closing quote may not have come yet: everything before an escape cut in half. */
function openString(rest: string): string | null {
  const body = rest.match(/^(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*/)![0];
  // Half of an emoji's pair is held until the other half is here.
  const whole = body.replace(/\\u[dD][89abAB][0-9a-fA-F]{2}$/, "");
  try {
    return JSON.parse(`"${whole}"`) as string;
  } catch {
    return null;
  }
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}
