/**
 * Words a home here says that a general speech model rarely expects, so it
 * writes something close instead ("pannier" for paneer). They are favoured
 * when speech is read on the device (04-046), beside the family's own names.
 *
 * Only words that don't sound like an everyday English one: "aloo" would
 * start turning up for "allow", and "curd" for "card".
 */
export const HOME_WORDS: readonly string[] = [
  "paneer", "atta", "dal", "rajma", "dahi", "ghee", "basmati", "idli", "dosa", "sambar", "chapati", "roti", "paratha", "poha", "upma",
  "masala", "jeera", "haldi", "dhania", "methi", "palak", "bhindi", "gobi", "moong", "besan", "sooji", "jaggery", "lassi", "chutney",
  "biryani", "khichdi", "sabzi", "raita", "papad", "namkeen", "coriander", "turmeric", "cardamom",
  "geyser", "tiffin", "dhobi", "Aadhaar",
  "Diwali", "Holi", "Navratri", "Onam", "Pongal", "puja",
];

/** Names shorter than this sound like too many other things to favour. */
const SHORTEST_NAME = 3;
const MOST_NAMES = 60;

/** Each part of each name, once. The model writes Latin letters only, so other scripts can't be favoured. */
export function favouredWords(names: readonly string[]): string[] {
  const parts = names.flatMap((name) => name.split(/[^\p{L}]+/u)).filter((part) => part.length >= SHORTEST_NAME && /^\p{Script=Latin}+$/u.test(part));
  return [...new Set([...new Set(parts)].slice(0, MOST_NAMES).concat(HOME_WORDS))];
}
