import { freePeriodOpen, freeUntilWords } from "@wonderhome/core/billing/free-period";
import type { LanguageCode } from "@wonderhome/core/i18n/locales";
import type { Translate } from "@wonderhome/core/i18n/translate";
import { cn } from "@wonderhome/core/lib/cn";

/**
 * "Free to use until 31 March 2027" (owner, 2026-12-25), as one small line at
 * the foot of the landing page, sign-up, Home and Your plan: "subtle, not in
 * middle of pages" (owner, 2026-12-26). It stops showing by itself after that day.
 */
export function FreeNotice({ t, language, className }: { t: Translate; language: LanguageCode; className?: string }) {
  if (!freePeriodOpen()) return null;
  return (
    <p className={cn("text-center text-xs leading-relaxed text-[var(--wh-foreground-muted)]", className)}>
      {t("entry.free.title", { date: freeUntilWords(language) })} {t("entry.free.body")} {t("entry.free.invite")}
    </p>
  );
}
