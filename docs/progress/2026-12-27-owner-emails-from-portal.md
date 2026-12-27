# The owner's emails go where the portal says (16-020)

**Asked** (owner, 2026-12-27, in the WonderApps project): one page in the portal listing every email the apps send the owner, where changing an address changes the recipient.

**Done**
- `packages/core/src/platform/owner-emails.ts`: just before a crash, helper-jobs or AI-key alert is sent, WonderHome asks the portal for its addresses and sends to exactly those. An empty list means the owner switched it off, and it isn't retried. No key, an error, a malformed address or no answer in four seconds: every active platform owner and operator, as before.
- The nightly sweep lists the emails for the portal's page. Account emails, family reminders and the test email are listed as fixed and never ask.
- The key, `PORTAL_EMAIL_KEY`, is a Platform admin setting, not a Vercel variable: the GitHub delivery clock sends the AI-key alert and reads only saved settings. The test site never asks.

**Verified:** unit tests for the portal's answers and for both alert senders (`owner-emails.test.ts`, `crash-alerts.test.ts`, `platform-key-alert.test.ts`), typecheck, lint.

**Open**
- The portal's side answered 404 while this was written: once it is up, list the emails and try one ask against it.
- A platform admin added later gets these alerts only once the owner adds the address in the portal.
- GitHub's and Vercel's own emails can't be changed from here.

Detail: `docs/crash-alerts.md`, "Which address".
