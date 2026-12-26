# Sign-up and password-reset emails

Supabase Auth decides when one is due. It hands the email to WonderHome (its **Send Email hook** calls `POST /api/v1/auth/email-hook`), and WonderHome sends it through the mailbox in **Platform admin → Integrations → Email**, the one that sends reminders and invitations (owner, 2026-12-25: the mailbox is set up in the platform admin portal). One mailbox, one password.

- **Words and links:** `packages/core/src/email/auth-email.ts`. Links carry a `token_hash`, which `/auth/callback` verifies in any browser; Supabase's own link works only in the browser that asked for it.
- **Language** (HOME-79): the sign-in screen's own (`visitorLocale`) travels in the link's address as `lang` (`authCallback`), and the email is written in it. Words: `i18n/messages/areas/account/`. Kinds this app never asks for (a magic link, an address change) stay in English.
- **Emails WonderHome sends by itself** (`accountMail`, `apps/web/app/_lib/account-mail.ts`): password changed; deletion asked for, called off, and carried out (`privacy/fulfill-deletion.ts`, which reads the address before the account goes). A failed one is logged and stops nothing. Supabase's own "password changed" notice stays off, or people would get two.
- **Subjects** end in a short code (`freshSubject`), so Gmail never folds a second link away under the first (HUB-35). Invitations too.
- **Signing in before confirming:** a right password on an unconfirmed address sends a new link and says so.
- **The call:** `packages/core/src/email/auth-email-hook.ts`. Believed only once its signature verifies. Supabase allows five seconds, so a slow mail server finishes after the answer.
- **The key:** `WONDERHOME_AUTH_EMAIL_HOOK_SECRET` ("Sign-in email key"), `v1,whsec_` and base64. It must equal the hook's secret in Supabase (Authentication → Hooks → Send Email). To replace it, change both.
- **Tests:** "Send test email" and "Send password-reset test" on the same page. The second goes the whole way through Supabase and needs an address with an account.
- **Site address:** Supabase → Authentication → URL Configuration: `https://home.wonderapps.biz`, with `https://home.wonderapps.biz/auth/callback**` allowed.
- **Switching it off:** turn the hook off in Supabase. It then uses its own mail settings, and with no custom SMTP there it mails only its project team, two emails an hour.
- **Test project:** no hook, so its sign-in emails still come from Supabase.
- **Setting the new password:** `/reset-password` accepts only a session such a link opened in the last 30 minutes (`security/password-change.ts`), and saves with the server's key, because Supabase's "Require current password when updating" does not count a `token_hash` link as a reset.
- **Shortest password:** 8 characters, in Supabase on live and test (6 until 2026-12-26) and in every form that sets one.
