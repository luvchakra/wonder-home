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
import { log } from "@wonderhome/core/observability/logger";
import { applyPlatformAdminsVariable } from "@wonderhome/core/platform/admins-variable";
import { hitRateLimit, rateLimitMessage } from "@wonderhome/core/security/rate-limit";
import { sameSitePath } from "@wonderhome/core/security/same-site-path";

import { afterSignUp } from "../_lib/after-sign-up";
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
export type ActionState = { error?: string; notice?: string };

const credentialsSchema = z.object({
  email: z.email({ error: "Enter a valid email address." }),
  password: z.string().min(8, { error: "Use at least 8 characters." }),
});

const signUpSchema = credentialsSchema.extend({
  displayName: z.string().trim().min(1, { error: "Tell us what to call you." }).max(80),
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

const AUTH_PAUSED = rateLimitMessage("auth.attempt");

/** The one message both failure modes return, so neither reveals which it was. */
const SIGN_IN_FAILED = "That email and password did not match. Please try again.";

export async function signIn(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = credentialsSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: SIGN_IN_FAILED };
  if (!(await authAttemptAllowed())) return { error: AUTH_PAUSED };

  const supabase = await createClient();
  const { data: signedIn, error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    log.warn("sign-in rejected", { reason: error.code ?? "unknown" });
    return { error: SIGN_IN_FAILED };
  }

  // A family member the household recorded with this email becomes that member now.
  await claimMembers(supabase);
  // Platform staff listed in WONDERHOME_PLATFORM_ADMINS (a confirmed email only).
  if (signedIn.user) await applyPlatformAdminsVariable(signedIn.user.id, { force: true });
  redirect(safeNext(formData.get("next")));
}

/** Our mail failed, not their address: "try a different email" would send them in circles. */
const CONFIRMATION_NOT_SENT = "We could not send the confirmation email just now. Please try again in a little while.";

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
  const parsed = signUpSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    displayName: formData.get("displayName"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the details above." };
  }
  if (!(await authAttemptAllowed())) return { error: AUTH_PAUSED };

  const next = afterSignUp(formData.get("next"));
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { display_name: parsed.data.displayName },
      // Without this the emailed link lands on the front page, which exchanges nothing.
      emailRedirectTo: `${await siteOrigin()}/auth/callback?next=${encodeURIComponent(next)}`,
    },
  });

  if (error) {
    log.warn("sign-up rejected", { reason: error.code ?? "unknown" });
    if (confirmationNotSent(error)) return { error: CONFIRMATION_NOT_SENT };
    return { error: "We could not create that account. Try a different email address." };
  }

  // For an address that already has an account Supabase answers with a made-up user that has no identities.
  if (data.user?.identities?.length) await recordTermsAcceptance(termsClient(), data.user.id, "email");

  // With email confirmation switched on there is no session yet; say so rather
  // than dropping the person on a gated page that bounces them straight back.
  // This is a notice, not a failure: nothing went wrong, and showing it in the
  // red of an error made a normal sign-up look like a rejection.
  if (!data.session) {
    return { notice: "Check your email to confirm your address, then sign in." };
  }

  redirect(next);
}

const emailSchema = z.object({ email: z.email({ error: "Enter a valid email address." }) });

/**
 * The one answer a password reset request ever gives.
 *
 * It is the same whether or not the address has an account, because the
 * alternative is an endpoint that tells anybody who asks which of their
 * guesses are real people. Sign-in already holds this line; so does this.
 */
const RESET_REQUESTED =
  "If that address has a WonderHome account, a link to set a new password is on its way. It expires in an hour.";

export async function requestPasswordReset(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = emailSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter a valid email address." };
  if (!(await authAttemptAllowed())) return { error: AUTH_PAUSED };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    // Supabase sends the person here with a one-time code; the callback
    // exchanges it for a session and hands them to the form.
    redirectTo: `${await siteOrigin()}/auth/callback?next=%2Freset-password`,
  });

  // A failure is logged and never shown: the message must not differ by
  // outcome, or it becomes the enumeration oracle the wording avoids.
  if (error) log.warn("password reset request failed", { reason: error.code ?? "unknown" });

  return { notice: RESET_REQUESTED };
}

const newPasswordSchema = z
  .object({
    password: z.string().min(8, { error: "Use at least 8 characters." }),
    confirm: z.string(),
  })
  .refine((value) => value.password === value.confirm, {
    error: "Those two passwords do not match.",
    path: ["confirm"],
  });

const LINK_USED = "That link has expired or has already been used. Ask for a new one and try again.";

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
  const parsed = newPasswordSchema.safeParse({
    password: formData.get("password"),
    confirm: formData.get("confirm"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the details above." };
  }

  const supabase = await createClient();
  const account = await passwordAccount(supabase);
  if (!account) return { error: LINK_USED };
  if (!account.freshLink) redirect("/settings/password");

  const admin = adminClientFor(adminGrant.capabilityToken("password-reset-link", "set the password of the account whose emailed link was just opened"));
  const { error } = await admin.auth.admin.updateUserById(account.id, { password: parsed.data.password });
  if (error) {
    log.warn("password reset rejected", { reason: error.code ?? "unknown" });
    return { error: error.code === "weak_password" ? "Choose a password that is harder to guess." : "We could not save that password just now. Please try again." };
  }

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

const PHONE_UNAVAILABLE = "Signing in by phone isn't available here yet. Use your email, or ask your household's Admin for an invite link.";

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
  if (!phoneAuthEnabled()) return { error: PHONE_UNAVAILABLE };
  const phone = normalPhone(phoneField.parse(formData.get("phone")));
  if (!phone) return { error: "Enter your phone number. An Indian number works as it is; add the country code for any other (+44…)." };
  if (!(await authAttemptAllowed())) return { error: AUTH_PAUSED };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({ phone });
  if (error) {
    log.warn("phone code not sent", { reason: error.code ?? "unknown" });
    // No SMS provider is connected in Supabase Auth yet: say so, not "check the number".
    if (error.code === "phone_provider_disabled") return { error: PHONE_UNAVAILABLE };
    return { error: error.code === "over_sms_send_rate_limit" ? "Too many codes were asked for. Wait a minute, then try again." : "The code could not be sent. Check the number and try again." };
  }
  return { phone, notice: `We texted a code to ${formatPhone(phone)}.` };
}

/** Step two: the code. A verified number becomes the member recorded with it. */
export async function verifyPhoneCode(previous: PhoneSignInState, formData: FormData): Promise<PhoneSignInState> {
  if (!phoneAuthEnabled()) return { error: PHONE_UNAVAILABLE };
  const phone = normalPhone(phoneField.parse(formData.get("phone")));
  const token = codeField.parse(formData.get("code")).replace(/\s+/g, "");
  if (!phone) return { error: "Start again with your phone number." };
  if (!/^[0-9]{4,10}$/.test(token)) return { ...previous, phone, error: "Enter the code from the text message." };
  const supabase = await createClient();
  const { data: verified, error } = await supabase.auth.verifyOtp({ phone, token, type: "sms" });
  if (error) {
    log.warn("phone code rejected", { reason: error.code ?? "unknown" });
    return { phone, error: "That code didn't work. It may have expired — ask for a new one." };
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
  if (!googleAuthEnabled()) {
    return { error: "Google sign-in is not available on this deployment." };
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
    return { error: "Google sign-in could not be started. Try again, or use your email address." };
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
  const parsed = createHouseholdSchema.safeParse({
    householdName: formData.get("householdName"),
    displayName: formData.get("displayName"),
    timezone: formData.get("timezone") || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the details above." };
  }

  const supabase = await createClient();
  let created: { householdId: string; memberId: string };
  try {
    created = await createHousehold(supabase, parsed.data);
  } catch (error) {
    log.error("household creation failed", { reason: error instanceof Error ? error.name : "unknown" });
    return { error: "We could not create the household. Please try again." };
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
