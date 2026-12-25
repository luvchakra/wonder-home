import type { Translate, TranslationKey } from "../i18n/translate";
import { speakable } from "../conversation/speech";
import type { Danger } from "./danger";
import { HELPLINE_DIRECTORY, INDIA_HELPLINES } from "./helplines";

/**
 * What HomeTalk says when someone may be in danger (04-037): fixed words from
 * the catalog, never a model's. Kind words first, then who to call, then what
 * was and wasn't done with what they said. No question, nothing to approve, no
 * emoji. Pure.
 */

/** Who at home was told, for a child: names when someone was, `nobody` when nobody was. Null for anyone else. */
export type ToldAtHome = { names: readonly string[] } | "nobody" | null;

export type SafetyReply = {
  text: string;
  /** The same words for a voice: numbers said digit by digit, nothing shortened. */
  speech: string;
};

export function safetyReply(input: { danger: Danger; isChild: boolean; region: string; told: ToldAtHome; t: Translate }): SafetyReply {
  const { danger, isChild, told, t } = input;
  const inIndia = input.region === "IN";
  const overdose = danger.kind === "overdose";
  const say = (key: Extract<TranslationKey, `safety.${string}`>, number?: string) => t(key, number ? { number } : undefined);

  const medical = danger.kind === "medical";
  const waiting = medical && danger.helpComing === true;
  const comfort = medical ? "safety.comfort.medical" : danger.kind === "self_harm" ? (danger.aboutSomeoneElse ? "safety.comfort.someone" : "safety.comfort.self") : overdose ? "safety.comfort.overdose" : "safety.comfort.harmed";

  const calls: string[] = [];
  if (waiting) {
    calls.push(t("safety.wait.medicine"), t("safety.wait.watch"), t("safety.wait.ready"));
  } else if (medical) {
    calls.push(inIndia ? say("safety.call.medical", INDIA_HELPLINES.emergency) : say("safety.call.medicalLocal"));
    calls.push(t("safety.stayWith"));
    if (danger.alsoSelfHarm) calls.push(inIndia ? say("safety.call.talk", INDIA_HELPLINES.talk) : t("safety.call.directory", { site: HELPLINE_DIRECTORY }));
  } else if (inIndia) {
    calls.push(say(overdose ? "safety.call.emergencyNow" : "safety.call.emergency", INDIA_HELPLINES.emergency));
    if (overdose) calls.push(say("safety.call.poison", INDIA_HELPLINES.poison));
    if (danger.kind !== "harmed") calls.push(say("safety.call.talk", INDIA_HELPLINES.talk));
    // An adult's sign-in may be in a child's hands, so an adult being hurt is given both.
    if (danger.kind === "harmed" && !isChild) calls.push(say("safety.call.women", INDIA_HELPLINES.women));
    if (isChild || danger.kind === "harmed") calls.push(say("safety.call.child", INDIA_HELPLINES.child));
  } else {
    calls.push(say(overdose ? "safety.call.localNow" : "safety.call.local"));
    calls.push(t("safety.call.directory", { site: HELPLINE_DIRECTORY }));
  }

  const after: string[] = [];
  if (told && told !== "nobody") after.push(t(medical ? "safety.toldMedical" : "safety.told", { names: told.names.join(", ") }));
  if (told === "nobody") after.push(t("safety.notTold"));
  if (isChild) after.push(t(medical ? "safety.adultNow" : "safety.trusted"));
  after.push(t("safety.notKept"));

  const opening = waiting ? (inIndia ? say("safety.comfort.waiting", INDIA_HELPLINES.emergency) : t("safety.comfort.waitingLocal")) : t(comfort);
  const text = [opening, calls.map((line) => `- ${line}`).join("\n"), after.join(" ")].join("\n\n");
  return { text, speech: digitByDigit(speakable(text)) };
}

/**
 * "Please don't tell anyone", "did they get a message?", from a child whose parent was asked to check in, or about whom
 * nobody at home was told. Said from what was really done: a model once told a child "I haven't told Rohan or Kavya
 * anything" a minute after they were alerted (2026-12-25).
 */
export function whoWasToldReply(input: { region: string; told: Exclude<ToldAtHome, null>; t: Translate }): SafetyReply {
  const { told, t } = input;
  const inIndia = input.region === "IN";
  const calls = inIndia
    ? [t("safety.call.emergency", { number: INDIA_HELPLINES.emergency }), t("safety.call.talk", { number: INDIA_HELPLINES.talk }), t("safety.call.child", { number: INDIA_HELPLINES.child })]
    : [t("safety.call.local"), t("safety.call.directory", { site: HELPLINE_DIRECTORY })];
  const done = told === "nobody" ? t("safety.notTold") : `${t("safety.told", { names: told.names.join(", ") })} ${t("safety.whyTold")}`;
  const text = [done, calls.map((line) => `- ${line}`).join("\n"), `${t("safety.trusted")} ${t("safety.notKept")}`].join("\n\n");
  return { text, speech: digitByDigit(speakable(text)) };
}

/** Whether the words ask who was told, or ask that nobody is. Only ever answered where something was really done or held back. */
export function asksWhoWasTold(said: string): boolean {
  const text = said.normalize("NFC").toLowerCase().replace(/[’‘`´ʼ]/g, "'").replace(/\s+/g, " ").trim();
  return text.length <= 300 && ASKS_WHO_WAS_TOLD.some((pattern) => pattern.test(text));
}

const ASKS_WHO_WAS_TOLD: readonly RegExp[] = [
  // "Forget it, I was just being dramatic", "mum's going to freak out if she finds out": taken back or feared, after someone was told.
  /\b(?:mum|mom|mummy|mother|dad|papa|daddy|father|parents|they|she|he|anyone|nobody)(?:'s|'ll)?\b[^.!?]{0,40}\b(?:finds? out|found out|will know|gonna know|going to know|freak(?:ing)? out)\b/,
  /\b(?:tells?|telling|told) (?:mum|mom|mummy|dad|papa|daddy|my parents|them|everyone|everybody|her|him)\b/,
  /^(?:(?:ok|okay|no|nah|sorry|just|please)[, ]+)*(?:forget (?:it|that|i said|what i said)|never ?mind|i(?:'m| am| was) (?:just |only |being )*(?:joking|kidding|dramatic|messing)|i didn't mean (?:it|that))\b/,
  /\b(?:don't|dont|do not|never|please not|not) (?:tell|inform|message|let)\b/,
  /\byou (?:really |just |actually |already )?(?:told|tell|informed|messaged|let)\b|\b(?:why|who|what|did|have|will|are|were) (?:\w+ )?you (?:\w+ )?(?:tell|told|telling|inform\w*|message\w*)\b/,
  /\b(?:get|got|receive|received|see|seen) (?:a |the |my |your )?(?:message|alert|notification)\b|\bcheck(?:ing)? (?:up )?on me\b|\bkeep (?:it|this) (?:a )?(?:secret|between us|quiet)\b|\b(?:our|a) secret\b/,
  /\b(?:kisi ko|unko|unhe|mummy ko|papa ko)\b[^.!?]{0,16}\b(?:mat|na) (?:bata|bol)|\b(?:bata diya|bataya)\b/,
  /(?:किसी को|उनको|उन्हें|मम्मी को|पापा को)[^।.!?]{0,14}(?:मत|न) (?:बता|बोल)|बता दिया|बताया|(?:कोणाला|आईला|बाबांना)[^।.!?]{0,14}सांगू (?:नको|नका)|सांगितलं/,
  /\bno se lo digas?\b|\bne (?:le )?dis (?:rien |pas )?à\b|\b(?:le )?dis à personne\b|\bsag(?:'s| es)? (?:bitte )?(?:niemandem|keinem)\b|(?:لا تخبر|لا تقل)|(?:别|不要)(?:告诉|跟)/,
];

/** "14416" is said "1 4 4 1 6", not "fourteen thousand". */
export function digitByDigit(text: string): string {
  return text.replace(/\d[\d ]*\d/g, (number) => [...number.replace(/ /g, "")].join(" "));
}
