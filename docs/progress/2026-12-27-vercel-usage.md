# Vercel server time: why it jumped, and what now keeps it down (HUB-65)

The owner, 2026-12-27: "Can you check why it is growing so fast? Can you put in some controls to check the usage and bring it down?" Vercel had written that 75% of the free Active CPU was used.

**Where it stood.** 3.31 of 4 hours (83%) at 22:54 IST. Until 23 December a day used 0.02 to 0.17 hours; 24, 25 and 26 December used 0.42, 0.51 and 0.59.

**Cause.** No script on a live page carried its nonce, though a local build gives every script one. The strict policy is only reported against, so nothing broke, but the browser reported every script: 87 posts for one view of the landing page, each a middleware run and a function run, about 20 ms together against 60 ms for the page. Each release opens pages (a page view by Vercel, then the live check), and 24 to 26 December had about 80 releases.

Why the nonce is missing on Vercel isn't known yet. PR 754 put the policy on the request under the name Next reads first; live scripts still had none. It is open in `docs/security/csp.md`. The flood is stopped either way: 1 page view in 100 may report, and the firewall refuses the address.

Signed in, a second cause: Next loaded every link on screen in advance. On a local build a phone screen made 11 to 56 calls to the server (Calendar the most) and a desktop screen 13 to 60, two to four for the page itself.

**Changed**
- Vercel firewall, live at once: the report address and AI crawlers are denied before they use server time.
- One page view in 100 may report; the enforced policy never does.
- pg_cron calls the site only when GitHub has gone quiet or a retry is due (`wh.hosting_tick_needed`), instead of 384 times a day.
- Readiness, version, report and scheduler routes skip the middleware.
- The outside watch still looks every 5 minutes, at the sign-in page every 15.
- An open chat slows down when quiet and stops after an hour until touched. A visitor's page no longer asks whether location sharing is on.
- Links load their page when someone points at, touches or tabs to them, not on sight (`ui/quiet-link.tsx`, all 91 files).
- `scripts/hosting-usage.mjs` (WonderApps' script) once a day, and a check after each release that a page view stays small.

**Not changed**
- The landing page is still made for each visit: its nonce must be fresh, and it had few visitors.

**Verified.** Tests of the headers, the matcher, the watch, the chat pace and the database function (every way GitHub can go quiet). On a local production build a landing page view sends no reports and no location question.

**Next day, one grouped release** (#756 to #759 and WonderApps' eighth set of release files). `/api/version` is made at build time, so the release's repeated asking costs nothing. A merge that changes nothing on the site is not built or released. The live check opens each page once instead of on two devices, without pictures. The release asks the live address only once the build is done, and the backstop look runs hourly. A day without a release used about 0.06 hours; about 0.09 would pass the limit before the heavy days drop out (23 to 25 January), so releases go out grouped, at most about one a day until then.

**Where.** `security/headers.ts`, `apps/web/middleware.ts`, migration `20261227180000_hosting_tick_only_when_needed.sql`, `scripts/site-watch.mjs`, `docs/vercel-usage.md`.
