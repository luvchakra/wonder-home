import type { FocusEntity } from "./references";

/**
 * "This", said on arriving from a screen (2026-12-23): somebody looking at a
 * bill opens HomeTalk and says "remind me about this tomorrow". HomeTalk is
 * the one door on every screen (principle 13), so it has to know which record
 * was open when it was opened.
 *
 * The browser sends only the path it came from. Which record that is, and
 * what it is called, is read by the server through the person's own session,
 * so a path can never name something this person may not see. The name then
 * stands in for "this" before anyone reads the sentence, so the rules, the
 * model, grounding and HomeBrain all read the same thing. What the person
 * typed stays on the record as they typed it.
 */

export type ScreenRecordKind = "bill" | "event" | "consumable" | "recipe";
export type ScreenRecordRef = { kind: ScreenRecordKind; id: string };
export type ScreenRecord = ScreenRecordRef & { label: string; /** The day it is on or due (YYYY-MM-DD), when it has one. */ date: string | null };

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const RECORD_PATHS: readonly { kind: ScreenRecordKind; path: RegExp }[] = [
  { kind: "bill", path: new RegExp(`^/bills/(${ID})$`, "i") },
  { kind: "event", path: new RegExp(`^/calendar/events/(${ID})$`, "i") },
  { kind: "consumable", path: new RegExp(`^/groceries/(${ID})$`, "i") },
  { kind: "recipe", path: /^\/meals\/recipes\/([a-z0-9][a-z0-9-]{0,99})$/i },
];

/** The record a path opens, or null for a list, a form or anything else. */
export function recordOnPath(path: string): ScreenRecordRef | null {
  const bare = path.split(/[?#]/)[0]!;
  for (const { kind, path: pattern } of RECORD_PATHS) {
    const id = pattern.exec(bare)?.[1];
    if (id && !(kind === "recipe" && id === "mine")) return { kind, id };
  }
  return null;
}

/** Longest name put into a sentence; a longer one is a description, not a name. */
const MAX_LABEL = 80;

/**
 * A record's name, safe to stand inside a sentence, or null. Event titles can
 * come from a calendar someone else runs, so a name may not carry a second
 * sentence or a second line into what the person said.
 */
export function sayableLabel(name: string): string | null {
  const label = name.replace(/\s+/g, " ").trim();
  if (!label || label.length > MAX_LABEL || /[\r\n]/.test(name.trim())) return null;
  return /[.!?;:]\s+\S/.test(label) ? null : label.replace(/[.!?;:,]+$/, "");
}

const ALREADY_A_BILL = /\b(?:bills?|rent|fees?|emi|premium|insurance|loan|subscription|tax)\b/i;

/** What the record is called inside a sentence: "the Electricity bill", "Asmi's birthday party". */
export function recordPhrase(record: Pick<ScreenRecord, "kind" | "label">): string {
  if (record.kind !== "bill") return record.label;
  return `the ${record.label.replace(/^the\s+/i, "")}${ALREADY_A_BILL.test(record.label) ? "" : " bill"}`;
}

/** "This bill", "this one": a pointer with its own noun, which must fit what is open. */
const NOUNS: Record<ScreenRecordKind, string> = {
  bill: "one|bill|payment",
  event: "one|event|appointment|plan|party|trip",
  consumable: "one|item|thing",
  recipe: "one|recipe|dish|meal",
};
/** What may follow a bare "this" that points at something; "this weekend", "this Friday" and "this month" never match. */
const AFTER_THIS =
  "(?=\\s*(?:[?.!,]|$)|\\s+(?:is|was|due|to|for|on|at|as|with|by|before|after|again|today|tonight|tomorrow|next|the|from|paid|off|cost|clash(?:es)?|instead|in|last|and|please|happen(?:ing|s)?|every)\\b)";

/** The pointer in a sentence, or null when it points at nothing on the screen. */
function pointerIn(utterance: string, kind: ScreenRecordKind): RegExpExecArray | null {
  return new RegExp(`\\bthis\\s+(?:${NOUNS[kind]})\\b`, "i").exec(utterance) ?? new RegExp(`\\bthis\\b${AFTER_THIS}`, "i").exec(utterance);
}

/**
 * "This" in the other languages WonderHome speaks, Hindi in either script.
 * Their grammar changes the word around it, so the name is added beside the
 * sentence and not put in its place. "This week" and its like are days, and
 * "this" before any other noun may be something else, so only words that
 * stand on their own are here, with the record's own nouns.
 */
const THIS_ELSEWHERE: readonly RegExp[] = [
  /\b(?:iske|iska|iski|isko|ise)\b|\b(?:is|yeh|ye)\s+(?:bill|event|recipe)\b|\b(?:yeh|ye)\b(?=\s+(?:kab|kitna|kitne|kya)\b)/i,
  /(?:इसके|इसका|इसकी|इसको|इसे|इस\s+(?:बिल|कार्यक्रम|रेसिपी)|याच्या|याची|याचा|हे\s+बिल|या\s+बिला)/u,
  /\besto\b|\besta\s+(?:factura|receta|cita)\b|\beste\s+(?:recibo|evento|producto|plato)\b/i,
  /\b(?:ceci|cela)\b|\bcette\s+(?:facture|recette)\b|\bcet\s+(?:événement|article)(?![\p{L}])/iu,
  /\bdas\b(?=\s*(?:[?.!]|$)|\s+(?:auf|morgen|heute|fällig))|\b(?:hieran|hierzu|daran)\b|\bdiese\s+rechnung\b|\bdieses\s+rezept\b|\bdiesen\s+termin\b/i,
  /(?:بهذا|هذا|هذه)(?=\s*(?:[؟.!،]|$)|\s+(?:غدًا|غدا|غداً|إلى|الفاتورة|الحدث|الوصفة))/u,
  /(?:这个|这件事|这张账单|这笔账单)(?!周|月|星期|礼拜|年)/u,
];

/** Whether the sentence points at what is on the screen, before anything is read. */
export function pointsAtRecord(utterance: string, ref: ScreenRecordRef): boolean {
  return pointerIn(utterance, ref.kind) !== null || THIS_ELSEWHERE.some((words) => words.test(utterance));
}

/** The sentence with its "this" said by name; unchanged when it points at nothing. */
export function withScreenRecord(utterance: string, record: ScreenRecord): string {
  const pointer = pointerIn(utterance, record.kind);
  const phrase = recordPhrase(record);
  if (!pointer) return pointsAtRecord(utterance, record) ? `${utterance} (${phrase})` : utterance;
  const said = pointer.index === 0 ? phrase.charAt(0).toUpperCase() + phrase.slice(1) : phrase;
  return `${utterance.slice(0, pointer.index)}${said}${utterance.slice(pointer.index + pointer[0].length)}`;
}

/** The open record as something "it" can point at, beside what the conversation was about. */
export function screenFocus(record: ScreenRecord, at: string): FocusEntity {
  // A recipe is a dish by name until it is planned, so it has no meal record to point at.
  return { entityType: record.kind === "recipe" ? "meal" : record.kind, entityId: record.kind === "recipe" ? null : record.id, label: record.label, source: "mention", at };
}
