import { GraduationCap, ShoppingBasket, Utensils, Wallet } from "lucide-react";
import type { ComponentType, CSSProperties } from "react";

import { HomeIllustration } from "@wonderhome/core/ui/home-illustration";
import { IconTile, type IconTone } from "@wonderhome/core/ui/icon-tile";
import { cn } from "@wonderhome/core/lib/cn";

import { visitorLocale } from "../_lib/entry-locale";
import { LandingBody, LandingHero } from "./landing/body";

/** What a home might see on an ordinary day. An example, hidden from assistive tech. */
const CARDS = [
  { id: "dinner", icon: Utensils, tone: "meals", place: "-top-2 right-0 sm:right-6", delay: "0.3s", tilt: "2deg" },
  { id: "school", icon: GraduationCap, tone: "school", place: "top-1/3 left-0", delay: "1.1s", tilt: "-2deg" },
  { id: "groceries", icon: ShoppingBasket, tone: "care", place: "right-0 bottom-10 sm:right-10", delay: "0.7s", tilt: "1.5deg" },
  { id: "bill", icon: Wallet, tone: "money", place: "-bottom-3 left-0 sm:left-10", delay: "1.6s", tilt: "-1deg" },
] as const satisfies readonly { id: string; icon: ComponentType<{ className?: string }>; tone: IconTone; place: string; delay: string; tilt: string }[];

/** The landing page with the brand's own opening: the big headline and the house with the day's cards around it. */
export async function ClassicLanding() {
  const locale = await visitorLocale();
  const { t } = locale;
  const [before, after] = t("landing.hero.care", { accent: "\n" }).split("\n");

  return (
    <LandingBody locale={locale}>
      <LandingHero
        t={t}
        headline={
          <h1 className="mt-5 text-[length:var(--wh-text-hero)] leading-[1.02] font-bold tracking-[-0.03em] text-balance">
            {before}
            <span className="text-[var(--wh-handled)]">{t("landing.hero.careAccent")}</span>
            {after}
          </h1>
        }
        picture={
          <div aria-hidden className="relative mx-auto w-full max-w-lg lg:max-w-none">
            <HomeIllustration className="wh-rise w-full" />
            {CARDS.map(({ id, icon, tone, place, delay, tilt }) => (
              <div
                key={id}
                className={cn("wh-float absolute flex items-center gap-2.5 rounded-2xl border border-[var(--wh-border)] bg-[var(--wh-surface)]/95 px-3 py-2.5 shadow-[var(--wh-shadow-raised)] backdrop-blur", place)}
                style={{ "--wh-float-delay": delay, "--wh-float-tilt": tilt } as CSSProperties}
              >
                <IconTile icon={icon} tone={tone} size="sm" />
                <span>
                  <span className="block text-xs font-semibold">{t(`landing.card.${id}.title`)}</span>
                  <span className="block text-[0.6875rem] text-[var(--wh-foreground-muted)]">{t(`landing.card.${id}.meta`)}</span>
                </span>
              </div>
            ))}
          </div>
        }
      />
    </LandingBody>
  );
}
