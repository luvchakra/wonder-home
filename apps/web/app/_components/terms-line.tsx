import Link from "@wonderhome/core/ui/quiet-link";

import type { visitorLocale } from "../_lib/entry-locale";
import { aroundLink } from "../_lib/entry-locale";

/**
 * "By creating an account you agree to our terms and privacy." Shown wherever
 * an account can be created, because going past it is what gets recorded
 * (`legal/terms.ts`).
 */
export function TermsLine({ t }: { t: Awaited<ReturnType<typeof visitorLocale>>["t"] }) {
  const [before, after] = aroundLink(t, "entry.signUp.terms");
  return (
    <p className="text-xs text-[var(--wh-foreground-subtle)]">
      {before}
      <Link href="/legal" className="font-medium text-[var(--wh-primary)] underline-offset-2 hover:underline">
        {t("entry.signUp.termsLink")}
      </Link>
      {after}
    </p>
  );
}
