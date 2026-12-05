# Hosting

Reference detail moved verbatim from CLAUDE.md (2026-10-24, token-economy pass). Summary rules stay in `CLAUDE.md` under *Where it is hosted*.

## Google Cloud Run: ready but off (owner, 2026-12-05)

**Status.** The owner decided the same day to stay on Vercel Hobby for now ("i will stay with vercel hobby for now"). Production and test are both served by Vercel (see "Environments" below). Everything in this section is built and merged but serves nothing: `deploy-cloud-run.yml` skips every run until the owner runs `scripts/cloud-run/setup.sh` and saves the repository variables. It stays as the plan for when the move happens; read it as "how it would work", not "how it works".

Decision (owner, 2026-12-05: "Cloud Run"): the web app leaves Vercel for **Google Cloud Run**, one Google Cloud project, two services, both in **asia-south1 (Mumbai)** beside Supabase ap-south-1. Why: Vercel Hobby's limits (the Fluid CPU pause, 100 deployments a day) and Hobby being non-commercial, with Razorpay plans coming; Google's US$300 credit and Cloud Run's free monthly allowance.

| Service | Environment | Deployed from | Domain | Database | Instances |
|---|---|---|---|---|---|
| `wonderhome` | production | `main` | `home.wonderapps.biz` | Supabase `wonderhome` | 0 to 4 |
| `wonderhome-test` | test (`WONDERHOME_ENV=test`) | `test` | `test.home.wonderapps.biz` | Supabase `wonderhome-test` | 0 to 1 |

**Order.** Test moves first. Production moves only after test is green and the coordinator tells the owner. Until then production stays on Vercel, and the Vercel sections below still describe it. After the cutover, Vercel's project stays deployable for at least a week, so a rollback is only a DNS change back.

### How a change reaches Cloud Run

- **Image**: `apps/web/Dockerfile`, a multi-stage node 22 build of Next's standalone server (`output: "standalone"` only when `NEXT_OUTPUT=standalone`, so `next start` and the E2E suite are unchanged). It is built once per environment, because `NEXT_PUBLIC_*` values are inlined at build time; only public values are build arguments. The image sets `WONDERHOME_ENV` (production, or test) and `WONDERHOME_COMMIT_SHA` (shown on About). The root `Dockerfile` is the separate portal worker on Fly.
- **Workflow**: `.github/workflows/deploy-cloud-run.yml`. A push to `main` deploys `wonderhome`; a push to `test` deploys `wonderhome-test`. It runs one deploy per environment at a time. Each deploy builds the image, pushes it to Artifact Registry `asia-south1-docker.pkg.dev/<project>/wonderhome/web-<environment>`, and deploys a revision with **no traffic**, tagged `candidate`. Only when that revision answers `/api/v1/health/ready` with 200 does it take all the traffic. Then the service URL is checked again, and on failure traffic goes back to the revision that was serving before. A pull request that changes the Dockerfile, `next.config.ts`, the lockfile or the workflow only builds the image and checks that it boots. Until the repository variables exist, deploy runs are skipped.
- **Sign-in to Google**: Workload Identity Federation, with no JSON key. GitHub's OIDC token is exchanged for `wonderhome-deployer`, which the provider's condition grants only to repository id `1371808507` on `refs/heads/main` or `refs/heads/test`. The deployer holds `run.developer` on the two services, `artifactregistry.writer` on the one repository, and `serviceAccountUser` on the two runtime accounts. Nothing else.
- **Runtime accounts and secrets**: `wonderhome-run` reads only the `prod-*` secrets and `wonderhome-test-run` only the `test-*` ones (Secret Manager): `*-supabase-service-role-key`, `*-cron-secret`, `*-platform-admins` (`WONDERHOME_PLATFORM_ADMINS`), and `test-recipients` (`WONDERHOME_TEST_RECIPIENTS`). Every other setting lives in Platform admin as before. The owner adds secret values in the console, never in chat.
- **Repository variables** (none secret): `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_WIF_PROVIDER`, `GCP_DEPLOY_SA`, `PROD_SUPABASE_URL`, `PROD_SUPABASE_PUBLISHABLE_KEY`. Test's public values come from the existing secrets `TEST_SUPABASE_URL` and `TEST_SUPABASE_PUBLISHABLE_KEY`.
- **Setup**: `scripts/cloud-run/setup.sh`, pasted once into Google Cloud Shell. It is idempotent, and it prints the variables and the DNS records to add.

### Domains: one global load balancer

- Cloud Run domain mapping is not offered in asia-south1.
- Firebase Hosting rewrites forward only a cookie named `__session`, so Supabase's `sb-…-auth-token` cookies would be dropped and nobody could stay signed in.
- Running in a region that has domain mapping (asia-southeast1) would add a Singapore–Mumbai round trip to every database query.
- So both domains go through **one global external Application Load Balancer**: one IP, a serverless network endpoint group per service, and the host name picks the service. Plain `http://` redirects to `https://`.
- Certificates come from Certificate Manager with **DNS authorization**: a `_acme-challenge` CNAME per host proves the domain, so each certificate is active before any traffic moves. Cutover is then only the A record, with no window without HTTPS.
- Cost: about **US$18 a month** (forwarding rules are billed together up to five), plus US$0.008 per GB processed.
- DNS for `wonderapps.biz` stays on Vercel DNS. Only the `home` and `test.home` records change.
- The load balancer keeps the `Host` header and adds `X-Forwarded-For` and `X-Forwarded-Proto`. CSRF (`security/csrf.ts`) compares `Origin` with `Host` and `X-Forwarded-Host` and the configured site URL, so it is unchanged. No CDN is enabled, so nothing caches a page: `security/cache-policy.ts` headers reach the browser as before.

**Cutover, per domain (test first, production last)**
1. The `_acme-challenge` CNAME is in place, and `gcloud certificate-manager certificates describe wonderhome-<prod|test>-cert` shows `ACTIVE`.
2. The service's `run.app` URL is green: `/api/v1/health/ready` answers 200, sign-in works, and `node scripts/ui-check.mjs` passes.
3. Replace the host's Vercel record with an `A` record to the load balancer IP, TTL 60. Check over the domain.
4. Production only: add the pg_cron schedule for the two daily routes, and in the same PR remove `crons` from `vercel.json` (see below).

**Rollback**: point the record back at Vercel (`cname.vercel-dns.com`). Vercel keeps the project for at least a week after production moves.

### Background work and billing

Cloud Run's request-based billing throttles CPU once a response is sent, and WonderHome does real work in `after()`:
- the WhatsApp and HomeSend email webhooks' deferred processing;
- the dispatch route draining the retry queue;
- HomeTalk's deferred writes;
- reminder reconciliation on page load;
- needs-you, bill and finance actions.

Under request-based billing that work would stall until the next request. Both services therefore run with **CPU always allocated** (instance-based billing, `--no-cpu-throttling`), at 1 vCPU and 1 GiB.

Cost, at Tier 1 prices (US$0.000018 per vCPU-second, US$0.000002 per GiB-second; the free allowance per billing account is 240,000 vCPU-seconds and 450,000 GiB-seconds a month):
- **Production** never scales to zero in practice. pg_cron calls it every 5 minutes (dispatch) and every 15 minutes (calendar), and an idle instance lingers about 15 minutes. One instance all month is 2.59 M vCPU-seconds, about **US$47 a month** after the free allowance.
- **Test**: hourly pg_cron calls and the nightly E2E keep it up about a third of the time, about **US$15 a month**.
- **Load balancer** about US$18; Artifact Registry and Secret Manager under US$1.
- **Total about US$80 (₹6,800) a month.** The US$300 credit covers the first 90 days.

The cheaper path is a follow-up: move the `after()` work onto the delivery clock or the `jobs` queue, then switch both services to request-based billing. That brings compute close to the free allowance, about US$20 a month in all.

Min instances stay at 0. Production is warm anyway from the 5-minute calls. A cold start (an image of about 130 MB of traced server) answered its first request in 1.6 s in a local container; the Cloud Run figure is recorded in the progress note once measured.

### Daily calls on Vercel Cron

`vercel.json` keeps the two daily crons (`/api/v1/platform/retention`, `/api/v1/platform/webhook-delivery`). A pg_cron migration for them was written, then removed unapplied when the move was called off, so the routes are not double-scheduled. A real cutover adds it back and removes the Vercel crons in the same step.

### Cost, as found (owner chose Vercel, 2026-12-05)
- **As designed**, with CPU always allocated and a load balancer: about US$80 a month. This is set by the `after()` work: pg_cron's 5-minute calls keep production billing all day.
- **Lean**: move the `after()` work to the `jobs` queue or the delivery clock (about 1–1.5 sessions), switch to request-based billing, and keep the load balancer. About US$20 a month.
- **With Cloudflare plus a Worker** in front of `run.app` instead of the load balancer: about US$2–3 a month. It needs `wonderapps.biz` DNS moved to Cloudflare and a proxy that rewrites the `Host` header.

## Where it is hosted (Vercel)
Since October 2026 WonderHome lives in the Vercel account **Kunal** (team `kunals-projects-9f64757f`, `team_nGnxn1FrUI78kVpMm12R7FIF`, Hobby plan) — the account the Vercel connector is signed in to. The earlier teams (`wonder-team4`, `luvchakras-projects`) are history; older progress notes that name them are superseded.

| Vercel project | Id | Serves |
|---|---|---|
| `wonderhome` | `prj_wmkKrjqrezwGc8av9LEdjbcU46cO` | `home.wonderapps.biz` (this app, production from `main`) |
| `wonder-apps` | `prj_eAN93HE8LG4URCWU0JlhBQtokWuM` | `wonderapps.biz`, `www.wonderapps.biz` |

## Environments (2026-11-25)

| Environment | Web | Vercel environment | Branch | Database | Settings |
|---|---|---|---|---|---|
| **production** | `home.wonderapps.biz` | Production | `main` | Supabase `wonderhome` (`kqxndableyysxqhxiorz`, ap-south-1) | Platform admin in that database |
| **test** | `test.home.wonderapps.biz` | Preview (branch-scoped variables) | `test`, deployed only when pushed | Supabase `wonderhome-test` (ap-south-1) | Platform admin in that database, test credentials only |

Both are the one Vercel project `wonderhome`. Test is marked `WONDERHOME_ENV=test`, shows a **TEST** badge and sends only to `WONDERHOME_TEST_RECIPIENTS`. How to migrate, seed and reset it: `docs/test-environment.md`.

New deployment URLs end in `-kunals-projects-9f64757f.vercel.app`. Deployments made before the move still end in `-wonder-team4.vercel.app`; that is the old team's URL slug, not a second team. Call the Vercel connector **without** a `teamId`/`slug` — it then works against this team, the account's default; naming the team explicitly is refused with 403 until the connector is re-authorized for that scope. The live database is Supabase project `wonderhome` (`kqxndableyysxqhxiorz`, ap-south-1).


## Configuration lives in Platform admin

Since 2026-11-22 Vercel holds only `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` (for Vercel's own crons; since 2026-11-23 the scheduler key is also saved in Platform admin → Integrations → Background jobs → "Scheduler key", which is the Vault secret `cron_secret` pg_cron sends, and every scheduler route accepts either, `security/cron-auth.ts`), and optionally `SUPABASE_ACCESS_TOKEN`, `CSP_MODE`, `LOG_LEVEL`, `NEXT_PUBLIC_SITE_URL`, `WONDERHOME_PLATFORM_ADMINS`. Everything else, webhook secrets included, is saved in Platform admin; a variable left in Vercel is only a fallback until the value is saved there. A redeploy that loses variables then breaks nothing but the four bootstrap ones. Inventory: `docs/progress/2026-11-22-platform-config-one-place.md`.

## AI settings are not Vercel variables

WonderHome's AI key, provider and model names live only in Platform admin → AI & providers (owner, 2026-11-21). Vercel variables and GitHub secrets named `WONDERHOME_AI_*`, `WONDERHOME_SPEECH_KEY` or `WONDERHOME_GEMINI_*_MODEL` are ignored by the code and can be deleted; see `docs/external-providers.md` and `docs/progress/2026-11-21-ai-key-one-place.md`.

## Background jobs
Scheduled and batch work runs on GitHub Actions (`.github/workflows/background-jobs.yml`, since 2026-11-07), not on Vercel. Since 2026-11-23 the 5-minute delivery tick does too: pg_cron dispatches `.github/workflows/delivery-clock.yml` through the GitHub API with the token saved in Platform admin → Integrations → Background jobs (`GITHUB_DISPATCH_TOKEN`, a fine-grained token, this repository only, Actions read and write), because GitHub's own schedule runs hours late. Vercel's dispatch route (pg_cron → `/api/v1/notifications/dispatch`) stays as the fallback: one heartbeat read, then it answers while GitHub is healthy. Vercel keeps the retry queue, the daily sweeps that send notifications, inbound webhooks and everything a person waits on. It takes any moved step back by itself when GitHub's heartbeat (`platform_job_heartbeats`) goes stale. The map, the reasons and the cut-over steps are in `docs/background-jobs.md`.

## Platform staff from `WONDERHOME_PLATFORM_ADMINS` (owner, 2026-11-22)

Who may open Platform admin is set in Vercel, never in Platform admin (that would let anyone who can write the settings store make themselves staff). Value: comma-separated `email` or `email:role`, role `support`, `operator` or `owner` (no role = `operator`; `owner` is full control), e.g. `you@example.com:owner, helper@example.com:support`. Redeploy after changing it.

- Only a verified email counts: a Google sign-in, or an email-and-password account with a confirmed email. Phone-only accounts never match; two accounts sharing an email are judged separately. The email is read from the auth server, never the browser, and no account is ever created.
- Applied at sign-in, and on each person's first request after a server start (`platform/admins-variable.ts`; once per person per server, no query after that). It grants, changes the role, reactivates and, once an email is removed, suspends — only rows it made (`platform_admins.source = 'variable'`). A row added by hand (`manual`) is never touched.
- Every change is audited (`platform_admin.granted`, `.role_changed`, `.suspended`) with the email only as a fingerprint and a masked form. Entries that aren't understood are ignored, logged once without the email, and shown under Configuration health. Platform admin → Security lists staff read-only: name, masked email, role, status and source.
