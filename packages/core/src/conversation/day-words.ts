/**
 * "Today", "tomorrow" and "the day after" in the other languages WonderHome
 * speaks (2026-12-23). A model told the person's language gives the day in
 * English; one reading somebody whose setting is English but who wrote
 * "कल याद दिलाना" gives it back as written, and it was then asked about.
 * Whole phrases only, so nothing longer is half-read.
 */
const DAY_WORDS: readonly { english: string; words: readonly string[] }[] = [
  { english: "day after tomorrow", words: ["परसों", "परवा", "pasado mañana", "après-demain", "après demain", "übermorgen", "بعد غد", "بعد غدٍ", "后天"] },
  { english: "tomorrow", words: ["कल", "उद्या", "mañana", "demain", "morgen", "غدا", "غدًا", "غداً", "明天"] },
  { english: "today", words: ["आज", "hoy", "aujourd'hui", "aujourd’hui", "heute", "اليوم", "今天"] },
];

/** The English for a day said in another language, or null when it is not one of these. */
export function dayWordInEnglish(phrase: string): string | null {
  const said = phrase.normalize("NFC").trim().toLowerCase();
  return DAY_WORDS.find(({ words }) => words.includes(said))?.english ?? null;
}
