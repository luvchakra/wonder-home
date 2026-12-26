import type { LanguageCode } from "../i18n/locales";
import { intlLocale } from "../i18n/preferences";
import { dateTimeFormat } from "../lib/intl";

/**
 * Free to use until 31 March 2027 (owner, 2026-12-25), the whole of that day
 * in India. Payment plans are published after it. This only says so: what a
 * plan charges is still `plans.requires_payment`, which a person changes.
 */
export const FREE_UNTIL = "2027-03-31";

const ENDS_AT = Date.parse(`${FREE_UNTIL}T24:00:00+05:30`);

/** Whether the promise is still running. The notice goes away by itself once it isn't. */
export function freePeriodOpen(now: Date = new Date()): boolean {
  return now.getTime() < ENDS_AT;
}

/** "31 March 2027", in the reader's language. */
export function freeUntilWords(language: LanguageCode): string {
  return dateTimeFormat(`${intlLocale({ language, region: "IN" })}-u-nu-latn`, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${FREE_UNTIL}T12:00:00Z`),
  );
}
