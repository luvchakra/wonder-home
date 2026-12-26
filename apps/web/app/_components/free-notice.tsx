import { ChevronRight, Gift } from "lucide-react";
import Link from "next/link";

import { freePeriodOpen, freeUntilWords } from "@wonderhome/core/billing/free-period";
import type { LanguageCode } from "@wonderhome/core/i18n/locales";
import type { Translate } from "@wonderhome/core/i18n/translate";
import { cn } from "@wonderhome/core/lib/cn";
import { IconTile } from "@wonderhome/core/ui/icon-tile";

/**
 * "Free to use until 31 March 2027" (owner, 2026-12-25): on the landing page,
 * at sign-up, on Home and on Your plan. It stops showing by itself after that
 * day. `feedback` makes the whole card the way to Send feedback; without it
 * the card is words only.
 */
export function FreeNotice({ t, language, feedback = false, className }: { t: Translate; language: LanguageCode; feedback?: boolean; className?: string }) {
  if (!freePeriodOpen()) return null;

  const look = cn(
    "flex items-center gap-3 rounded-[var(--wh-radius)] border border-[var(--wh-handled)]/40 bg-[var(--wh-surface)] px-4 py-3 text-start shadow-[var(--wh-shadow-card)]",
    className,
  );
  const words = (
    <>
      <IconTile icon={Gift} tone="handled" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{t("entry.free.title", { date: freeUntilWords(language) })}</span>
        <span className="block text-xs leading-relaxed text-[var(--wh-foreground-muted)]">
          {t("entry.free.body")} {t("entry.free.invite")}
        </span>
        {feedback ? <span className="mt-1 block text-sm font-semibold text-[var(--wh-primary)]">{t("feedback.nav")}</span> : null}
      </span>
    </>
  );

  return feedback ? (
    <Link href="/feedback" className={cn(look, "hover:bg-[var(--wh-surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--wh-primary)]")}>
      {words}
      <ChevronRight aria-hidden className="size-4 shrink-0 text-[var(--wh-foreground-subtle)] rtl:rotate-180" />
    </Link>
  ) : (
    <div className={look}>{words}</div>
  );
}
