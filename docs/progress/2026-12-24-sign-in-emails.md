# Sign-up and password-reset emails for ordinary families (HOME-24)

**Date:** 2026-12-24 · **Kind:** fix and live settings

## Why
Live Supabase Auth had no mail server, so by Supabase's documentation it mailed only its own project team, two emails an hour. The site address there was still `wonderhome.vercel.app`.

## Done
- Live site address set to `https://home.wonderapps.biz`.
- `/auth/callback` accepts a `token_hash` link, so an emailed link works in any browser, not only the one that asked.
- Sign-up sends its link to `/auth/callback` and on to `/welcome`; before, it landed on the front page still signed out.
- When our mail fails, sign-up says so instead of "Try a different email address".
- Email wording kept in `supabase/email-templates/`, applied by `scripts/auth-email-templates.sh`. How it all fits: `docs/auth-email.md`.

## Open
- The owner enters the mailbox password in Supabase (Authentication → Emails → SMTP) on live.
- Then, with this deployed: run the script on live, and send a test to an address outside the team.
- The test project has no mail server either; its sign-ins use ready-made accounts.
