# Crash alerts

The platform's owner is told when the live app breaks (owner, 2026-12-24). Live site only: test, previews and laptops tell nobody.

## Inside the app: an email

| What broke | Heard through |
|---|---|
| A screen, action or route that threw | `onRequestError` in `apps/web/instrumentation.ts` |
| An API request answered 500 | `reportError` in `api/route.ts` |
| A save that answered "Something went wrong (reference …)" | `reportError` in `api/errors.ts` `toErrorBody` |
| A screen that broke in a signed-in person's browser | `error.tsx` / `global-error.tsx` → `POST /api/v1/security/crash` |

All of them reach `packages/core/src/observability/crash-alerts.ts`, which emails active platform owners and operators through WonderHome's own mail settings.

- **How often.** Each kind of crash (where + what) is told at once, then at most once a day while it goes on, with a count. New kinds: at most 8 a day from the server and 3 from browsers. The count is a floor: a server ignores repeats within a minute.
- **Where it is kept.** A row per kind in `platform_job_heartbeats`, step `crash.server.<id>` or `crash.browser.<id>`: `last_ok_at` is when the owner was last told, `last_error_at` when it was last seen. No new table, so no migration. Rows not seen for two months are dropped. Platform admin → Overview raises "the app broke in N places today" from the same rows.
- **With the database down**, each server emails once from memory, to the staff it last knew or `WONDERHOME_PLATFORM_ADMINS`. A server that started after the database went down has no mail settings and can't; the outside watch covers that.
- **What an alert never carries.** An address with its ids, a household, who it was, or an error's own message, unless the JavaScript engine wrote it (quoted parts removed) or it is our "createBill failed: 23514" form.
- **Not a crash:** redirects, missing pages, refusals, a closed page, a tab left open across a deployment.

## Which address

The owner changes it in the WonderApps portal's email page (owner, 2026-12-27). Just before sending a crash, helper-jobs or AI-key alert, WonderHome asks the portal (`platform/owner-emails.ts`) and sends to exactly what it answers; an empty list means switched off. With no key, an error, or no answer in four seconds, it goes to every active platform owner and operator, as before.

- The key is `PORTAL_EMAIL_KEY`, "WonderApps portal email key" in Platform admin → Integrations → Email, so the site and the GitHub jobs both have it. The portal keeps its SHA-256: change both together.
- The nightly sweep lists WonderHome's emails for that page. Its addresses are a starting value only, so a platform admin added later gets these alerts only once the owner adds them in the portal.
- Members' emails never ask, and an address from the portal never decides who is an admin.

## Outside the app: a GitHub issue

`.github/workflows/site-watch.yml` runs `scripts/site-watch.mjs`: the readiness check (app and database) every time, and the sign-in page every quarter of an hour (each page asked for uses the free plan's server time, `docs/vercel-usage.md`). Three failures in a row, about 40 seconds, open one issue, "WonderHome is down", that mentions the owner, so GitHub emails them. It closes with a comment when the site is back.

- `delivery-clock.yml` calls it every 5 minutes. Its own 15-minute schedule covers the database (which starts the delivery clock) being down; GitHub runs that schedule late, sometimes by hours.
- Vercel's bot check sometimes answers instead of the app. That run says "unknown" and changes nothing.
- If GitHub stops for over an hour, the site's own five-minute tick emails the owner that the helper jobs, and this watch, have stopped (`noteWatchStopped`).

**Not covered:** the site and GitHub down at the same time; a problem handled quietly (logged as a warning, with a fallback shown); a browser crash of someone not signed in.
