import { googleAuthEnabled } from "@wonderhome/core/config/auth-providers";
import { Field } from "@wonderhome/core/ui/field";
import { PasswordField } from "@wonderhome/core/ui/password-field";

import { keepNext, sameSitePath } from "@wonderhome/core/security/same-site-path";

import { signInWithGoogle, signUp } from "../(auth)/actions";
import { AuthForm } from "../_components/auth-form";
import { afterSignUp } from "../_lib/after-sign-up";
import { AuthLayout } from "../_components/auth-layout";
import { FreeNotice } from "../_components/free-notice";
import { VisitSourceField } from "../_components/visit-source";
import { TermsLine } from "../_components/terms-line";
import { AuthDivider, GoogleButton } from "../_components/google-button";
import { visitorLocale } from "../_lib/entry-locale";

export const metadata = { title: "Create your account" };

/**
 * Sign up (requirements §7).
 *
 * Google appears only where the deployment has it configured — the rule that
 * a "Continue with Google" button going nowhere is worse than none is now
 * enforced at runtime rather than by leaving the feature unbuilt.
 *
 * Somebody who came from an invitation goes back to it with their new account
 * (`next`); everyone else goes on to set up a household, step 2 of 3.
 */
export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const [{ next }, locale] = await Promise.all([searchParams, visitorLocale()]);
  const invited = sameSitePath(next)?.startsWith("/invite/") ?? false;
  const after = afterSignUp(next);
  const { t } = locale;
  const google = googleAuthEnabled();

  return (
    <AuthLayout
      locale={locale}
      title={t("entry.signUp.title")}
      lede={t("entry.signUp.lede")}
      footer={{ prompt: t("entry.signUp.footerPrompt"), href: keepNext("/sign-in", next), label: t("entry.link.signIn") }}
      step={invited ? undefined : { current: 1, total: 3 }}
      accent={t("entry.signUp.accent")}
      note={<FreeNotice t={t} language={locale.language} />}
    >
      <div className="space-y-4">
        {google ? (
          <>
            <GoogleButton action={signInWithGoogle} label={t("entry.signUp.google")} pendingLabel={t("entry.google.pending")} next={after} />
            <AuthDivider label={t("entry.google.or")} />
          </>
        ) : null}

        <AuthForm action={signUp} submitLabel={t("entry.signUp.submit")} pendingLabel={t("entry.signUp.pending")}>
          <input type="hidden" name="next" value={after} />
          <VisitSourceField />
          <Field
            label={t("entry.signUp.fullName")}
            name="displayName"
            autoComplete="name"
            required
            placeholder={t("entry.signUp.fullNamePlaceholder")}
            hint={t("entry.signUp.fullNameHint")}
          />
          <Field
            label={t("entry.field.emailAddress")}
            name="email"
            type="email"
            autoComplete="email"
            required
            placeholder={t("entry.field.emailPlaceholder")}
          />
          <PasswordField
            label={t("entry.field.password")}
            name="password"
            autoComplete="new-password"
            required
            minLength={8}
            hint={t("entry.field.passwordHint")}
            showLabel={t("entry.field.showPassword")}
            hideLabel={t("entry.field.hidePassword")}
          />
          <TermsLine t={t} />
        </AuthForm>
      </div>
    </AuthLayout>
  );
}
