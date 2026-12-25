import { AppShell } from "@wonderhome/core/shell/app-shell";
import { Card } from "@wonderhome/core/ui/card";
import { QuoteCard } from "@wonderhome/core/ui/quote-card";

import { ChangePasswordForm } from "../../_components/change-password-form";
import { passwordAccount } from "../../_lib/password-account";
import { requireSession } from "../../_lib/session";

export const metadata = { title: "Change password" };
export const dynamic = "force-dynamic";

/**
 * Profile → Change password (HUB-18): the one place a signed-in person sets a
 * new password, on proof of the current one. `/reset-password` sends anyone
 * here who didn't come from a fresh emailed link (HOME-41).
 */
export default async function ChangePasswordPage() {
  const session = await requireSession("/settings/password");
  const { supabase, viewer, secondary } = session;
  const { t } = session.locale;
  const account = await passwordAccount(supabase).catch(() => null);
  const forgot = t("entry.signIn.forgot");

  return (
    <AppShell active="more" viewer={viewer} secondary={secondary} pathname="/settings/password" back={{ href: "/settings/profile", label: t("common.back") }} title={t("changePassword.title")}>
      <div className="max-w-xl space-y-4">
        <header className="wh-rise">
          <h1 className="hidden text-[1.625rem] font-bold tracking-tight sm:text-3xl lg:block">{t("changePassword.title")}</h1>
          <p className="mt-0.5 text-sm text-[var(--wh-foreground-muted)]">{t("changePassword.lede")}</p>
        </header>

        <Card className="space-y-4 p-5">
          {account && (!account.hasPassword || !account.email) ? (
            <p className="text-sm">{t("changePassword.none", { forgot })}</p>
          ) : (
            <>
              <ChangePasswordForm
                email={account?.email ?? ""}
                labels={{
                  current: t("changePassword.current"),
                  password: t("entry.reset.newPassword"),
                  passwordHint: t("entry.field.passwordHint"),
                  confirm: t("entry.reset.confirm"),
                  submit: t("entry.reset.submit"),
                  saving: t("common.saving"),
                  show: t("entry.field.showPassword"),
                  hide: t("entry.field.hidePassword"),
                  done: t("changePassword.done"),
                  errors: {
                    wrong: t("changePassword.error.wrong"),
                    short: t("changePassword.error.short"),
                    mismatch: t("changePassword.error.mismatch"),
                    same: t("changePassword.error.same"),
                    limited: t("changePassword.error.limited"),
                    failed: t("changePassword.error.failed"),
                  },
                }}
              />
              <p className="text-xs text-[var(--wh-foreground-subtle)]">{t("changePassword.forgot", { forgot })}</p>
            </>
          )}
        </Card>

        <QuoteCard>{t("settingsHome.quote")}</QuoteCard>
      </div>
    </AppShell>
  );
}
