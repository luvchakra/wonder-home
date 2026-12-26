import { z } from "zod";

import { DEFAULT_LANGUAGE, isLanguage, type LanguageCode } from "../i18n/locales";
import { en } from "../i18n/messages/en";
import { translator, type Translate } from "../i18n/translate";
import { EMAIL_COLORS, emailButton, renderEmailLayout } from "./layout";
import { escapeHtml, freshSubject, singleRecipient, type OutgoingMail } from "./mailer";

/**
 * The emails sign-in needs (confirm an address, set a new password), sent
 * through the mailbox in Platform admin → Integrations → Email.
 *
 * Supabase Auth decides when one is due and calls WonderHome's "Send Email
 * hook" with the one-time token; this module turns that call into the emails.
 * So there is one mailbox and one password, not a second copy in Supabase.
 * How it is switched on: docs/auth-email.md.
 *
 * Also the emails about an account WonderHome sends by itself: the password was
 * changed, a deletion was asked for, called off or carried out.
 *
 * They are in the reader's language (HOME-79): the sign-in screen's, which
 * travels in the link's own address (`authCallback`), or the member's. The kinds
 * this app never asks Supabase for (a magic link, a change of address) are
 * in English.
 */

/** The secret Supabase signs the hook with, as the shared verifier reads it (`v1,whsec_…` → `whsec_…`). */
export function authEmailHookSecret(env: Readonly<Record<string, string | undefined>>): string | null {
  return hookSecret(env.WONDERHOME_AUTH_EMAIL_HOOK_SECRET);
}

/** The same for the test site's Supabase project, whose emails production sends too: the test site has no mailbox and sits behind Vercel's login. */
export function testSiteHookSecret(env: Readonly<Record<string, string | undefined>>): string | null {
  return hookSecret(env.WONDERHOME_TEST_AUTH_EMAIL_HOOK_SECRET);
}

function hookSecret(value: string | undefined): string | null {
  return value?.trim().replace(/^v1,/, "") || null;
}

const optional = z.string().nullish();
const payloadSchema = z.object({
  user: z.object({ email: optional, new_email: optional }),
  email_data: z.object({
    token: optional,
    token_hash: optional,
    token_new: optional,
    token_hash_new: optional,
    redirect_to: optional,
    email_action_type: z.string().min(1),
  }),
});
export type AuthEmailPayload = z.infer<typeof payloadSchema>;

export function parseAuthEmailPayload(rawBody: string): AuthEmailPayload | null {
  try {
    const parsed = payloadSchema.safeParse(JSON.parse(rawBody));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

type Words = { subject: string; message: string; action: string; type: "email" | "recovery" | "invite" | "email_change"; next: string; ignore: string };

/** The two WonderHome asks for itself, in the reader's language. */
const asked = (t: Translate): Record<string, Words> => ({
  signup: { subject: t("account.confirm.subject"), message: t("account.confirm.message"), action: t("account.confirm.action"), type: "email", next: "/welcome", ignore: t("account.confirm.ignore") },
  recovery: { subject: t("account.reset.subject"), message: t("account.reset.message"), action: t("account.reset.action"), type: "recovery", next: "/reset-password", ignore: t("account.reset.ignore") },
});

const LINKS: Record<string, Words> = {
  magiclink: { subject: "Your WonderHome sign-in link", message: "Use this link to sign in to WonderHome.", action: "Sign in", type: "email", next: "/", ignore: "If you didn't ask for this, you can ignore this email." },
  invite: { subject: "You're invited to WonderHome", message: "You've been invited to create a WonderHome account.", action: "Accept invitation", type: "invite", next: "/reset-password", ignore: "If you weren't expecting this, you can ignore this email." },
  email_change: { subject: "Confirm your new email address", message: "Confirm the change of email address on your WonderHome account.", action: "Confirm the change", type: "email_change", next: "/", ignore: "If you didn't ask for this change, don't use the link, and set a new password." },
};

/** Changes to an account a person is told about; none carries a link. */
const NOTICES: Record<string, string> = {
  password_changed_notification: "The password on your WonderHome account was changed.",
  email_changed_notification: "The email address on your WonderHome account was changed.",
  phone_changed_notification: "The phone number on your WonderHome account was changed.",
  identity_linked_notification: "A new way to sign in was added to your WonderHome account.",
  identity_unlinked_notification: "A way to sign in was removed from your WonderHome account.",
  mfa_factor_enrolled_notification: "A verification method was added to your WonderHome account.",
  mfa_factor_unenrolled_notification: "A verification method was removed from your WonderHome account.",
};

/**
 * The emails one call asks for: usually one; two when a change of address must
 * be confirmed from both the old and the new. Null when it is a kind this app
 * doesn't know, or lacks the address or token it needs.
 */
export function authEmails(payload: AuthEmailPayload, origin: string, t: Translate = translator(DEFAULT_LANGUAGE, en), lang: LanguageCode = DEFAULT_LANGUAGE): OutgoingMail[] | null {
  const { user, email_data: data } = payload;
  const kind = data.email_action_type;
  const current = singleRecipient(user.email ?? "");

  if (kind === "email_change") {
    const next = singleRecipient(user.new_email ?? "");
    // Supabase's names are crossed over: `token_hash` belongs to the new address, `token_hash_new` to the current one.
    const mails = [
      next && data.token_hash ? linkMail(next, LINKS.email_change!, data.token_hash, data.redirect_to, origin) : null,
      current && data.token_hash_new ? linkMail(current, LINKS.email_change!, data.token_hash_new, data.redirect_to, origin) : null,
    ].filter((mail) => mail !== null);
    return mails.length > 0 ? mails : null;
  }
  if (!current) return null;
  if (kind === "reauthentication") {
    return data.token ? [plainMail(current, "Your WonderHome code", `Your code is ${data.token}. It expires shortly. Never share it with anyone.`, origin)] : null;
  }
  const notice = NOTICES[kind];
  if (notice) return [plainMail(current, notice.replace(/\.$/, ""), `${notice} If this wasn't you, set a new password straight away.`, origin)];
  if (!data.token_hash) return null;
  const own = asked(t)[kind];
  if (own) return [linkMail(current, own, data.token_hash, data.redirect_to, origin, { lang, expiry: t("account.linkExpiry"), reason: t("account.reasonSignIn"), privacy: t("notificationEmail.privacy") })];
  const words = LINKS[kind === "email" ? "magiclink" : kind];
  return words ? [linkMail(current, words, data.token_hash, data.redirect_to, origin)] : null;
}

/** Where Supabase's link comes back to, carrying the language the person was reading. */
export function authCallback(origin: string, next: string, lang: string): string {
  return `${origin}/auth/callback?${new URLSearchParams({ next, lang })}`;
}

/** The language `authCallback` put there; English for anything else. */
export function authEmailLanguage(payload: AuthEmailPayload): LanguageCode {
  try {
    const lang = new URL(payload.email_data.redirect_to ?? "").searchParams.get("lang");
    return isLanguage(lang) ? lang : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

/** Where the callback goes next: the page our own request named, else the kind's usual one. */
function nextPath(redirectTo: string | null | undefined, origin: string, usual: string): string {
  try {
    const url = new URL(redirectTo ?? "");
    const next = url.origin === new URL(origin).origin ? url.searchParams.get("next") : null;
    return next?.startsWith("/") ? next : usual;
  } catch {
    return usual;
  }
}

function linkMail(to: string, words: Words, tokenHash: string, redirectTo: string | null | undefined, origin: string, own?: { lang: string; expiry: string; reason: string; privacy: string }): OutgoingMail {
  const link = new URL("/auth/callback", origin);
  link.search = new URLSearchParams({ token_hash: tokenHash, type: words.type, next: nextPath(redirectTo, origin, words.next) }).toString();
  const expiry = `${own?.expiry ?? "The link works once and expires in an hour."} ${words.ignore}`;
  const bodyHtml = [
    `<p style="margin:0 0 20px">${escapeHtml(words.message)}</p>`,
    `<p style="margin:0 0 16px">${emailButton(words.action, link.toString())}</p>`,
    `<p style="margin:0;font-size:13px;color:${EMAIL_COLORS.muted}">${escapeHtml(expiry)}</p>`,
  ].join("");
  return frame(to, words.subject, bodyHtml, [words.message, `${words.action}: ${link}`, expiry].join("\n\n"), origin, own);
}

function plainMail(to: string, subject: string, message: string, origin: string): OutgoingMail {
  return frame(to, subject, `<p style="margin:0">${escapeHtml(message)}</p>`, message, origin);
}

function frame(to: string, subject: string, bodyHtml: string, bodyText: string, origin: string, own?: { lang: string; reason: string; privacy: string }): OutgoingMail {
  const { html, text } = renderEmailLayout({
    origin,
    ...(own ? { lang: own.lang } : {}),
    bodyHtml,
    bodyText,
    reason: own?.reason ?? "You are getting this because someone used this address to sign in to WonderHome.",
    links: [{ label: own?.privacy ?? "Privacy", href: "/legal" }],
  });
  return { to, subject: freshSubject(subject), text, html };
}

/** What "Send test email" sends: proof the mailbox works, and nothing else. */
export function testMail(to: string, origin: string): OutgoingMail {
  return plainMail(to, "WonderHome test email", "This is a test from Platform admin. The mailbox WonderHome sends reminders and invitations from is working.", origin);
}

export type AccountEvent =
  | { kind: "password_changed" }
  | { kind: "deletion_scheduled"; date: string; household: string; closesHome: boolean }
  | { kind: "deletion_called_off" }
  | { kind: "deletion_done"; household: string; closesHome: boolean; signInGone: boolean };

/** Something that happened to a person's account, told to its own address. */
export function accountMail(to: string, event: AccountEvent, reader: { t: Translate; lang: string }, origin: string): OutgoingMail {
  const { t, lang } = reader;
  const { subject, lines, open } = accountWords(event, t);
  const link = `${origin}/settings/privacy#delete`;
  const [first = "", ...rest] = lines;
  const bodyHtml = [
    `<p style="margin:0${rest.length > 0 ? " 0 14px" : ""}">${escapeHtml(first)}</p>`,
    open ? `<p style="margin:6px 0 20px">${emailButton(open, link)}</p>` : "",
    ...rest.map((line, index) => `<p style="margin:0${index < rest.length - 1 ? " 0 10px" : ""};font-size:14px;color:${EMAIL_COLORS.muted}">${escapeHtml(line)}</p>`),
  ].join("");
  const bodyText = [first, ...(open ? [`${open}: ${link}`] : []), ...rest].join("\n\n");
  return frame(to, subject, bodyHtml, bodyText, origin, { lang, reason: t("account.reasonAccount"), privacy: t("notificationEmail.privacy") });
}

function accountWords(event: AccountEvent, t: Translate): { subject: string; lines: string[]; open?: string } {
  switch (event.kind) {
    case "password_changed":
      return { subject: t("account.passwordChanged.subject"), lines: [t("account.passwordChanged.body")] };
    case "deletion_scheduled": {
      const { date, household } = event;
      return {
        subject: t("account.deletion.scheduled.subject", { date }),
        lines: [event.closesHome ? t("account.deletion.scheduled.bodyHome", { date, household }) : t("account.deletion.scheduled.body", { date }), t("account.deletion.scheduled.stop"), t("account.deletion.scheduled.notYou")],
        open: t("account.deletion.open"),
      };
    }
    case "deletion_called_off":
      return { subject: t("account.deletion.calledOff.subject"), lines: [t("account.deletion.calledOff.body")] };
    case "deletion_done": {
      const { household } = event;
      return {
        subject: t("account.deletion.done.subject"),
        lines: [t(event.closesHome ? "account.deletion.done.bodyHome" : "account.deletion.done.body", { household }), t(event.signInGone ? "account.deletion.done.signInGone" : "account.deletion.done.signInStays")],
      };
    }
  }
}
