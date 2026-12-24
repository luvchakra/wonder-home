# What runs where, and why

Pull requests get fast checks only, so a merge waits minutes, not tens of minutes.
The full browser suite runs every night against a fresh build.
A red nightly is fixed before other work merges.

| Where | When | What | Workflow |
|---|---|---|---|
| Pull request | every push to a PR branch | typecheck; ESLint on the changed app files; unit tests related to the changed core files; secret scan, P0 security suite and the deterministic AI evaluation; repo lints (migrations, PostgREST embeds, import boundaries, help links, tracker, brand); DB/RLS tests when migrations change; a production build when app code changes, followed by a check that the user guide's words are not in any client chunk. **No E2E.** | `.github/workflows/ci.yml` |
| Push to `main` | every merge | the same jobs, with **every** unit test and the **whole** lint; DB/RLS tests and the build always run. Saves the caches pull requests read. **No E2E.** | `.github/workflows/ci.yml` |
| Nightly | 03:00 IST (21:30 UTC), and by hand | the **full** Playwright suite (mobile and desktop) against a fresh build of `main` | `.github/workflows/e2e-nightly.yml` |
| Every 10 min, hourly, daily | schedule, and by hand | **background jobs, not tests**: HomeBrain keep-warm, knowledge drain, HomeSend archive and tidy, HomeBrain Sleep, calendar feeds, developer webhooks, the nightly retention sweeps. Runs core code against the live database; Vercel takes a step back when its heartbeat goes stale. See `docs/background-jobs.md` | `.github/workflows/background-jobs.yml` |
| Your machine | before merging something risky | the spec files that cover it, against a local build | `npm run test:e2e -- <spec files>` |

## Pull request CI (`ci.yml`)

`scripts/ci-scope.mjs` reads the diff and decides what runs. It has its own tests in `scripts/ci-and-e2e.test.mjs`.
The jobs run in parallel:

- **typecheck**: `npm run typecheck`, with tsc's incremental cache restored from `main`.
- **lint**:
  - ESLint on the changed files under `apps/web`, with the content-keyed cache from `main`;
  - the repository's own static lints, which are whole-repo and take about a second together.
- **unit-tests**:
  - `vitest related` on the changed `packages/core` files, run from `packages/core`;
  - the `scripts/` node tests when `scripts/` changed.

  Every unit test lives in `packages/core`, and core tests never import the app, so a change to `apps/web` alone has no related unit test. Typecheck and lint still cover it.
- **security**:
  - the secret scan;
  - the P0 security suite;
  - `npm run eval`, the deterministic golden-household gates. An Unsafe Action Rate above zero is a release blocker (CLAUDE.md).

- **db-tests**: the schema and RLS authorization suite. It runs only when `supabase/` or its test scripts change. It stays on PRs because authorization tests are P0 release blockers.
- **RLS coverage** (`scripts/test-coverage-rls.mjs`, `npm run test:rls-coverage`): part of db-tests (it matches `test-*-rls.mjs`). Fails on a new app-schema table without RLS or policy, a per-row helper or bare `auth.uid()` in a policy, an open or anon-facing policy, a SECURITY DEFINER function without `search_path` or callable by anon, and anon table grants. Known gaps are in `scripts/lib/rls-coverage-config.mjs`; see `docs/security/rls-coverage-baseline.md`. Fixing one means deleting its baseline entry (a stale entry fails too).
- **build**: `npm run build` when app code changes. It catches a change that cannot build before it merges, so it never spends a Vercel deployment slot failing (CLAUDE.md, build-slot budget).
- **ci**: the single required check. It passes when every job passed or was skipped on purpose.

**A full run** means every unit test and the whole ESLint run. It happens on every push to `main`, and on a pull request that touches any of these:
- any `package.json` or `package-lock.json`;
- any `tsconfig*.json`;
- Vitest, ESLint, Next.js, PostCSS or Playwright config;
- `vercel.json`;
- `.github/`;
- `scripts/ci-scope.mjs` itself.

Deleting a `packages/core` file also forces a full unit run, because `vitest related` cannot follow an import to a file that no longer exists.

## Supply-chain scans (`supply-chain.yml`)

A separate workflow, parallel to `ci.yml`, so it never lengthens the critical path (it is not part of the `ci` required check):
- **dependencies**: `scripts/audit-gate.mjs` blocks on a new high or critical production advisory; the SBOM and audit report are uploaded.
- **secrets**: gitleaks over the whole history, blocking. Fixtures that only look like secrets are listed by fingerprint in `.gitleaksignore` (one line per finding, checked by hand), so any new key still fails it.
- **code-scan**: Semgrep's open JavaScript, TypeScript, React, Node and JWT rules, weekly and by hand (Actions → Supply chain → Run workflow). An error-level finding fails it. It replaced CodeQL on 2026-12-23.

Thresholds, triage and the baseline: `docs/security/supply-chain.md`.

## Performance gates (PERF-15, 16, 17)

Details, budgets and how to add to them: `docs/performance-budgets.md`.
- **query-budget** (`ci.yml`, when `supabase/` or the budget files change): the hot reads' buffers, rows read and sequential scans against `perf/query-budget.json`, on the local database. Runs parallel to db-tests and is part of the `ci` check.
- **Bundle budget** (`ci.yml` build job, a step after `check:bundle`): per-route first-load JS against `perf/bundle-budget.json`, from the same build.
- **Advisors** (`advisors.yml`, daily and on migration PRs; not in `ci`): new Supabase advisor WARNs against `perf/advisor-baseline.json`. Skips without the `SUPABASE_ACCESS_TOKEN` secret.

## Nightly E2E (`e2e-nightly.yml`)

1. **Clean up** (`scripts/e2e-cleanup.mjs`). The script:
   - removes E2E accounts left by earlier runs: emails on `@e2e.wonderhome-test.internal`, older than two hours. This happens only when the test environment's project (`wonderhome-test`) is configured as the `TEST_SUPABASE_URL` / `TEST_SUPABASE_SERVICE_ROLE_KEY` repository secrets;
   - refuses the production project.

   Today's suite needs none of this. It runs against a placeholder Supabase URL and creates nothing anywhere, so this step logs "nothing to clean". Any spec that starts creating real data must:
   - create its accounts on that email domain;
   - reset any shared setting it changes in the same script, so a run killed halfway cannot break the next one.
2. **Plan** (`scripts/e2e-plan.mjs`). The planner splits the suite into parts by **measured time**, not file count:
   - The times come from `e2e/timings.json`.
   - The whole run is one part while it fits 25 minutes.
   - Past that, a spec that alone reaches the target gets a part of its own, and the rest are balanced longest-first.
   - A spec with no timing yet counts as the slowest known one.
   - Each part gets a time budget of three times its estimate, between 10 and 60 minutes.
3. **Run** each part against a fresh `npm run build`, with no build cache restored. The run uses:
   - one retry;
   - traces kept for every failure;
   - the budget passed as `--global-timeout`. When it runs out, Playwright stops starting tests and still writes its reports. Nothing is hard-killed.
   While it runs, `scripts/e2e-db-health.mjs` samples the test project every 15 seconds. The run's summary shows a table of how long one small read took and what the database's processor was doing. **CPU held back (steal)** is processor time the host did not give the database: no test, query or index can win it back.

   Against a real project the tests wait longer than usual (`playwright.config.ts`, `e2e/sign-in-timeout.ts`): they check that the right thing happens, not how fast the small test database is. Every spec deletes what it made through `e2e/clean-up.ts`, which tries again when the database cancels a slow delete and warns when it still could not.
4. **Summarize** (`scripts/e2e-report.mjs`). Each part's summary lists **passed / failed / flaky / skipped / not run**:
   - A test that passed only on retry is **flaky**. It is named in the summary and as a warning annotation, because it needs a root cause.
   - A test the budget never reached is **not run**, and fails the part.
   - Skipped means skipped on purpose (`test.skip`).
5. **Keep** the artifacts:
   - each part's HTML report, traces and JSON results (`e2e-<part>`, kept 14 days);
   - the night's measured seconds per spec (`timings`). Copy them into `e2e/timings.json` when the suite's shape changes.
6. **Alert.** The repository has no chat or paging integration. A failed scheduled run alerts the way GitHub does: an email to whoever last changed the workflow's schedule.

**Signed-in specs.** `help.spec.ts` signs in as a throwaway member it creates and deletes itself. Since 2026-11-25 the nightly runs against the test environment's own Supabase project, `wonderhome-test`, never production (the nightly on the live project slowed it for every household, #641; `docs/test-environment.md`). Configure it under GitHub → Settings → Secrets and variables → Actions:

| Name | Kind | Value |
|---|---|---|
| `TEST_SUPABASE_URL` | secret | the test project's URL |
| `TEST_SUPABASE_PUBLISHABLE_KEY` | secret | its publishable key |
| `TEST_SUPABASE_SERVICE_ROLE_KEY` | secret | its service-role key |

The workflow hands them to Playwright as `E2E_SUPABASE_*`. The repository variable `E2E_ALLOW_LIVE_PROJECT` is no longer read by any workflow and can be deleted.

Without them those specs report themselves skipped.

**The app server's service-role key (owner, 2026-11-08).** The nightly sets `E2E_SERVER_SERVICE_KEY=1`, so the app server Playwright starts gets `E2E_SUPABASE_SERVICE_ROLE_KEY` as its `SUPABASE_SERVICE_ROLE_KEY`, which server actions such as HomeSend "Add all anyway" need. `playwright.config.ts` passes it only for a real non-production project (the test project), or production with `E2E_ALLOW_LIVE_PROJECT=1`; otherwise it stays blank. Pull-request workflows never set it.

Signed-in specs need a build made for that project. `NEXT_PUBLIC_*` values are inlined at build time, server code included. The nightly builds with them, and so does `npm run test:e2e` without `E2E_SKIP_BUILD`. A placeholder build reused with `E2E_SKIP_BUILD=1` makes every sign-in fail.

**Start it by hand:**
- GitHub → Actions → **E2E nightly** → **Run workflow**. Optionally list spec files (`e2e/auth.spec.ts e2e/session.spec.ts`) or change the split target.
- From a session: the GitHub `run_workflow` action on `e2e-nightly.yml` with `ref: main`.

**Measured on 2026-10-16:**
- Fresh build: 70 s.
- Full suite: 304 tests in 39 s on 4 workers, so one part.
- On a GitHub runner, the whole nightly is a few minutes.
- Two workers since 2026-12-23: with four, the test project's small database answered plain calls in about a second and sign-ins timed out.

## Local E2E before a risky merge

```bash
npm run test:e2e -- e2e/auth.spec.ts e2e/session.spec.ts             # build, then run these specs, mobile and desktop
npm run test:e2e -- e2e/auth.spec.ts --project=mobile               # one viewport

# The signed-in specs too, against the test environment's project (TEST_SUPABASE_* in the session's environment):
E2E_SUPABASE_URL=$TEST_SUPABASE_URL E2E_SUPABASE_PUBLISHABLE_KEY=$TEST_SUPABASE_PUBLISHABLE_KEY \
E2E_SUPABASE_SERVICE_ROLE_KEY=$TEST_SUPABASE_SERVICE_ROLE_KEY E2E_SERVER_SERVICE_KEY=1 E2E_ALLOW_LIVE_PROJECT= \
npm run test:e2e -- e2e/help.spec.ts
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
