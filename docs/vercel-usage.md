# Vercel usage: staying inside the free plan

WonderHome runs on Vercel's free (Hobby) plan. The allowance that matters is **Active CPU: 4 hours in any 30 days**. Over it, the site is paused until someone acts. Each day's use drops off 30 days later.

## Checking it
- `VERCEL_TOKEN=<token> node scripts/hosting-usage.mjs --scope wonder-home-team`: one line per allowance. `LOOK` means half is used, or it would run out within 30 days at the current pace. In a Claude Code cloud container any placeholder token works (the proxy adds the real one). It runs once a day; it isn't on GitHub, because that would mean storing a Vercel key there.
- Which address uses it, last 30 minutes only on the free plan: `npx -y vercel@latest metrics vercel.function_invocation.function_cpu_time_ms --aggregation sum --group-by route --since 29m --project wonder-home --scope wonder-home-team`. The middleware is counted apart: `vercel.middleware_invocation.function_cpu_time_ms`.
- Every release's live check fails if a visitor's page view asks the server for more than 8 things (`e2e-release/live.spec.ts`).

## What a request costs (measured on live, 2026-12-27)
| Request | Middleware | Function |
|---|---|---|
| A visitor's page (`/`, `/sign-in`) | 10–30 ms | 40 ms |
| A small API answer | 10–20 ms | 10–30 ms |
| The first request on a new server | 30–40 ms | 400–570 ms |
| A file in `/_next/static` or `public/` | none | none |

So the number of requests matters more than how heavy a page is. A browser timer, a prefetch or a report runs the middleware and a function each time.

## Rules
1. No timer in the browser faster than 10 seconds, and it slows or stops when nothing happens or the tab is hidden (`chat/[threadId]/refresh-pace.ts`).
2. Nothing that a browser sends by itself on every page view (reports, beacons, "is this on?" questions). Sample it, or ask only a signed-in member.
3. A route called by machines with its own key skips the middleware (`apps/web/middleware.ts`).
4. Links are `@wonderhome/core/ui/quiet-link`, never `next/link`: a page loads in advance only when someone points at, touches or tabs to its link. Before, a signed-in screen loaded 10 to 59 pages nobody had asked for.
5. Scheduled work runs on GitHub. The database calls the site only when `wh.hosting_tick_needed` says GitHub has gone quiet or a retry is due.
6. An answer that only changes with a new version is made at build time (`/api/version`): serving it costs no server time.
7. Don't test against the live site in a loop: use a local build. Group merges, because each release opens pages on live.

## The firewall (Vercel → project → Firewall; free)
- AI crawlers: Vercel's managed list, denied, as `robots.txt` already asks (`security/exposure.ts`). Search engines and link previews get through.
- `/api/v1/security/csp-report`: denied since 2026-12-27, when a missing nonce made every page view send up to 87 reports. Keep it until live pages carry their nonces (`docs/security/csp.md`, "Open"). The site itself now asks only 1 page view in 100 to report.
