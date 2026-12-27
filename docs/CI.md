# What runs where, and why

Pull requests get fast checks only, so a merge waits minutes, not tens of minutes.
The full browser suite runs every night against a fresh build.
A red nightly is fixed before other work merges.

| Where | When | What | Workflow |
|---|---|---|---|
| Pull request | every push to a PR branch | typecheck; ESLint on the changed app files; unit tests related to the changed core files; secret scan, P0 security suite and the deterministic AI evaluation; repo lints (migrations, PostgREST embeds, import boundaries, help links, tracker, brand); DB/RLS tests when migrations change; a production build when app code changes, followed by a check that the user guide's words are not in any client chunk. **No E2E.** | `.github/workflows/ci.yml` |
| After a merge | every push to `main`; a newer merge replaces it | the same checks in full, on **one** machine: every unit test, the **whole** lint, types, build, DB/RLS tests and query budget. Saves the caches pull requests read. The release goes live beside it and never waits. **No E2E.** | `.github/workflows/after-merge.yml` |
| Release | every version Vercel builds from `main`, only when the owner has switched tests on (off by default) | every unit test, the full Playwright suite on a fresh build with its own database, and the checks of the test site, beside the release or before it; the read-only checks of the live site have a switch of their own (`docs/releases.md`) | `release.yml`, `release-tests.yml` |
| Nightly | 03:00 IST (21:30 UTC), and by hand | the **full** Playwright suite (mobile and desktop) against a fresh build of `main` | `.github/workflows/e2e-nightly.yml` |
| Every 10 min, hourly, daily | schedule, and by hand | **background jobs, not tests**: HomeBrain keep-warm, knowledge drain, HomeSend archive and tidy, HomeBrain Sleep, calendar feeds, developer webhooks, the nightly retention sweeps. Runs core code against the live database; Vercel takes a step back when its heartbeat goes stale. See `docs/background-jobs.md` | `.github/workflows/background-jobs.yml` |
| Your machine | before merging something risky | the spec files that cover it, against a local build | `npm run test:e2e -- <spec files>` |

## Pull request CI (`ci.yml`)

`scripts/ci-scope.mjs` reads the diff and decides what runs. It has its own tests in `scripts/ci-and-e2e.test.mjs`.
Each job works that out for itself (`.github/actions/setup`).

**Few machines.** All the WonderApps repositories share twenty, and waiting for one took longer than most checks (`docs/progress/2026-12-26-release-pipeline.md`). So a machine runs several checks side by side (`scripts/ci-run.sh`, one function per check, each with its own group in the log). Don't add a job for a short check: add it to one of these. Unit tests share theirs with the production build, so a test may take 30 seconds (`vitest.config.mts`) before it counts as hung; Vitest's own 5 stopped a healthy one on #749.

- **checks**:
  - `typecheck`, with tsc's incremental cache restored from `main`;
  - `lint`: ESLint on the changed files under `apps/web`, with the content-keyed cache from `main`;
  - `repo`: the repository's own static lints, about a second together;
  - `security`: the secret scan, the P0 security suite and `npm run eval`, the deterministic golden-household gates. An Unsafe Action Rate above zero is a release blocker (CLAUDE.md);
  - `budget`: the query budget, when the database changes.
- **tests-and-build**:
  - `unit`: `vitest related` on the changed `packages/core` files, and the `scripts/` node tests when `scripts/` changed. Core tests never import the app, so a change to `apps/web` alone has no related unit test; typecheck and lint still cover it;
  - `build`: `npm run build` when app code changes, so a change that cannot build never merges and never spends a Vercel deployment slot failing (CLAUDE.md, build-slot budget).
- **db-tests** (two shards): the schema and RLS authorization suite. It tests only when `supabase/` or its test scripts change. It stays on PRs because authorization tests are P0 release blockers.
- **RLS coverage** (`scripts/test-coverage-rls.mjs`, `npm run test:rls-coverage`): part of db-tests (it matches `test-*-rls.mjs`). Fails on a new app-schema table without RLS or policy, a per-row helper or bare `auth.uid()` in a policy, an open or anon-facing policy, a SECURITY DEFINER function without `search_path` or callable by anon, and anon table grants. Known gaps are in `scripts/lib/rls-coverage-config.mjs`; see `docs/security/rls-coverage-baseline.md`. Fixing one means deleting its baseline entry (a stale entry fails too).
- **Stored data**: red until the owner approves a migration that can lose stored data (`docs/releases.md`). The name must stay.
- **ci**: the single required check. It passes when all of these passed, then shows them in the WonderApps portal.

**Why `main` is checked again.** A pull request runs only the related tests and needn't be up to date with `main`, so two that are green alone can break it together. `after-merge.yml` notices, within about ten minutes. It holds nothing back: red there is fixed before other work merges.

**A full run** means every unit test and the whole ESLint run. It happens after every merge, and on a pull request that touches any of these:
- any `package.json` or `package-lock.json`;
- any `tsconfig*.json`;
- Vitest, ESLint, Next.js, PostCSS or Playwright config;
- `vercel.json`;
- `.github/`;
- `scripts/ci-scope.mjs` itself.

Deleting a `packages/core` file also forces a full unit run, because `vitest related` cannot follow an import to a file that no longer exists.

## Supply-chain scans (`supply-chain.yml`)

A separate workflow, parallel to `ci.yml`, so it never lengthens the critical path (it is not part of the `ci` required check):
One job, on pull requests and weekly:
- **dependencies**: `scripts/audit-gate.mjs` blocks on a new high or critical production advisory; the SBOM and audit report are uploaded.
- **secrets**: gitleaks over the whole history, blocking. Fixtures that only look like secrets are listed by fingerprint in `.gitleaksignore` (one line per finding, checked by hand), so any new key still fails it.
- **code-scan**: Semgrep's open JavaScript, TypeScript, React, Node and JWT rules, weekly and by hand (Actions → Supply chain → Run workflow). An error-level finding fails it. It replaced CodeQL on 2026-12-23.

Thresholds, triage and the baseline: `docs/security/supply-chain.md`.

## Performance gates (PERF-15, 16, 17)

Details, budgets and how to add to them: `docs/performance-budgets.md`.
- **Query budget** (`ci.yml`, in `checks`, when `supabase/` or the budget files change): the hot reads' buffers, rows read and sequential scans against `perf/query-budget.json`, on the local database. Part of the `ci` check.
- **Bundle budget** (`ci.yml`, in `build`, after `check:bundle`): per-route first-load JS against `perf/bundle-budget.json`, from the same build.
- **Advisors** (`advisors.yml`, daily and on migration PRs; not in `ci`): new Supabase advisor WARNs against `perf/advisor-baseline.json`. Skips without the `SUPABASE_ACCESS_TOKEN` secret.

## Nightly E2E (`e2e-nightly.yml`)

1. **Its own database** (`scripts/e2e-local-supabase.sh`, since 2026-12-24). The Supabase CLI starts Postgres, Auth, PostgREST and Storage in Docker on the runner, applies every file in `supabase/migrations`, and the run uses it alone; it is gone when the job ends. Settings are in `e2e/local-supabase/config.toml` (kept out of `supabase/` so nothing mistakes it for a hosted project's). Starting it takes about a minute.
   - Why: on the shared `wonderhome-test` project (Free plan, smallest compute) sign-ins and saves stalled on 19, 20 and 22 December with no code change, a Supabase 504 among them. Its machine spends a run waiting for its disk, not its processor (`docs/progress/2026-12-24-nightly-own-database.md`).
   - Every night starts from the same empty database, so nothing left over from an earlier run can change one, and nothing needs cleaning up.
   - Each test has an internet address of its own (`e2e/own-address.ts`), so the app's limit of 30 sign-in attempts per address in 10 minutes stays on without the whole suite sharing one allowance. Every spec takes `test` from there.
   - Specs still name their accounts on `@e2e.wonderhome-test.internal` and reset any shared setting they change.
2. **Plan** (`scripts/e2e-plan.mjs`). The planner splits the suite into parts by **measured time**, not file count:
   - The times come from `e2e/timings.json`.
   - The whole run is one part while it fits 25 minutes.
   - Past that, a spec that alone reaches the target gets a part of its own, and the rest are balanced longest-first.
   - A spec with no timing yet counts as the slowest known one.
   - Each part gets a time budget of three times its estimate, between 10 and 60 minutes.
3. **Run** each part against a fresh `npm run build` made for that database (`NEXT_PUBLIC_*` are inlined at build time), with no build cache restored. The run uses:
   - one retry;
   - traces kept for every failure;
   - the budget passed as `--global-timeout`. When it runs out, Playwright stops starting tests and still writes its reports. Nothing is hard-killed.
4. **Summarize** (`scripts/e2e-report.mjs`). Each part's summary lists **passed / failed / flaky / skipped / not run**:
   - A test that passed only on retry is **flaky**. It is named in the summary and as a warning annotation, because it needs a root cause.
   - A test the budget never reached is **not run**, and fails the part.
   - Skipped means skipped on purpose (`test.skip`).
5. **Keep** the artifacts:
   - each part's HTML report, traces and JSON results (`e2e-<part>`, kept 14 days);
   - the night's measured seconds per spec (`timings`). Copy them into `e2e/timings.json` when the suite's shape changes.
6. **Alert.** The repository has no chat or paging integration. A failed scheduled run alerts the way GitHub does: an email to whoever last changed the workflow's schedule.

**Signed-in specs.** They create throwaway members and households in the run's own database, so they need no secrets: the `TEST_SUPABASE_*` repository secrets are no longer read by the nightly (the test environment's other scripts still use them, `docs/test-environment.md`). The repository variable `E2E_ALLOW_LIVE_PROJECT` is read by no workflow and can be deleted.

**The app server's service-role key (owner, 2026-11-08).** The nightly sets `E2E_SERVER_SERVICE_KEY=1`, so the app server Playwright starts gets `E2E_SUPABASE_SERVICE_ROLE_KEY` (the local stack's) as its `SUPABASE_SERVICE_ROLE_KEY`, which server actions such as HomeSend "Add all anyway" need. `playwright.config.ts` passes it only for a real non-production project, or production with `E2E_ALLOW_LIVE_PROJECT=1`; otherwise it stays blank. Pull-request workflows never set it.

**Start it by hand:**
- GitHub → Actions → **E2E nightly** → **Run workflow**. Optionally list spec files (`e2e/auth.spec.ts e2e/session.spec.ts`) or change the split target.
- From a session: the GitHub `run_workflow` action on `e2e-nightly.yml` with `ref: main`.

**Measured on 2026-10-16:**
- Fresh build: 70 s.
- Full suite: 304 tests in 39 s on 4 workers, so one part.
- On a GitHub runner, the whole nightly is a few minutes.
- On the run's own database (2026-12-24, a 4-core machine): 436 tests, 414 passed and 22 skipped on purpose, none failed or retried, in 2.4 minutes on 4 workers. The same suite took about 18 minutes on two workers against `wonderhome-test`.

## Local E2E before a risky merge

```bash
npm run test:e2e -- e2e/auth.spec.ts e2e/session.spec.ts             # build, then run these specs, mobile and desktop
npm run test:e2e -- e2e/auth.spec.ts --project=mobile               # one viewport

# The signed-in specs too, against their own database, as the nightly does (needs Docker):
set -a; eval "$(scripts/e2e-local-supabase.sh)"; set +a
E2E_SERVER_SERVICE_KEY=1 npm run test:e2e -- e2e/help.spec.ts
scripts/e2e-local-supabase.sh stop
```

The command:
- builds the app first;
- serves it on port 3100;
- runs the named specs.

`playwright.config.ts` pins that server to the placeholder Supabase project and blanks `SUPABASE_SERVICE_ROLE_KEY` and `WONDERHOME_AI_KEY`. So your `apps/web/.env.local`, which points at the live project, can never turn a local E2E run into requests against production data. It refuses the production project unless `E2E_ALLOW_LIVE_PROJECT=1` is set; since 2026-11-25 nothing sets it: E2E runs on the test project. If a server is already listening on 3100, Playwright reuses it, so stop your own server first.

**Run the affected specs this way before merging:**
- sign-in or session changes (`auth`, `session`, `identity`);
- permissions and role changes;
- database migrations;
- payments;
- a new cross-feature flow;
- a change to the app shell or navigation (`shell`, `landing`, `help`).

## Rules

- Never skip, disable or delete a test to make CI green.
- A red nightly is fixed before other work merges. Find the root cause; "flaky" is not one.
- A test that is flaky in the nightly gets a root-cause fix, not a higher retry count.
- Tests run on GitHub Actions or locally, never on Vercel (CLAUDE.md, build-slot budget).
