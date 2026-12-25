# Sign-in emails go through the Platform admin mailbox, with test buttons (HOME-24)

**Date:** 2026-12-25 · **Kind:** fix, live settings

## Why
The owner asked for email to be set up in the platform admin portal, with a test button. The portal's mailbox already worked (75 reminder emails recorded as sent on live, the last on 24 December), but sign-up and password-reset emails came from Supabase, which had no mail server.

## Done
- Supabase Auth's Send Email hook hands those emails to `/api/v1/auth/email-hook`, which sends them through the portal's mailbox. No second copy of the password.
- Platform admin → Integrations → Email: "Send test email" and "Send password-reset test", each saying which kind it tried. Audited without the address, 6 per 10 minutes.
- The Supabase templates and script added in #696 are removed: the words live in `email/auth-email.ts`.

## Switching on
The key is set on Vercel (production) and the hook turned on in live Supabase once this is deployed. State and how to undo it: `docs/auth-email.md`.

## The first live test was refused
"Sender name" had just been saved as "WonderHome". The mailer passed it on as the whole From, so the message had no sender address (`MAIL FROM:<>`) and the server refused it: reminders and sign-in emails alike. A plain name now goes with the mailbox's own address. The test says whether the sign-in, the sender, the address or the connection was refused, and a refusal of our own settings no longer counts towards switching off a person's email.
