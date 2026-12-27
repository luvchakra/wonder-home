import { ArrowRight, CalendarDays, Camera, CircleSlash, Download, GraduationCap, HeartPulse, House, MessageCircleHeart, Undo2, Utensils, Wallet } from "lucide-react";
import Link from "next/link";
import type { ComponentType, ReactNode } from "react";

import { freePeriodOpen } from "@wonderhome/core/billing/free-period";
import { brand } from "@wonderhome/core/brand/identity";
import { contactEmail } from "@wonderhome/core/config/contact";
import { installBannerLabels } from "@wonderhome/core/pwa/install-labels";
import { InstallBanner } from "@wonderhome/core/shell/install-banner";
import { Wordmark } from "@wonderhome/core/ui/brand";
import { ButtonLink } from "@wonderhome/core/ui/button";
import { IconTile, type IconTone } from "@wonderhome/core/ui/icon-tile";
import { LeafDecor } from "@wonderhome/core/ui/leaf-decor";
import { ScriptAccent } from "@wonderhome/core/ui/script-accent";

import { FreeNotice } from "../../_components/free-notice";
import type { EntryLocale } from "../../_lib/entry-locale";

type Icon = ComponentType<{ className?: string }>;

const FEATURES = [
  { id: "talk", icon: MessageCircleHeart, tone: "people" },
  { id: "send", icon: Camera, tone: "primary" },
  { id: "calendar", icon: CalendarDays, tone: "home" },
  { id: "school", icon: GraduationCap, tone: "school" },
  { id: "food", icon: Utensils, tone: "meals" },
  { id: "bills", icon: Wallet, tone: "money" },
  { id: "health", icon: HeartPulse, tone: "health" },
  { id: "home", icon: House, tone: "care" },
] as const satisfies readonly { id: string; icon: Icon; tone: IconTone }[];

const STEPS = [1, 2, 3] as const;
const TRUST = [
  { n: 1, icon: CircleSlash },
  { n: 2, icon: Undo2 },
  { n: 3, icon: Download },
] as const satisfies readonly { n: number; icon: Icon }[];
const QUESTIONS = [1, 2, 3, 4] as const;

const PILL = "min-h-12 rounded-[var(--wh-radius-pill)] px-6 text-base";

/**
 * Everything on the landing page but its opening (owner, 2026-12-27: up to
 * date, compact, not technical, not a pitch, about what it does for the
 * family). Both openings the portal can choose share it, so neither goes stale
 * on its own. Server-rendered, in the visitor's language, with no script of its
 * own. It names only what works today: no invented families, prices or numbers.
 */
export function LandingBody({ locale: { t, language, dir }, children }: { locale: EntryLocale; children: ReactNode }) {
  const mailTo = contactEmail();

  return (
    <div lang={language} dir={dir} className="min-h-dvh overflow-x-clip text-[var(--wh-foreground)]">
      <a href="#wh-main" className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-[var(--wh-radius-sm)] focus:bg-[var(--wh-surface)] focus:px-4 focus:py-2 focus:shadow-[var(--wh-shadow-card)]">
        {t("landing.skip")}
      </a>

      <InstallBanner labels={installBannerLabels(t, language)} />

      <header className="sticky top-0 z-40 border-b border-[var(--wh-border)] bg-[var(--wh-surface)]/90 backdrop-blur">
        <div className="mx-auto flex max-w-[var(--wh-content-wide)] items-center justify-between gap-3 px-4 py-2 lg:px-8">
          <Link href="/" aria-label={brand().name} className="min-w-0">
            <Wordmark size={32} />
          </Link>
          <nav aria-label="Landing" className="hidden items-center gap-6 text-sm font-medium text-[var(--wh-foreground-muted)] md:flex">
            <a href="#features" className="hover:text-[var(--wh-foreground)]">{t("landing.nav.features")}</a>
            <a href="#how" className="hover:text-[var(--wh-foreground)]">{t("landing.nav.how")}</a>
            <a href="#faq" className="hover:text-[var(--wh-foreground)]">{t("landing.nav.faq")}</a>
          </nav>
          <div className="flex items-center gap-2">
            <Link href="/sign-in" className="inline-flex min-h-11 shrink-0 items-center px-3 text-sm font-semibold whitespace-nowrap text-[var(--wh-primary)] hover:underline">
              {t("landing.nav.signIn")}
            </Link>
            <ButtonLink href="/sign-up" className="hidden min-h-11 rounded-[var(--wh-radius-pill)] px-5 sm:inline-flex">
              {t("landing.nav.start")}
            </ButtonLink>
          </div>
        </div>
      </header>

      <main id="wh-main">
        {children}

        <section id="features" className="scroll-mt-16 py-12 lg:py-16">
          <div className="mx-auto max-w-[var(--wh-content-wide)] px-4 lg:px-8">
            <Heading>{t("landing.features.title")}</Heading>
            <ul className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-4">
              {FEATURES.map(({ id, icon, tone }) => (
                <li key={id} className="flex gap-3.5 rounded-[var(--wh-radius)] border border-[var(--wh-border)] bg-[var(--wh-surface)] p-4 shadow-[var(--wh-shadow-card)] lg:block lg:p-5">
                  <IconTile icon={icon} tone={tone} size="md" />
                  <div className="min-w-0 lg:mt-3">
                    <h3 className="text-base font-semibold">{t(`landing.features.${id}.title`)}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-[var(--wh-foreground-muted)]">{t(`landing.features.${id}.body`)}</p>
                  </div>
                </li>
              ))}
            </ul>
            {/* A new home starts on the Free plan, which doesn't hold these; true only while switching costs nothing. */}
            {freePeriodOpen() ? <p className="mt-4 text-xs leading-relaxed text-[var(--wh-foreground-muted)]">{t("landing.features.plan")}</p> : null}
          </div>
        </section>

        <section id="how" className="scroll-mt-16 border-y border-[var(--wh-border)] bg-[var(--wh-surface)]/60 py-12 lg:py-16">
          <div className="mx-auto max-w-[var(--wh-content-wide)] px-4 lg:px-8">
            <Heading>{t("landing.how.title")}</Heading>
            <ol className="mt-6 grid gap-6 md:grid-cols-3">
              {STEPS.map((n) => (
                <li key={n} className="flex gap-3.5">
                  <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--wh-primary-soft)] text-sm font-bold text-[var(--wh-primary)]">{n}</span>
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold">{t(`landing.how.${n}.title`)}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-[var(--wh-foreground-muted)]">{t(`landing.how.${n}.body`)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="faq" className="scroll-mt-16 py-12 lg:py-16">
          <div className="mx-auto grid max-w-[var(--wh-content-wide)] gap-10 px-4 lg:grid-cols-2 lg:px-8">
            <div>
              <Heading>{t("landing.trust.title")}</Heading>
              <ul className="mt-6 space-y-3">
                {TRUST.map(({ n, icon: Glyph }) => (
                  <li key={n} className="flex items-center gap-3 text-sm font-medium">
                    <Glyph aria-hidden className="size-5 shrink-0 text-[var(--wh-primary)]" />
                    {t(`landing.trust.${n}`)}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <Heading>{t("landing.faq.title")}</Heading>
              <div className="mt-6 space-y-2">
                {QUESTIONS.map((n) => (
                  <details key={n} className="rounded-[var(--wh-radius-sm)] border border-[var(--wh-border)] bg-[var(--wh-surface)] px-4">
                    <summary className="min-h-12 cursor-pointer py-3.5 text-sm font-semibold">{t(`landing.faq.${n}.q`)}</summary>
                    <p className="pb-4 text-sm leading-relaxed text-[var(--wh-foreground-muted)]">{t(`landing.faq.${n}.a`)}</p>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="relative overflow-hidden py-12 lg:py-16" style={{ background: "var(--wh-gradient-hero)" }}>
          <div aria-hidden className="pointer-events-none absolute inset-0"><LeafDecor corner="bottom-right" size={200} opacity={0.25} /></div>
          <div className="relative mx-auto max-w-2xl px-4 text-center">
            <Heading>{t("landing.cta.title")}</Heading>
            <p className="mt-3 text-[1.0625rem] text-[var(--wh-foreground-muted)]">{t("landing.cta.body")}</p>
            <ButtonLink href="/sign-up" className={`mt-6 ${PILL} shadow-[var(--wh-shadow-primary)]`}>
              {t("landing.cta.button")} <ArrowRight aria-hidden className="size-4 rtl:rotate-180" />
            </ButtonLink>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--wh-border)] py-6">
        <div className="mx-auto flex max-w-[var(--wh-content-wide)] flex-col items-start justify-between gap-2 px-4 text-sm text-[var(--wh-foreground-muted)] sm:flex-row sm:items-center lg:px-8">
          <p>{t("landing.footer.tagline")}</p>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-5">
            {mailTo ? <a href={`mailto:${mailTo}`} className="inline-flex min-h-11 items-center hover:underline">{t("landing.footer.contact")}</a> : null}
            <Link href="/careers" className="inline-flex min-h-11 items-center hover:underline">{t("landing.footer.careers")}</Link>
            <Link href="/legal" className="inline-flex min-h-11 items-center hover:underline">{t("landing.footer.legal")}</Link>
            <Link href="/sign-in" className="inline-flex min-h-11 items-center hover:underline">{t("landing.footer.signIn")}</Link>
          </nav>
        </div>
        <FreeNotice t={t} language={language} className="mx-auto mt-4 max-w-[var(--wh-content-wide)] px-4 lg:px-8" />
      </footer>
    </div>
  );
}

/** The opening's words and its two buttons; the caller gives the headline and, beside it, the picture. */
export function LandingHero({ t, headline, picture }: { t: EntryLocale["t"]; headline: ReactNode; picture: ReactNode }) {
  return (
    <section className="relative overflow-hidden" style={{ background: "var(--wh-gradient-hero)" }}>
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <LeafDecor corner="top-right" size={280} opacity={0.3} />
        <LeafDecor corner="bottom-left" size={200} opacity={0.2} />
      </div>
      <div className="relative mx-auto grid max-w-[var(--wh-content-wide)] items-center gap-10 px-4 pt-8 pb-12 lg:grid-cols-[1fr_1.1fr] lg:px-8 lg:pt-12 lg:pb-16">
        <div className="wh-rise max-w-xl">
          <p className="inline-flex rounded-[var(--wh-radius-pill)] border border-[var(--wh-border)] bg-[var(--wh-surface)]/80 px-3 py-1 text-xs font-semibold text-[var(--wh-primary)]">
            {t("landing.hero.eyebrow")}
          </p>
          {headline}
          <p className="mt-5 max-w-md text-lg leading-relaxed text-[var(--wh-foreground-muted)]">{t("landing.hero.lede")}</p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <ButtonLink href="/sign-up" className={`${PILL} shadow-[var(--wh-shadow-primary)]`}>
              {t("landing.hero.cta")} <ArrowRight aria-hidden className="size-4 rtl:rotate-180" />
            </ButtonLink>
            <ButtonLink href="#features" variant="secondary" className={PILL}>{t("landing.hero.secondary")}</ButtonLink>
          </div>
          <p className="mt-4 text-xs text-[var(--wh-foreground-muted)]">{t("landing.hero.note")}</p>
          <ScriptAccent tone="people" size="md" heart className="mt-6 whitespace-pre-line">
            {t("landing.hero.script")}
          </ScriptAccent>
        </div>
        {picture}
      </div>
    </section>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <h2 className="text-[length:var(--wh-text-title)] font-bold tracking-tight text-balance">{children}</h2>;
}
