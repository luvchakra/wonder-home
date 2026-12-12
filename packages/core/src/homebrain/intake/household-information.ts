import type { Judge } from "../judge";

/**
 * Signs that pasted text is a web page, an advert or a newsletter rather than
 * something about this household. Each is a whole pattern a household's own
 * message would rarely carry; two or more together are needed.
 */
const WEB_SIGNS: readonly RegExp[] = [
  /\b(accept|manage) (all )?cookies?\b|\bcookie (policy|settings|preferences)\b/i,
  /\bprivacy policy\b|\bterms (of (use|service)|and conditions|& conditions)\b/i,
  /\bunsubscribe\b|\bview (this email )?in (your )?browser\b|\bmanage (your )?(email )?preferences\b/i,
  /\ball rights reserved\b|©\s?\d{4}/i,
  /\b(sponsored|advertisement|promoted)\b|\b(shop now|buy now|limited[- ]time offer|use (promo )?code|\d{1,2}% off)\b/i,
  /\b(sign in|log in|sign up|create (an )?account)\b.*\b(home|about( us)?|contact( us)?|blog|careers)\b/i,
  /\b(home|about( us)?|contact( us)?|blog|careers|faq)\s*[|•·]\s*(home|about( us)?|contact( us)?|blog|careers|faq)\b/i,
  /\b(subscribe to (our|the) newsletter|follow us on|share (this|on) (facebook|twitter|x|whatsapp|linkedin))\b/i,
  /<\/?(div|span|script|style|nav|footer|header|a|p)\b[^>]*>/i,
  /\bread more\b[\s\S]*\bread more\b/i,
];

/** How many links make a paste look like a page rather than a message. */
const MANY_LINKS = 4;



/**
 * Whether what was sent is plainly not household information: two or more
 * web signs, or many links with one sign. Only asked of an item HomeSend
 * could not read or could not tell what it is: a reading that found a bill,
 * a school notice or anything else is never set aside here, whatever its
 * footer says (a school newsletter with "unsubscribe" in it stays).
 */
export function notHouseholdInformation(text: string | null | undefined): boolean {
  if (!text || text.trim().length === 0) return false;
  const sample = text.slice(0, 20_000);
  const signs = WEB_SIGNS.filter((pattern) => pattern.test(sample)).length;
  const links = (sample.match(/https?:\/\/\S+/gi) ?? []).length;
  return signs >= 2 || (links >= MANY_LINKS && signs >= 1);
}

/**
 * The same question, with the household's model first (plan "AI for every
 * decision", phase 2, S14). Asked only of an item HomeSend couldn't read or
 * place, as above. True: not household information (set aside, restorable);
 * false: it is the household's own (kept as a note); null: no model, a
 * refusal or an unsure answer, and `notHouseholdInformation` decides.
 */
export async function judgeHouseholdInformation(text: string | null | undefined, judge: Judge | null): Promise<boolean | null> {
  if (!judge || !text || text.trim().length === 0) return null;
  const pick = await judge
    .pick({
      decision: "homesend.household_information",
      ask: "A family sent this to their home assistant, which could not tell what it is. Is it about the family's own life, or general content such as a web page, an advert or a newsletter? A school or club newsletter that names the family's own school, class or events counts as the family's own.",
      subject: text.slice(0, 4_000),
      candidates: [
        { label: "C1", facts: "The family's own: a bill, a notice, a message, a booking, a plan, a receipt, or anything about their people, home or events." },
        { label: "C2", facts: "General content: a web page, an advert, a promotion or a newsletter not about this family." },
      ],
      allowNone: false,
    })
    .catch(() => null);
  return pick ? pick.pick === "C2" : null;
}
