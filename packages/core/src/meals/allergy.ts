/**
 * Whether a dish has something a person must not eat. Rules, never a model.
 *
 * What a household writes and what a recipe calls it rarely match word for
 * word: "eggs" against "Egg", "dairy" against "Paneer", "nuts" against
 * "Cashews". So a named allergy is read as its whole group, and anything else
 * by its words, singular or plural. When unsure this says yes: a warning too
 * many is an extra tap, one too few is a sick child. Pure.
 */

type Group = { asked: RegExp; has: RegExp };

const TREE_NUTS = "almonds?|badam|cashews?|kaju|walnuts?|akhrot|pistachios?|pista|hazelnuts?|pecans?|macadamias?|brazil nuts?|pine nuts?|chironji|mixed nuts|dry ?fruits?|praline|marzipan";
const PEANUTS = "peanuts?|groundnuts?|moongphali|mungfali|shengdana";
const SHELLFISH = "prawns?|shrimps?|crabs?|lobsters?|crayfish|squids?|clams?|mussels?|oysters?|scallops?";
const FISH = "fish|tuna|salmon|anchov\\w*|sardines?|mackerel|bangda|pomfret|surmai|rohu|hilsa|cod";
const word = (words: string) => new RegExp(`\\b(?:${words})\\b`, "i");

const GROUPS: readonly Group[] = [
  { asked: word(PEANUTS), has: word(PEANUTS) },
  { asked: word("nuts?|tree ?nuts?"), has: word(`${TREE_NUTS}|${PEANUTS}|nuts?`) },
  { asked: word("dairy|milk|lactose|dudh|doodh"), has: word("milk|ghee|butter|curd|dahi|yog(?:h)?urt|paneer|cheese|cream|khoya|mawa|malai|buttermilk|chaas|lassi|whey|raita|kheer|ice cream") },
  { asked: word("eggs?|anda"), has: word("eggs?|anda|mayonnaise|mayo") },
  { asked: word("gluten|wheat|gehu"), has: word("wheat|atta|maida|suji|sooji|rava|semolina|dalia|bread|pav|bun|roti|chapati|naan|paratha|pasta|macaroni|spaghetti|noodles?|vermicelli|seviyan|barley|couscous|flour|biscuits?") },
  { asked: word("shell ?fish"), has: word(SHELLFISH) },
  { asked: word("sea ?food"), has: word(`${SHELLFISH}|${FISH}`) },
  { asked: word("fish"), has: word(FISH) },
  { asked: word("soya?|soya ?beans?"), has: word("soya?|soya ?beans?|soybeans?|tofu|edamame|miso|tempeh") },
  { asked: word("sesame|til"), has: word("sesame|til|tahini|gingelly") },
  { asked: word("mustard"), has: word("mustard|sarson|rai|kasundi") },
];

/** Plant "milks" and "butters" are not dairy, and these flours are not wheat; the nut, bean or seed in the name still counts for its own group. */
const PLANT_DAIRY = /\b(coconut|almond|soya?|oat|rice|cashew|peanut|cocoa|nut)\s+(?:milk|butter|cream|curd|yog(?:h)?urt)\b/gi;
const OTHER_FLOUR = /\b(rice|gram|chickpea|corn|jowar|bajra|ragi|almond|coconut|singhara|buckwheat|kuttu|rajgira)\s+(?:flour|atta|noodles?|vermicelli)\b/gi;

function groupHas(group: Group, ingredient: string): boolean {
  return group.has.test(ingredient.replace(PLANT_DAIRY, "$1").replace(OTHER_FLOUR, "$1"));
}

const singular = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .map((part) => (part.length > 4 && part.endsWith("ies") ? `${part.slice(0, -3)}y` : part.length > 4 && /(?:[sxz]|ch|sh|to)es$/.test(part) ? part.slice(0, -2) : part.length > 3 && part.endsWith("s") && !part.endsWith("ss") ? part.slice(0, -1) : part))
    .join(" ");

/** The first ingredient that has it, or null. */
export function allergenIn(subject: string, ingredients: readonly string[]): string | null {
  const groups = GROUPS.filter((group) => group.asked.test(subject));
  if (groups.length > 0) return ingredients.find((name) => groups.some((group) => groupHas(group, name))) ?? null;
  const wanted = singular(subject);
  if (!wanted) return null;
  return ingredients.find((name) => singular(name).includes(wanted)) ?? null;
}

export type AllergyRule = { name: string | null; food: string };
export type AllergyHit = AllergyRule & { ingredient: string };

/** Everyone this dish is not safe for, and the ingredient that says so. The dish's own name counts: "Peanut chikki" with nothing written under it. */
export function allergyHits(dish: { name: string; ingredients: readonly string[] }, rules: readonly AllergyRule[]): AllergyHit[] {
  return rules.flatMap((rule) => {
    const ingredient = allergenIn(rule.food, [...dish.ingredients, dish.name]);
    return ingredient ? [{ ...rule, ingredient }] : [];
  });
}

/** What a person said yes to: the same dish for the same people, and nothing else. */
export function allergyKey(hits: readonly AllergyHit[]): string {
  return hits
    .map((hit) => `${hit.name ?? ""}|${hit.food}|${hit.ingredient}`)
    .sort()
    .join("\n")
    .slice(0, 2000);
}

/** Someone here must not eat this: nothing is planned, and only `key` said back as "yes, plan it anyway" plans it. */
export type AllergyStop = { hits: AllergyHit[]; key: string };

/**
 * "not safe for Meera (nuts: Cashews)", as HomeTalk says it. `discreet` names
 * no one and nothing: WhatsApp never carries a health detail.
 */
export function allergyPhrase(hits: readonly AllergyHit[], discreet = false): string {
  if (discreet) return "not safe for someone at home, because of what is in it";
  const people = hits.map((hit) => `${hit.name ?? "anyone at home"} (${hit.food}: ${hit.ingredient})`);
  return `not safe for ${people.length > 1 ? `${people.slice(0, -1).join(", ")} and ${people.at(-1)}` : (people[0] ?? "someone at home")}`;
}
