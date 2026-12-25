# Crash alerts for the live app (16-017)

**Why.** The owner asked for crash alerts on WonderHome (2026-12-24). An unexpected failure was logged, and Vercel Hobby keeps logs for about an hour, so nobody heard of it.

**What.** An email to the platform's owner when a screen, a save, an API request or a browser screen breaks, and a check from outside that the site is up. How it works, its limits and what it never sends: `docs/crash-alerts.md`.

**Decisions**
- No monitoring service: that needs a new account. The app's own mail settings and GitHub do it.
- No migration: the record sits in `platform_job_heartbeats`, whose rows already mean "when it last went well, when it last failed".
- `setErrorReporter` now keeps its adapter on `globalThis`: Next builds `instrumentation.ts` and the routes as separate module graphs, so a module variable set at start would never reach a route.

**Verified.** Unit tests (`crash-alerts.test.ts`, `overview.test.ts`, `site-watch.test.mjs`). On a production build against a stand-in database and mail server: a crashing screen, a failed action and a browser crash each sent one email; a signed-out browser's report was refused. `site-watch.mjs` read the live site as up.

**Open.** A real alert has not been seen on the live site: nothing was broken there on purpose.
