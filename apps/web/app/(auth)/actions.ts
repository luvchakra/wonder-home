"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { googleAuthEnabled, phoneAuthEnabled } from "@wonderhome/core/config/auth-providers";
import { claimMembers, formatPhone, normalPhone } from "@wonderhome/core/identity/member-phone";
import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { createAdminClient } from "@wonderhome/core/db/admin";
import { createClient } from "@wonderhome/core/db/server";
import { clientIpFromHeaders, hashClientIp } from "@wonderhome/core/homesend/rate-limit";
import { recordOnboardingEvent, startOnboarding } from "@wonderhome/core/household/onboarding-repository";
import { createHousehold } from "@wonderhome/core/identity/households";
import { createHouseholdSchema } from "@wonderhome/core/identity/schemas";
import { signOut as sharedSignOut } from "@wonderhome/core/identity/session-actions";
import { justCreated, recordTermsAcceptance } from "@wonderhome/core/legal/terms";
import { toErrorBody } from "@wonderhome/core/api/errors";
import { recordMemberSource } from "@wonderhome/core/marketing/member-source-record";
import { authCallback } from "@wonderhome/core/email/auth-email";
import { log } from "@wonderhome/core/observability/logger";
import { applyPlatformAdminsVariable } from "@wonderhome/core/platform/admins-variable";
import type { Translate, TranslationKey } from "@wonderhome/core/i18n/translate";
import { hitRateLimit } from "@wonderhome/core/security/rate-limit";
import { sameSitePath } from "@wonderhome/core/security/same-site-path";

import { tellAccount } from "../_lib/account-mail";
import { afterSignUp } from "../_lib/after-sign-up";
import { visitorLocale } from "../_lib/entry-locale";
import { passwordAccount } from "../_lib/password-account";

/**
 * Authentication and onboarding actions.
 *
 * No backlog story covers sign-in, sign-up or household creation UI, but story
 * 01-001 requires an authenticated creator, so the smallest honest version of
 * those surfaces lives here. Recorded in design/DESIGN-NOTES.md as a spec gap.
 *
 * Failures return a message rather than throwing: an auth screen that 500s
 * tells the person nothing about what to do next.
 */

/** `error` is something that went wrong; `notice` is something that went right. */
export type ActionState = {
  error?: string;
  notice?: string;
  /** The sign-up was sent, so the browser tab may forget where the visit came from. Says nothing about whether the address was new. */
  joined?: boolean;
};

/** What the sign-in screens answer, in the language their page is read in (HOME-79). */
type Problem = Extract<TranslationKey, `account.msg.${string}`>;
const problem = (error: Problem) => ({ error });

/** The words for the first thing wrong; a check without its own says to look again. */
function wrongWith(t: Translate, error: z.ZodError): string {
  const found = error.issues[0]?.message;
  return t(found?.startsWith("account.msg.") ? (found as Problem) : "account.msg.checkDetails");
}

const credentialsSchema = z.object({
  email: z.email(problem("account.msg.emailInvalid")),
  password: z.string().min(8, problem("account.msg.passwordShort")),
});

const signUpSchema = credentialsSchema.extend({
  displayName: z.string().trim().min(1, problem("account.msg.nameMissing")).max(80),
});

/**
 * Whether this address may try once more (`auth.attempt`, per hashed address).
 * A throttle, not a gate: with no address or no counter it lets the attempt
 * through, and Supabase Auth's own limits still stand behind it.
 */
async function authAttemptAllowed(): Promise<boolean> {
  const ip = clientIpFromHeaders(await headers());
  if (!ip) return true;
  try {
    return await hitRateLimit(createAdminClient(), "auth.attempt", hashClientIp(ip));
  } catch {
    return true;
  }
}

/** The terms record is the server's alone to write, and a new account has no session yet. */
const termsClient = () => adminClientFor(adminGrant.signedRequest("supabase-auth", "record that a new account agreed to the terms"));
const sourceClient = () => adminClientFor(adminGrant.signedRequest("supabase-auth", "save where a new account came from"));

export async function signIn(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const { t, language } = await visitorLocale();
  const parsed = credentialsSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: t("account.msg.signInFailed") };
  if (!(await authAttemptAllowed())) return { error: t("account.msg.paused") };

  const supabase = await createClient();
  const { data: signedIn, error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    log.warn("sign-in rejected", { reason: error.code ?? "unknown" });
    // Said only once the password was right, so it tells nobody else that the account exists.
    if (error.code === "email_not_confirmed") return confirmFirst(supabase, parsed.data.email, afterSignUp(formData.get("next")), t, language);
    return { error: t("account.msg.signInFailed") };
  }

  // A family member the household recorded with this email becomes that member now.
  await claimMembers(supabase);
  // Platform staff listed in WONDERHOME_PLATFORM_ADMINS (a confirmed email only).
  if (signedIn.user) await applyPlatformAdminsVariable(signedIn.user.id, { force: true });
  redirect(safeNext(formData.get("next")));
}

/**
 * The right password, but the address was never confirmed: "did not match"
 * would send them to reset a password that works (2026-12-26). A new link goes
 * out with the answer, since the first may be lost or past its hour.
 */
async function confirmFirst(supabase: Awaited<ReturnType<typeof createClient>>, email: string, next: string, t: Translate, language: string): Promise<ActionState> {
  const { error } = await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo: authCallback(await siteOrigin(), next, language) } });
  if (error) log.warn("confirmation not sent again", { reason: error.code ?? "unknown" });
  return error ? { error: t("account.msg.confirmFirst") } : { notice: t("account.msg.confirmFirstSent", { email }) };
}

/** Our mail failed, not their address: "try a different email" would send them in circles. */
function confirmationNotSent(error: { code?: string; status?: number }): boolean {
  return (
    error.code === "over_email_send_rate_limit" ||
    error.code === "email_address_not_authorized" ||
    // The hook that sends our email failed or was late, or the mail server refused (`email/auth-email-hook.ts`).
    Boolean(error.code?.startsWith("hook_")) ||
    (error.code === "unexpected_failure" && (error.status ?? 0) >= 500)
  );
}

export async function signUp(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const { t, language } = await visitorLocale();
  const parsed = signUpSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    displayName: formData.get("displayName"),
  });
  if (!parsed.success) {
    return { error: wrongWith(t, parsed.error) };
  }
  if (!(await authAttemptAllowed())) return { error: t("account.msg.paused") };

  const next = afterSignUp(formData.get("next"));
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { display_name: parsed.data.displayName },
      // Without this the emailed link lands on the front page, which exchanges nothing.
      emailRedirectTo: authCallback(await siteOrigin(), next, language),
    },
  });

  if (error) {
    log.warn("sign-up rejected", { reason: error.code ?? "unknown" });
    if (confirmationNotSent(error)) return { error: t("account.msg.confirmationNotSent") };
    return { error: t("account.msg.signUpFailed") };
  }

  // For an address that already has an account Supabase answers with a made-up user that has no identities.
  if (data.user?.identities?.length) {
    // Where they came from is saved now: the emailed link may open in another browser, which wouldn't know.
    await Promise.all([
      recordTermsAcceptance(termsClient(), data.user.id, "email"),
      recordMemberSource(sourceClient, data.user.id, formData.get("memberSource"), next),
    ]);
  }

  // With email confirmation switched on there is no session yet; say so rather
  // than dropping the person on a gated page that bounces them straight back.
  // This is a notice, not a failure: nothing went wrong, and showing it in the
  // red of an error made a normal sign-up look like a rejection.
  if (!data.session) {
    return { notice: t("account.msg.checkEmail"), joined: true };
  }

  redirect(next);
}

const emailSchema = z.object({ email: z.email(problem("account.msg.emailInvalid")) });

/**
 * A password reset request only ever gets one answer.
 *
 * It is the same whether or not the address has an account, because the
 * alternative is an endpoint that tells anybody who asks which of their
 * guesses are real people. Sign-in already holds this line; so does this.
 */
export async function requestPasswordReset(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { t, language } = await visitorLocale();
  const parsed = emailSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { error: wrongWith(t, parsed.error) };
  if (!(await authAttemptAllowed())) return { error: t("account.msg.paused") };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    // Supabase sends the person here with a one-time code; the callback
    // exchanges it for a session and hands them to the form.
    redirectTo: authCallback(await siteOrigin(), "/reset-password", language),
  });

  // A failure is logged and never shown: the message must not differ by
  // outcome, or it becomes the enumeration oracle the wording avoids.
  if (error) log.warn("password reset request failed", { reason: error.code ?? "unknown" });

  return { notice: t("account.msg.resetRequested") };
}

const newPasswordSchema = z
  .object({
    password: z.string().min(8, problem("account.msg.passwordShort")),
    confirm: z.string(),
  })
  .refine((value) => value.password === value.confirm, {
    error: "mismatch",
    path: ["confirm"],
  });

/**
 * Sets a new password for whoever just opened an emailed reset link.
 *
 * There is no "current password" field: the link *is* the proof, and it only
 * reaches the address on the account. So the session must have been opened by
 * one, just now; anyone else signed in goes to Change password, which asks
 * for the current one (HOME-41).
 *
 * The server's own key sets it, because Supabase, told to require the current
 * password, doesn't recognise a link WonderHome emailed itself. Signing in
 * with the new password then uses the link's proof up.
 */
export async function resetPassword(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { t, language } = await visitorLocale();
  const parsed = newPasswordSchema.safeParse({
    password: formData.get("password"),
    confirm: formData.get("confirm"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message === "mismatch" ? t("changePassword.error.mismatch") : wrongWith(t, parsed.error) };
  }

  const supabase = await createClient();
  const account = await passwordAccount(supabase);
  if (!account) return { error: t("account.msg.linkUsed") };
  if (!account.freshLink) redirect("/settings/password");

  const admin = adminClientFor(adminGrant.capabilityToken("password-reset-link", "set the password of the account whose emailed link was just opened"));
  const { error } = await admin.auth.admin.updateUserById(account.id, { password: parsed.data.password });
  if (error) {
    log.warn("password reset rejected", { reason: error.code ?? "unknown" });
    return { error: error.code === "weak_password" ? t("changePassword.error.short") : t("account.msg.resetFailed") };
  }

  if (account.email) tellAccount(account.email, { kind: "password_changed" }, { t, lang: language });

  // Every session is ended, this one and any left open elsewhere, and a new one begins here.
  await supabase.auth.signOut();
  if (!account.email) redirect("/sign-in");
  const { error: notSignedIn } = await supabase.auth.signInWithPassword({ email: account.email, password: parsed.data.password });
  redirect(notSignedIn ? "/sign-in" : "/");
}

/**
 * Starts the Google redirect, when Google is configured for this deployment.
 *
 * The flag is checked here as well as in the pages that render the button:
 * a hidden button is presentation, and a server action is reachable without
 * one.
 */
/** The phone sign-in's two steps: the number, then the code texted to it. */
export type PhoneSignInState = ActionState & { phone?: string };

/**
 * Step one of signing in by phone (story 01-011): text a one-time code to the
 * number. Supabase sends it and limits how often; a number with no account
 * yet gets one, which becomes the household's member recorded with that
 * number once the code is verified. Nothing is said about whether the number
 * belongs to anyone.
 */
/** Form fields of the two phone steps: always a string, capped before anything reads it (an absent field is ""). */
const phoneField = z.preprocess((value) => (typeof value === "string" ? value.slice(0, 64) : ""), z.string());
const codeField = z.preprocess((value) => (typeof value === "string" ? value.slice(0, 32) : ""), z.string());

export async function sendPhoneCode(_previous: PhoneSignInState, formData: FormData): Promise<PhoneSignInState> {
  const { t } = await visitorLocale();
  if (!phoneAuthEnabled()) return { error: t("account.msg.phoneUnavailable") };
  const phone = normalPhone(phoneField.parse(formData.get("phone")));
  if (!phone) return { error: t("account.msg.phoneInvalid") };
  if (!(await authAttemptAllowed())) return { error: t("account.msg.paused") };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({ phone });
  if (error) {
    log.warn("phone code not sent", { reason: error.code ?? "unknown" });
    // No SMS provider is connected in Supabase Auth yet: say so, not "check the number".
    if (error.code === "phone_provider_disabled") return { error: t("account.msg.phoneUnavailable") };
    return { error: error.code === "over_sms_send_rate_limit" ? t("account.msg.codeTooMany") : t("account.msg.codeNotSent") };
  }
  return { phone, notice: t("account.msg.codeSent", { phone: formatPhone(phone) }) };
}

/** Step two: the code. A verified number becomes the member recorded with it. */
export async function verifyPhoneCode(previous: PhoneSignInState, formData: FormData): Promise<PhoneSignInState> {
  const { t } = await visitorLocale();
  if (!phoneAuthEnabled()) return { error: t("account.msg.phoneUnavailable") };
  const phone = normalPhone(phoneField.parse(formData.get("phone")));
  const token = codeField.parse(formData.get("code")).replace(/\s+/g, "");
  if (!phone) return { error: t("account.msg.phoneStartAgain") };
  if (!/^[0-9]{4,10}$/.test(token)) return { ...previous, phone, error: t("account.msg.codeMissing") };
  const supabase = await createClient();
  const { data: verified, error } = await supabase.auth.verifyOtp({ phone, token, type: "sms" });
  if (error) {
    log.warn("phone code rejected", { reason: error.code ?? "unknown" });
    return { phone, error: t("account.msg.codeFailed") };
  }
  if (verified.user && justCreated(verified.user)) await recordTermsAcceptance(termsClient(), verified.user.id, "phone");
  // A member the household recorded with this number becomes this account now.
  await claimMembers(supabase);
  redirect(safeNext(formData.get("next")));
}

export async function signInWithGoogle(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { t } = await visitorLocale();
  if (!googleAuthEnabled()) {
    return { error: t("account.msg.googleUnavailable") };
  }

  const next = safeNext(formData.get("next"));
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${await siteOrigin()}/auth/callback?next=${encodeURIComponent(next)}`,
      // Always ask which account. Google otherwise reuses the last one without a
      // word, so logging out never let anybody switch to another.
      queryParams: { prompt: "select_account" },
    },
  });

  if (error || !data.url) {
    log.warn("google sign-in could not start", { reason: error?.code ?? "no-url" });
    return { error: t("account.msg.googleFailed") };
  }

  redirect(data.url);
}

/**
 * Where this deployment lives, for the links Supabase mails out.
 *
 * Taken from the request rather than configuration so that a preview
 * deployment mails links back to itself instead of to production.
 */
async function siteOrigin(): Promise<string> {
  const incoming = await headers();
  const origin = incoming.get("origin");
  if (origin) return origin;

  const host = incoming.get("host") ?? "localhost:3000";
  const protocol = host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https";
  return `${protocol}://${host}`;
}

/** Now shared, so the nav drawer's own logout row can form-post the same action. */
export const signOut = sharedSignOut;

export async function createHouseholdAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { t } = await visitorLocale();
  const parsed = createHouseholdSchema.safeParse({
    householdName: formData.get("householdName"),
    displayName: formData.get("displayName"),
    timezone: formData.get("timezone") || undefined,
  });
  if (!parsed.success) {
    return { error: wrongWith(t, parsed.error) };
  }

  const supabase = await createClient();
  let created: { householdId: string; memberId: string };
  try {
    created = await createHousehold(supabase, parsed.data);
  } catch (error) {
    // Reports anything but a refusal, so a fault here alerts (HOME-78); the person gets our own words.
    toErrorBody(error, "onboarding");
    return { error: t("account.msg.householdFailed") };
  }

  // Straight into guided setup (story 02-009). If starting it fails, the
  // household still exists and setup starts itself on the first press.
  try {
    await startOnboarding(supabase, created);
    await recordOnboardingEvent(supabase, { householdId: created.householdId, event: "onboarding_started", step: "welcome" });
  } catch (error) {
    log.warn("onboarding not started", { reason: error instanceof Error ? error.name : "unknown" });
  }

  // A new household changes every screen: none this tab kept may show the old state.
  revalidatePath("/", "layout");
  redirect("/onboarding");
}

/** Only same-site paths are honoured, so ?next= cannot become an open redirect. */
function safeNext(value: FormDataEntryValue | null): string {
  return sameSitePath(value) ?? "/";
}
