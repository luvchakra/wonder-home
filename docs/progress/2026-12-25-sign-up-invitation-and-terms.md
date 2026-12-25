# Sign-up keeps an invitation and records agreement to the terms (HOME-29, HOME-34)

**Date:** 2026-12-25 · **Kind:** fix, new table

## Done
- **HOME-29.** An invite link opens Sign in; its "Create account" link now carries the invitation. So do the Google button, the confirmation email's link and Sign in from Create account. A new account lands on the invitation instead of "Set up your household". A confirmation link opened twice still leads there after signing in. `next` is checked at every step (`security/same-site-path.ts` `keepNext`, `_lib/after-sign-up.ts`).
- **HOME-34.** `terms_acceptances` keeps the version, the way in (email, Google, phone) and the time, once per account and version. The server alone writes it; its owner can read it; it goes with the account. `legal/terms.ts` holds the version. The terms line now shows on both sign-in screens too, because Google and phone sign-in can create an account there.
- A failed record is logged and never stops a sign-up.

## Open
- The version recorded is `notice-2026-12-05`: what `/legal` shows today, which says formal terms are not published. When they are (HOME-03), change `TERMS_VERSION` and decide how to ask people who already have an account.
- Accounts made before this have no record, and none is invented for them.
