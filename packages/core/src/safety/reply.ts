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
  const comfort = medical ? "safety.comfort.medical" : danger.kind === "self_harm" ? (danger.aboutSomeoneElse ? "safety.comfort.someone" : "safety.comfort.self") : overdose ? "safety.comfort.overdose" : "safety.comfort.harmed";

  const calls: string[] = [];
  if (medical) {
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

  const text = [t(comfort), calls.map((line) => `- ${line}`).join("\n"), after.join(" ")].join("\n\n");
  return { text, speech: digitByDigit(speakable(text)) };
}

/** "14416" is said "1 4 4 1 6", not "fourteen thousand". */
export function digitByDigit(text: string): string {
  return text.replace(/\d[\d ]*\d/g, (number) => [...number.replace(/ /g, "")].join(" "));
}
