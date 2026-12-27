# Vercel server time: why it jumped, and what now keeps it down (HUB-65)

Kunal, 2026-12-27: "Can you check why it is growing so fast? Can you put in some controls to check the usage and bring it down?" Vercel had written that 75% of the free Active CPU was used.

**Where it stood.** 3.31 of 4 hours (83%) at 22:54 IST. Until 23 December a day used 0.02 to 0.17 hours; 24, 25 and 26 December used 0.42, 0.51 and 0.59.

**Cause.** No script on a live page carried its nonce, though a local build gives every script one. The strict policy is only reported against, so nothing broke, but the browser reported every script: 87 posts for one view of the landing page, each a middleware run and a function run, about 20 ms together against 60 ms for the page. Each release opens pages (a page view by Vercel, then the live check), and 24 to 26 December had about 80 releases.

Most likely reason: Next reads the nonce from the request's `content-security-policy`, and only then from `-report-only`, where the middleware put it. On Vercel the static policy from `next.config.ts`, which has no nonce, is seen first. A local server doesn't show it.

**Changed**
- Vercel firewall, live at once: the report address and AI crawlers are denied before they use server time.
- The nonce goes on the request under the name Next reads first. One page view in 100 may report; the enforced policy never does.
- pg_cron calls the site only when GitHub has gone quiet or a retry is due (`wh.hosting_tick_needed`), instead of 384 times a day.
- Readiness, version, report and scheduler routes skip the middleware.
- The outside watch still looks every 5 minutes, at the sign-in page every 15.
- An open chat slows down when quiet and stops after an hour until touched. A visitor's page no longer asks whether location sharing is on.
- `scripts/hosting-usage.mjs` (WonderApps' script) once a day, and a check after each release that scripts have nonces and a page view stays small.

**Not changed**
- The landing page is still made for each visit: its nonce must be fresh, and it had few visitors.
- Links still prefetch, which is what makes moving between screens quick.

**Verified.** Tests of the headers, the matcher, the watch, the chat pace and the database function (every way GitHub can go quiet). On a local production build a landing page view sends no reports and no location question.

**Where.** `security/headers.ts`, `apps/web/middleware.ts`, migration `20261227180000_hosting_tick_only_when_needed.sql`, `scripts/site-watch.mjs`, `docs/vercel-usage.md`.
