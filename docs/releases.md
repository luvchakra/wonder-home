# Releases: from a pull request to the live site

A version goes live by itself as soon as Vercel has built it. **Automatic tests are off until the owner switches them on** (owner, 2026-12-27: "by default switch it off [...] I will enable it when I need it"). The switches are per app, on the portal's CI/CD page: <https://wonderapps.biz/dashboard/cicd>. Every go-live is in a change request (`CHG-12`) with its tickets, version number and results: <https://wonderapps.biz/dashboard/tickets/changes>. Both are private. The pipeline is shared with the other WonderApps apps; the full account is `docs/releases.md` in `luvchakra/wonder-apps`.

| Switch | Default | Off | On |
|---|---|---|---|
| Run automatic tests | off | Nothing is installed or run for a release, and the test site is left as it is | They run |
| Tests can stop a release | off | The version goes live at once; the tests run beside it (`release-tests.yml`) and the owner is told of a failure | They run first (`release.yml`), and a failure stops the release |
| Check the live site | on | Nothing looks at the live site after a release | Read-only checks, signed out, beside the live version |

These hold a release whatever the switches say: a build that fails, a `Founder check:`, a migration that can lose stored data, something that was rolled back. A pull request's own checks (`ci.yml`) still run before its merge.

## What runs when tests are on

1. Every unit test, and the full browser suite on a fresh build with a throwaway database (`scripts/release-tests.sh suites`).
2. The version on `test.home.wonderapps.biz` (`scripts/release-tests.sh site`).
3. Only when tests can stop a release: the read-only checks on the exact build that will go live, at its private address, and whether the live database has every migration.

## What a pull request says

- `Fixes HOME-<n>` closes that ticket once the change is live. `Refs HOME-<n>` only comments on it: use that when a person or a later run still has to confirm it.
- `Founder check:` followed by steps, one per line, holds the change for the owner's answer. For prices, legal text, and anything only a person can judge.
- Ticket numbers only, never ticket text: the repository and its logs are public.

It also waits for an answer when a migration can lose or break stored data (drop, truncate, delete, rename, change of type, `not null`), or when it brings back something rolled back. There is no hosting key yet, so an approved change goes live at the next scheduled run of `release-approved.yml`, which GitHub can start hours late. To pick it up at once: Actions → Release approved → Run workflow.

## Database changes

Expand first, contract later: one release adds the new column or table; a later one, once nothing reads the old one, removes it. The test database gets a migration by itself on merge (`test-env.yml`). **Apply an added column or table to the live project before merging**, or right after: with tests off, nothing checks that the live database is ready.

## The test site

- `release-test-site.yml` adds one commit to branch `test` whose files are exactly the version's (`scripts/release-test-site.mjs put`). Nothing is merged or rewritten, and a version older than what is there is not put back. It is one more Vercel deployment, and happens only when tests run. With tests off, start it by hand (Actions → Release test site) to bring the test site up to date.
- The checks are in `e2e-release/` (`playwright.release.config.ts`). `signed-in.spec.ts` makes its own account and household and deletes them; the sample family and the shared sign-ins are never touched, and the seed is never run. `live.spec.ts` only reads, and is the one file that runs on the live site.
- **Getting past Vercel's sign-in.** It stays on for everyone. Vercel → project → Settings → Deployment Protection → Trusted Sources has a rule for GitHub Actions: the token must be for `luvchakra/wonder-home`, branch `main`, workflow `release.yml` or `release-tests.yml`. It opens the test site and the builds about to go live (environments `preview` and `production`). GitHub signs the token for a few minutes, so no key is stored (`scripts/release-way-in.mjs`), and it never follows a redirect (`e2e-release/site.ts`). Renaming either workflow means changing the rule. `locked.spec.ts` checks that a request without the token still meets the sign-in.

## Settings in Vercel

- **Repository dispatch events** on (Settings → Git), or `release.yml` never starts by itself.
- **GitHub deployments** on (same page), or `release-start.yml`, which starts a release when that signal hasn't come 12 minutes after a merge, can't find the build.
- **"Release gate" deployment check**: a GitHub commit status, blocks the live address, production only, timeout 30 days. Added only after a release has been seen to work, because without a working pipeline it blocks every one. Until then Vercel switches the live site by itself and nothing above can hold a version.

## When something is stuck

- **A new version isn't going live.** The "Release gate" status on the commit says why. Pending: it waits for tests or an answer. Missing: `release.yml` didn't start; run it by hand with the full commit and the address Vercel gave the build.
- **Several merges at once.** They go one at a time; if more wait, only the newest runs and it carries the others.
- **The portal is down.** Vercel → Deployments → the version → Promote. This skips the gate and leaves no change request: for emergencies only.
- **Rolling back.** One-click rollback isn't set up here (it needs a hosting key). Vercel → Deployments → the version before → Instant Rollback.
