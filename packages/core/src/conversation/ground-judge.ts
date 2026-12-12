import { answerClarification, clarificationFrom } from "./clarify";
import { groundIntent, type Grounding, type GroundingEnv } from "./grounding";
import type { HouseholdIntent } from "./intent";

/**
 * HomeTalk's grounding with the household's model deciding "which one" (plan
 * "AI for every decision", phase 3, T1). The rules ground the turn as before;
 * where they would ask "Which person did you mean — Asmi or Manan?" or "Which
 * one do you mean — …?", the model first picks among those same candidates,
 * from what was said and the conversation so far. Its pick goes through the
 * very path a person's tap on that question takes (`answerClarification`)
 * and is grounded again, so every check after it runs unchanged.
 *
 * What stays: the pick is only ever one of the candidates the rules offered;
 * the reply says what it took ("I took it as …"), so a wrong pick is one
 * correction away; consent, permissions and the executor run as before; with
 * no model, a refusal, "none" or an unsure answer, the question is asked.
 * Only the rules' candidates' labels and what was said go to the model, and
 * the caller masks people's names first (`ReferentPicker`).
 */

/**
 * The model's pick among the rules' candidates: an index into `candidates`,
 * or null to ask. Supplied by the turn, which masks names and holds the key.
 */
export type ReferentPicker = (input: { utterance: string; question: string; candidates: readonly string[] }) => Promise<number | null>;

/** Grounding questions the model may settle: who, and which of named records. A day or a time is still asked. */
const PICKABLE = new Set(["member", "referent", "item"]);

/** How many candidates are shown. */
const SHOWN = 8;

export async function groundWithPicker(intent: HouseholdIntent, env: GroundingEnv, pick?: ReferentPicker | null): Promise<Grounding> {
  const first = await groundIntent(intent, env);
  if (!pick || first.kind !== "clarify" || !PICKABLE.has(first.awaiting) || first.candidates.length === 0) return first;
  const shown = first.candidates.slice(0, SHOWN);
  const index = await pick({ utterance: intent.utterance, question: first.question, candidates: shown.map((candidate) => candidate.label) }).catch(() => null);
  const choice = index !== null && Number.isInteger(index) ? shown[index] : undefined;
  if (!choice) return first;
  const pending = clarificationFrom({ intent: first.intent, question: first.question, utterance: intent.utterance, previous: null });
  const answered = answerClarification(pending, choice.label, { actorMemberId: intent.actorMemberId, channel: intent.channel });
  if (!answered) return first;
  const second = await groundIntent({ ...answered, utterance: intent.utterance, understanding: intent.understanding }, env);
  if (second.kind !== "grounded") return first;
  return { ...second, intent: { ...second.intent, parameters: { ...second.intent.parameters, judgedChoice: choice.label } } };
}
