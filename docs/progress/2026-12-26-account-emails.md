# Every sign-in step tested, and an email for what happens to an account (HUB-15, HUB-19, HOME-78, HOME-79)

**Date:** 2026-12-26 · **Kind:** test, fixes

## Why
The owner asked for sign-up, sign-in, sign-out, forgot and reset password and account deletion to be tested on both sites with the email each should send, and for what is broken to be fixed.

## Found, and fixed
- **Signing in before confirming the address** said "That email and password did not match". With the right password it now says to confirm first and sends a new link. A wrong password still gets the one answer.
- **Deleting an account sent no email.** Asking, calling it off and the deletion being carried out each do now. The last is sent by the nightly job, which reads the address before the account goes.
- **Changing or resetting a password sent no email.** It does now.
- **Sign-in answers and account emails were in English only** (HOME-79). They follow the browser's language before sign-in and the member's own after it, in all eight. Arabic emails read right to left.
- **Failures creating a household or an invitation alerted nobody** (HOME-78). They go through `toErrorBody`, which reports anything but a refusal. The same for adding a child or a helper.
- The confirmation email's subject now names WonderHome.
- **A second email with the same subject** was filed under the first by Gmail, which folds the repeated part away, button included (HUB-35; seen on live with two confirmation emails). Account, invitation and test emails now end in a short code, and every email carries a header asking Gmail to keep it apart.
- **An account email the mail server doesn't take is tried twice more**, since most happen once and nobody is waiting on a screen for them. (One deletion email on live came a few minutes late, after the one sent two minutes later: delivery, not the app.)
- **An invited person who confirmed their email was told the invitation was no longer valid.** Confirming had already let them in. The link now takes them home.
- **Every email showed a paperclip in Gmail's inbox list** (HUB-36). A test in Wonder Creator found the embedded picture's size causes it: 96 × 30 px and 2,850 bytes shows none, 286 × 88 px and 21,259 bytes does; whether pixels or bytes decide isn't known. The mark is now 72 px and about 1 KB (was 108 px and 3.7 KB), and the 48 KB house picture gave way to a pastel band with a house in emoji, since no legible picture of it is that small. A test holds the mark under 2 KB. A logo saved in Branding is drawn at 72 px for emails, but its size in bytes isn't held to a limit.

## Verified
Unit tests for each. On a local Supabase with confirmations and the email hook on, a production build and a stand-in mail server: sign-up in Hindi, sign-in before confirming, the link, a new home, Change password, asking for deletion, calling it off, asking again, the reset email in Arabic, and the deletion itself through `scripts/jobs.mjs daily`. Eight emails arrived, one for each. Every email drawn at 360 px and 1000 px: nothing overflows and the pictures show. On live, a deletion was carried out and its email arrived.

## The test site's sign-in emails (HUB-34)
The owner asked that every app write and send its own account emails. Live already did (2026-12-25); the test site's were still Supabase's plain ones. Its Supabase now hands them to the live address, under a key of its own, because the test site has no mailbox and Vercel's login would refuse the call. They link only to the test site, start with "[Test site]", and reach only the testers on production's `WONDERHOME_TEST_RECIPIENTS`. `docs/auth-email.md`.

## Sign-up no longer waits for the mail server (2026-12-27)
Wonder Creator found that a first sign-up after a quiet spell passed Supabase's five seconds: the email arrived and the sign-up was refused. Measured on live after half an hour of quiet: 5.4 seconds for the sign-up, and 4.6 seconds for the next one, so nearly all of it is the mail server, and a colder server would pass the limit. Supabase's hook is now the database function `wh.queue_auth_email`, which queues the same signed call with pg_net and answers at once. The address has 30 seconds, tries a failed email twice more, and reports one that stays failed to the crash alerts, since the screen can no longer say so. `docs/auth-email.md`, `scripts/test-auth-email-queue-rls.mjs`.

## Open
- An account with no home has no screen to delete itself from.
- "Invite someone" on Family makes a link and emails nobody; Invite on a member's own card does email.
- The test site's own emails (password changed, deletion, invitations, reminders) aren't sent: it has no mailbox. Its sign-up and reset emails now come from WonderHome, below.

Code: `email/auth-email.ts`, `email/auth-email-hook.ts`, `privacy/fulfill-deletion.ts`, `i18n/messages/areas/account/`, `apps/web/app/_lib/account-mail.ts`. How it works: `docs/auth-email.md`.
