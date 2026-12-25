import type { Judge } from "../judge";

/**
 * Whether a sender's email domain is the own mail of a school or a payee the
 * household already has on record, with the household's model first (plan
 * "AI for every decision", phase 2, S1). Only asked of an outside sender at a
 * domain of its own (never a webmail one) when no exact address on record
 * matched; the caller (`homesend/sender-pretrust.ts`) keeps every other rule.
 *
 * What stays: a pick is only ever a school or payee the records name, at a
 * stricter bar (0.9); a brand-new sender nobody's records know is still asked
 * "Trust this sender?" once (guard G9); its content stays untrusted and the
 * scam check still runs. "none" from the model means asking, even where the
 * name rule would have trusted. Null: the name rule decides.
 */

/** How many names on record the model is shown. */
const SHOWN = 16;

export type SenderNames = { schoolNames: readonly string[]; payeeNames: readonly string[] };

export async function judgeSenderDomain(address: string, names: SenderNames, judge: Judge | null): Promise<"school" | "payee" | "none" | null> {
  if (!judge) return null;
  const at = address.lastIndexOf("@");
  const domain = at > 0 ? address.slice(at + 1).toLowerCase() : "";
  if (!domain) return null;
  const known = [
    ...names.schoolNames.map((name) => ({ name, basis: "school" as const })),
    ...names.payeeNames.map((name) => ({ name, basis: "payee" as const })),
  ].slice(0, SHOWN);
  if (known.length === 0) return null;
  const pick = await judge
    .pick({
      decision: "homesend.sender_known",
      ask: "An email arrived from this address. Is its domain plainly the official mail of one of these schools or companies the family already deals with? A lookalike, a reseller, a payment link site or any other organisation is none. When in doubt, answer none: the family will simply be asked.",
      subject: JSON.stringify({ address, domain }),
      candidates: known.map((entry, index) => ({ label: `C${index + 1}`, facts: JSON.stringify({ name: entry.name, is: entry.basis === "school" ? "a child's school" : "a payee on the family's bills" }) })),
      allowNone: true,
      minConfidence: 0.9,
    })
    .catch(() => null);
  if (!pick) return null;
  if (pick.pick === "none") return "none";
  return known[Number(pick.pick.slice(1)) - 1]?.basis ?? null;
}
