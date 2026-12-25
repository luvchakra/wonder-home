import { redirect } from "next/navigation";

import { createClient } from "@wonderhome/core/db/server";
import { PasswordField } from "@wonderhome/core/ui/password-field";

import { resetPassword } from "../(auth)/actions";
import { AuthForm } from "../_components/auth-form";
import { AuthLayout } from "../_components/auth-layout";
import { visitorLocale } from "../_lib/entry-locale";
import { passwordAccount } from "../_lib/password-account";

export const metadata = { title: "Choose a new password" };
export const dynamic = "force-dynamic";

/**
 * Setting the new password.
 *
 * Reached through the emailed link, which the callback has already exchanged
 * for a session. That fresh link is the proof, so there is no "current
 * password" field. Anyone else who is signed in proves it is them on Change
 * password instead (HOME-41), and without a session nothing can be set.
 *
 * The recovery session has no household behind it yet, so the language is
 * the browser's, as on every signed-out screen.
 */
export default async function ResetPasswordPage() {
  const account = await passwordAccount(await createClient()).catch(() => null);
  if (account && !account.freshLink) redirect("/settings/password");

  const locale = await visitorLocale();
  const { t } = locale;
  const toggle = { showLabel: t("entry.field.showPassword"), hideLabel: t("entry.field.hidePassword") };

  return (
    <AuthLayout
      locale={locale}
      title={t("entry.reset.title")}
      lede={t("entry.reset.lede")}
      footer={{ prompt: t("entry.reset.footerPrompt"), href: "/forgot-password", label: t("entry.reset.footerLink") }}
      accent={t("entry.reset.accent")}
      promise={{
        headline: t("entry.reset.headline"),
        points: [t("entry.reset.point1"), t("entry.reset.point2"), t("entry.reset.point3")],
      }}
    >
      <AuthForm action={resetPassword} submitLabel={t("entry.reset.submit")} pendingLabel={t("common.saving")}>
        <PasswordField
          label={t("entry.reset.newPassword")}
          name="password"
          autoComplete="new-password"
          required
          minLength={8}
          hint={t("entry.field.passwordHint")}
          {...toggle}
        />
        <PasswordField
          label={t("entry.reset.confirm")}
          name="confirm"
          autoComplete="new-password"
          required
          minLength={8}
          {...toggle}
        />
      </AuthForm>
    </AuthLayout>
  );
}
