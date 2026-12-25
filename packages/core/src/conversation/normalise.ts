/**
 * Hearing it right (HomeBrain 4.0 §3.1, story 14-024).
 *
 * People do not speak in the sentences rules are written for. Gemini Live
 * passed on, word for word, "Okay, so. Okay, who are the family members in
 * this household?" — and the roster rule, written for "who are the family
 * members?", never saw that question (the owner's report, 2026-10-18).
 *
 * So every utterance is cleaned into one canonical sentence before anything
 * reads it: spoken lead-ins ("okay, so", "um", "hey WonderHome"), polite
 * wrappers ("can you tell me…", "I want to know…"), a word said twice, and
 * "please / thanks" at the end. The rules, retrieval and the model read the
 * canonical sentence; the person's own words stay on the record and in the
 * chat.
 *
 * Conservative by construction:
 * - a sentence that is nothing but a lead-in ("okay", "yes, sure") comes
 *   back unchanged — it is a short reply, and the short-reply reader needs it;
 * - only what is at the very start or the very end is removed, never a word
 *   in the middle of the request;
 * - nothing that changes meaning ("not", "don't", names, amounts) is ever on
 *   a list here.
 *
 * Pure: the same words always clean the same way.
 */

import { unbrand } from "../brand/words";

export type Normalised = {
  /** The sentence the rules, retrieval and the model read. */
  canonical: string;
  /** What was taken off, in order, for the record and tests. */
  stripped: string[];
  /**
   * The person asked WonderHome to look again ("can you check the WonderHome
   * database and find out?"). Read by HomeBrain's deeper look (phase 2,
   * 14-026); on its own it changes nothing.
   */
  deeper: boolean;
};

/** Words that open a spoken sentence without meaning anything. */
const LEAD_INS = [
  "okay so",
  "ok so",
  "alright so",
  "all right so",
  "right so",
  "well so",
  "so",
  "okay",
  "ok",
  "okey",
  "alright",
  "all right",
  "um",
  "umm",
  "uh",
  "uhh",
  "er",
  "erm",
  "hmm",
  "hm",
  "well",
  "right",
  "yeah so",
  "hey",
  "hi",
  "hello",
  "listen",
  "look",
  "wonderhome",
  "wonder home",
  "hometalk",
  "home talk",
  "hey wonderhome",
  "hey wonder home",
  "pls",
  "plz",
  "kindly",
  "do the needful and",
  "hey hometalk",
];

/** Words that wrap a request without being part of it. Longest first. */
const WRAPPERS = [
  "can you please tell me",
  "could you please tell me",
  "can you tell me",
  "could you tell me",
  "would you tell me",
  "will you tell me",
  "please tell me",
  "tell me",
  "i want to know",
  "i would like to know",
  "i'd like to know",
  "i wanted to know",
  "do you know",
  "do you have any idea",
  "any idea",
];

/** "Can you check the WonderHome database and find out?" — the person asking to look again. */
const DEEPER =
  /^(?:but |so |then |and )?(?:you )?(?:(?:can|could|would|will) you |please )*(?:check|look(?: it up)?|search|go through|look through|look in|look into|dig into)(?: (?:in|into|through))? (?:the )?(?:wonder ?home|home ?talk|your|the|our)?\s*(?:database|records?|data|system|app|details)?(?:\s*(?:and|to) (?:find out|tell me|check|see|look))?(?: again)?$/i;

const PLANNING =
  /^(?:(?:i am|i'm|im|we are|we're|i was|we were)\s+(?:planning|thinking of planning|hoping to plan)(?:\s+(?:to have|to do|on|for))?|(?:i|we)\s+(?:want|would like|'d like|wanna)\s+to\s+plan|let'?s\s+plan|(?:i|we)\s+plan\s+to\s+have)\s+(?=\S)/i;

const TAIL = /(?<!\bnot)(?:[\s,]+(?:please|for me|thanks|thank you|now|right now))+$/i;

export function normaliseUtterance(spoken: string): Normalised {
  // Called by its saved name (Platform admin → Branding), it is still WonderHome to every rule below.
  const utterance = unbrand(spoken);
  const original = utterance.trim();
  const stripped: string[] = [];
  let text = original;

  // A word said twice in a row is said once ("can you can you", "the the").
  text = text.replace(/\b(\w+(?:\s+\w+)?)(?:\s+\1\b)+/gi, (match, words: string) => {
    stripped.push(match);
    return words;
  });

  // Lead-ins, as many as were said ("Okay, so. Okay, …"), with their punctuation.
  for (let guard = 0; guard < 6; guard += 1) {
    const lead = leadIn(text);
    if (!lead) break;
    stripped.push(lead.word);
    text = lead.rest;
  }

  const deeper = DEEPER.test(text.replace(/[?.!]+$/, "").trim());

  // A wrapper only goes when a question or request follows it.
  const lower = text.toLowerCase();
  for (const wrapper of WRAPPERS) {
    if (lower.startsWith(`${wrapper} `)) {
      const rest = text.slice(wrapper.length).replace(/^[\s,:]+/, "");
      if (rest.split(/\s+/).length >= 2) {
        stripped.push(wrapper);
        text = rest;
      }
      break;
    }
  }

  // "I am planning a movie night on Friday" is a plan, said as news: the
  // same request as "plan a movie night on Friday" (the owner's report,
  // 2026-10-18). Only a plan's own verbs, and only at the start.
  const plan = text.match(PLANNING);
  if (plan) {
    stripped.push(plan[0].trim());
    text = `Plan ${text.slice(plan[0].length)}`;
  }

  const tail = text.replace(/[?.!]+$/, "").match(TAIL);
  if (tail && tail.index !== undefined && tail.index > 0) {
    const ending = text.match(/[?.!]+$/)?.[0] ?? "";
    stripped.push(tail[0].trim());
    text = `${text.replace(/[?.!]+$/, "").slice(0, tail.index)}${ending}`;
  }

  text = everyday(text);
  text = text.replace(/\s{2,}/g, " ").trim();
  // Nothing left but what was stripped: it was a short reply ("okay"), kept as said.
  if (!/[a-z0-9]/i.test(text)) return { canonical: original, stripped: [], deeper: false };
  // A sentence whose start was taken off begins with a capital again; one
  // that only lost a repeated word keeps the case it was said in.
  const startChanged = !original.toLowerCase().startsWith(text.toLowerCase().slice(0, Math.min(text.length, 12)));
  return { canonical: startChanged ? capitalise(text) : text, stripped, deeper };
}

function leadIn(text: string): { word: string; rest: string } | null {
  const lower = text.toLowerCase();
  // Longest first, so "okay so" goes before "okay"; the words of a lead-in
  // may be said with a comma between them ("Okay, so.").
  for (const word of [...LEAD_INS].sort((a, b) => b.length - a.length)) {
    const said = lower.match(new RegExp(`^${word.split(" ").join("[\\s,]+")}`));
    if (!said) continue;
    const after = text.slice(said[0].length);
    // A whole word, followed by punctuation or a space — "so" is not the start of "soup".
    const boundary = after.match(/^(?:[\s]*[,.!;:\-–—]+[\s]*|\s+)/);
    if (!boundary) continue;
    const rest = after.slice(boundary[0].length);
    if (!/[a-z0-9]/i.test(rest)) return null;
    // "So" and "right" and "well" can start a real sentence ("right now…", "well water"):
    // only strip them when a comma or full stop says they were filler, or a question follows.
    if (["so", "right", "well", "look", "listen"].includes(word) && !/[,.!;:\-–—]/.test(boundary[0]) && !startsQuestion(rest)) continue;
    return { word, rest };
  }
  return null;
}

const QUESTION_START = /^(?:who|what|when|where|which|why|how|is|are|do|does|did|can|could|will|would|should|shall|have|has|tell|list|show|add|remind|plan|put|buy|get|book|pay|order|set|make|remember|schedule|cancel|remove|i|we|my|our)\b/i;

function startsQuestion(text: string): boolean {
  return QUESTION_START.test(text.trim());
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Words about the past: "kal" then means yesterday, and is left for the reader. */
const PAST = /\b(?:paid|tha|thi|gaya|gayi|gaye|kiya|kiye|liya|diya|was|were|did|went|bought|yesterday|ago|last)\b/i;

/**
 * Everyday shorthand and Hinglish said the plain way (2026-11-20, the owner's
 * "understanding human language"): "kal subah 8 baje" is "tomorrow morning 8
 * o'clock", "milk khatam ho gaya" is "we're out of milk", "tmrw" is
 * "tomorrow". Only words with one meaning in a request; "kal" with a word
 * about the past is left alone (it is yesterday then).
 */
function everyday(text: string): string {
  let said = misspelt(text)
    .replace(/^aur\s+(?=\S)/i, "")
    .replace(/\b(?:tmrw|tmr|tomorow|tommorow|tommorrow)\b/gi, "tomorrow")
    .replace(/\babt\b/gi, "about")
    .replace(/\b(\d{1,2}(?:[:.]\d{2})?)\s*baje\b/gi, "$1 o'clock")
    .replace(/\bsaade (\d{1,2})\b/gi, "half past $1")
    .replace(/\bparso\b/gi, "day after tomorrow")
    .replace(/\baaj raat\b/gi, "tonight")
    .replace(/\baaj (?:shaam|sham)\b/gi, "this evening")
    .replace(/\baaj subah\b/gi, "this morning")
    .replace(/\baaj\b/gi, "today");
  if (!PAST.test(said)) {
    said = said
      .replace(/\bkal subah\b/gi, "tomorrow morning")
      .replace(/\bkal (?:shaam|sham)\b/gi, "tomorrow evening")
      .replace(/\bkal raat\b/gi, "tomorrow night")
      .replace(/\bkal (?:dopahar|dopehar)\b/gi, "tomorrow afternoon")
      .replace(/\bkal\b/gi, "tomorrow");
  }
  said = said.replace(/\bek (packet|kg|kilo|litre|liter|bottle|dozen|box|bunch|pack)\b/gi, "1 $1");
  // "Doodh khatam ho gaya hai, list mein daal do": one thing for the list, not two (paid run, 2026-12-25, HT-04).
  const list = "(?:shopping |grocery |kirana )?list";
  const put = new RegExp(`^(.+?)(?:\\s+(?:khatam|khattam|khtm)(?:\\s+(?:ho|gaya|gayi|gaye|gya|hai|raha|rahi))*)?[,.\\s]+(?:(?:use|usko|ise|isko|toh?)\\s+)?${list}\\s+(?:mein|me|main|mai|pe|par)\\s+(?:bhi\\s+)?(?:daal|dal|add|likh|rakh)\\s*(?:karo|kar do|kardo|do|dena|kar dena|lo|dijiye)?$`, "i").exec(said.replace(/[.!]+$/, ""));
  if (put) return `Add ${put[1]} to the shopping list`;
  const off = new RegExp(`^(.+?)\\s+(?:ko\\s+)?${list}\\s+(?:se|mein se|me se)\\s+(?:hata|nikal|nikaal|delete|remove)\\s*(?:karo|kar do|kardo|do|dena|kar dena|dijiye)?$`, "i").exec(said.replace(/[.!]+$/, ""));
  if (off) return `Remove ${off[1]} from the shopping list`;
  const out = /^(.+?)\s+(?:khatam|khattam|khtm|over)\s+(?:ho\s+)?(?:gaya|gayi|gaye|gya|hai|ho gaya|ho gayi)(?:\s+hai)?$/i.exec(said.replace(/[.!]+$/, ""));
  if (out) return `We're out of ${out[1]}`;
  const add = /^(.+?)\s+(?:add|daal|dal)\s*(?:karo|kar do|kardo|do|dena|kar dena)$/i.exec(said.replace(/[.!]+$/, ""));
  if (add) return `Add ${add[1]}`;
  const broken = /^(?:the\s+|my\s+|our\s+)?(.+?)\s+(?:kharab (?:hai|ho gaya|ho gayi)|kaam nahi kar raha(?: hai)?|nahi chal raha(?: hai)?)$/i.exec(said.replace(/[.!]+$/, ""));
  if (broken) return `The ${broken[1]} is not working`;
  return said;
}

const HEARD_AS_HOUR: Record<string, string> = { won: "1", to: "2", too: "2", fore: "4", for: "4", ate: "8" };

/**
 * Typing and hearing slips that can only be one thing where they stand (paid run, 2026-12-25, HT-16 and VO-01):
 * "reminde me tmrw 2 by vegitables at half 5 evning", "remind me to by milk at ate pm". "By" is "buy" only between "to"
 * and a thing, never before a time ("to be done by 5", "by Monday"); "ate" is 8 only between "at" and am, pm or o'clock.
 */
function misspelt(text: string): string {
  return text
    .replace(/\b(?:reminde|remaind|remimd|remnd|rmind)\b/gi, "remind")
    .replace(/\b(?:evning|evenning|eveing|evng)\b/gi, "evening")
    .replace(/\b(?:mornig|mornin|moring|mrng)\b/gi, "morning")
    .replace(/\b(?:afternon|aftrnoon|aftenoon)\b/gi, "afternoon")
    .replace(/\bveg[ie]t[ai]bles?\b/gi, (word) => (/s$/i.test(word) ? "vegetables" : "vegetable"))
    .replace(/\b(remind (?:me|us)(?: (?:today|tonight|tomorrow|tmrw|tmr|later))?|need|want|have|forget) (?:to|2|too) (?:by|bye|bui) (?!(?:\d|noon|midday|midnight|then|now|mon|tue|wed|thu|fri|sat|sun|today|tonight|tomorrow|the end|half|quarter)\w*\b)(?=[a-z])/gi, "$1 to buy ")
    .replace(/\bat (won|to|too|fore|for|ate)(?=\s?(?:[ap]\.?m\b|o'?\s?clock\b))/gi, (_, hour: string) => `at ${HEARD_AS_HOUR[hour.toLowerCase()]}`)
    // "At half 5" is half past five, as it is said in India and Britain.
    .replace(/\bat half (\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?=\s*(?:$|[,.?!]|[ap]\.?m\b|in the\b|this\b|today\b|tonight\b|tomorrow\b|tmrw\b|morning\b|afternoon\b|evening\b))/gi, "at half past $1");
}
