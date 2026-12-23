/**
 * The Intl formatters, built once per process instead of once per value.
 *
 * Constructing an `Intl.DateTimeFormat` loads locale and time-zone data and
 * costs tens of microseconds; using a built one costs about one. A Calendar
 * month built thousands of them, which was most of the time its screen took
 * (docs/progress/2026-12-23-performance-everywhere.md). A formatter is
 * immutable and holds nothing about a person or a household, so one per
 * locale and options is safe to share between requests.
 *
 * Every formatter comes from here; `intl.test.ts` fails on a `new Intl.…`
 * anywhere else. An unknown locale or time zone throws, exactly as the
 * constructor does, and is never kept.
 */

/** Far more than the app's locales × zones × styles; a bound, so odd input can't grow memory. */
const MAX_KEPT = 1000;

function keptBy<Options, Built>(build: (locale: Intl.LocalesArgument, options: Options | undefined) => Built) {
  const kept = new Map<string, Built>();
  return (locale?: Intl.LocalesArgument, options?: Options): Built => {
    const key = `${String(locale)}|${options ? JSON.stringify(options) : ""}`;
    const hit = kept.get(key);
    if (hit) return hit;
    const built = build(locale, options);
    if (kept.size >= MAX_KEPT) kept.clear();
    kept.set(key, built);
    return built;
  };
}

export const dateTimeFormat = keptBy((locale, options: Intl.DateTimeFormatOptions | undefined) => new Intl.DateTimeFormat(locale, options));
export const numberFormat = keptBy((locale, options: Intl.NumberFormatOptions | undefined) => new Intl.NumberFormat(locale, options));
export const pluralRules = keptBy((locale, options: Intl.PluralRulesOptions | undefined) => new Intl.PluralRules(locale, options));
export const listFormat = keptBy((locale, options: Intl.ListFormatOptions | undefined) => new Intl.ListFormat(locale, options));
export const relativeTimeFormat = keptBy((locale, options: Intl.RelativeTimeFormatOptions | undefined) => new Intl.RelativeTimeFormat(locale, options));
export const displayNames = keptBy((locale, options: Intl.DisplayNamesOptions | undefined) => new Intl.DisplayNames(locale, options!));
