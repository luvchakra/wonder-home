import { HomeIllustration } from "@wonderhome/core/ui/home-illustration";

import { visitorLocale } from "../_lib/entry-locale";
import { LandingBody, LandingHero } from "./landing/body";

/** The landing page with the plain opening (owner, 2026-11-07): one line, and the house on its own from a tablet up. */
export async function NewLanding() {
  const locale = await visitorLocale();
  const { t } = locale;

  return (
    <LandingBody locale={locale}>
      <LandingHero
        t={t}
        headline={
          <h1 className="mt-5 text-[length:var(--wh-text-display)] leading-[1.05] font-bold tracking-[-0.03em] text-balance">
            {t("landing.hero.title")}
          </h1>
        }
        picture={
          <div className="relative mx-auto hidden w-full max-w-lg sm:block lg:max-w-none">
            <HomeIllustration className="wh-rise w-full" />
          </div>
        }
      />
    </LandingBody>
  );
}
