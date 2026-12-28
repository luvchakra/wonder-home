# Releases: from a pull request to the live site

A version goes live by itself as soon as Vercel has built it. **Automatic tests are off until the owner switches them on** (owner, 2026-12-27: "by default switch it off [...] I will enable it when I need it"). The switches are per app, on the portal's CI/CD page: <https://wonderapps.biz/dashboard/cicd>. Every go-live is in a change request (`CHG-12`) with its tickets, version number and results: <https://wonderapps.biz/dashboard/tickets/changes>. Both are private. The pipeline is shared with the other WonderApps apps; the full account is `docs/releases.md` in `luvchakra/wonder-apps`.

| Switch | Default | Off | On |
|---|---|---|---|
| Run automatic tests | off | Nothing is installed or run for a release, and the test site is left as it is | They run |
| Tests can stop a release | off | The version goes live at once; the tests run beside it (`release-tests.yml`) and the owner is told of a failure | They run first (`release.yml`), and a failure stops the release |
| Check the live site | on | Nothing looks at the live site after a release | Read-only checks, signed out, beside the live version |

Whatever the switches say, a build that fails stays off the site, and a migration that can lose stored data waits for the owner. Nothing else asks (owner, 2026-12-27: "remove all these dependencies on me, unless it can destroy the website"). A pull request's own checks (`ci.yml`) still run before its merge.

## What runs when tests are on

1. Every unit test, and the full browser suite on a fresh build with a throwaway database (`scripts/release-tests.sh suites`).
2. The version on `test.home.wonderapps.biz` (`scripts/release-tests.sh site`).
3. Only when tests can stop a release: the read-only checks on the exact build that will go live, at its private address, and whether the live database has every migration.

## How a release starts

`release.yml` starts at the merge, beside Vercel's build, so the gate is usually open before the build is done and only the build is waited for. Vercel never puts a failed build live, whatever the gate says. When tests can stop a release it starts once the version is built, because they need its address.

`release-start.yml` is the second way: Vercel's "ready" signal starts the release if nothing has within 3 minutes. If tests come first, `release.yml` also starts it at the merge, and it starts the release after 12 minutes if that signal is missing. The hourly look of `release-approved.yml` starts whatever nothing else did: a release whose merge is 10 minutes old, or the tests beside a live version. After 25 minutes without a release the owner is told.

**A merge that changes nothing on the site** isn't built, gets no release and no live check, and goes out with the next one (`scripts/vercel-should-build.sh`, which asks `scripts/site-changed.mjs`; the release asks the same rule). It names the folders no page, build step or seed reads: docs, trackers, backlogs, design, tests, `.github/`. Before a page or a build step starts reading one of them, take it off that list. Anything else is built, a migration always. It compares with the version Vercel built last, so a site change is never left behind.

## What a pull request says

- `Fixes HOME-<n>` closes that ticket once the change is live. `Refs HOME-<n>` only comments on it: use that when a person or a later run still has to confirm it.
- `Founder check:` followed by steps, one per line, shows them on the change request as "Worth a look". It holds nothing.
- Ticket numbers only, never ticket text: the repository and its logs are public.

## Database changes

**A migration that can lose stored data asks the owner first.** That is any drop, truncate, delete, rename, change of type, `set not null`, an `update` that overwrites values already stored, or an upsert or `merge` that does (`on conflict … do update`). A column or table the same file adds doesn't count, but `create table if not exists` does, because the table may be there already. SQL in a `do` block, or in a function the same file creates and runs, counts. Live has no backups, and migrations go to live by hand, so nothing but this rule stands in the way:

1. Open the pull request first. Its check "Stored data" (`stored-data` in `ci.yml`, part of the required `ci` check) stays red until the owner says yes in the portal.
2. Until it is green, don't merge, and **don't run its SQL on the live database, by hand either**. SQL that would lose stored data without being a migration goes into one first. Removing the test rows a session made itself isn't covered (CLAUDE.md, "Cleaning up test data").
3. The yes covers the file as it stands: edit it and it is asked again.
4. The check can't see what a function already in the database does. If a migration calls one that could change or remove stored rows, say so in the pull request and wait for the owner's yes before anyone merges it or runs it, whatever the check says. No portal question is sent for it, so ask the owner directly.
5. After a yes the check runs again by itself (`release-approved.yml`), which GitHub can start hours late. To do it at once, re-run the failed check.

Migrations that only add things need no answer. Never open a pull request with a risky migration as a trial: it sends the owner a real question.

Expand first, contract later: one release adds the new column or table; a later one, once nothing reads the old one, removes it. 

**A migration runs on the live database before its pull request is merged.** The release starts at the merge, so code merged first can be live before a migration run by hand afterwards, and nothing else checks that the live database is ready. In order:

1. Open the pull request without auto-merge, and wait until its checks are green. "Stored data" is one of them, so a change that can lose stored data has the owner's yes by then.
2. Run it on the test database: Actions → Test environment database → Run workflow on the pull request's branch, `migrate`.
3. Run the same file, unchanged, on live, with its history row under the file's own name.
4. Merge. After step 3 never edit the file, not even its name: a further change is a new migration.

It must therefore work with the code that is live now as well as with the new code.

What checks this keeps working as before. The merge runs `test-env.yml` again, which finds nothing left to apply. The daily "Migration drift" check looks for files on `main` that live doesn't have, so a migration that is on live early is fine; it compares names only, which is why an edited file would go unnoticed. If the pull request is dropped after step 3, say in it what stayed on live.

## The test site

- `release-test-site.yml` adds one commit to branch `test` whose files are exactly the version's (`scripts/release-test-site.mjs put`). Nothing is merged or rewritten, and a version older than what is there is not put back. It is one more Vercel deployment, and happens only when tests run. With tests off, start it by hand (Actions → Release test site) to bring the test site up to date.
- The checks are in `e2e-release/` (`playwright.release.config.ts`). `signed-in.spec.ts` makes its own account and household and deletes them; the sample family and the shared sign-ins are never touched, and the seed is never run. `live.spec.ts` only reads, and is the one file that runs on the live site, where it opens each page once, on a phone, without pictures or fonts.
- **Getting past Vercel's sign-in.** It stays on for everyone. Vercel → project → Settings → Deployment Protection → Trusted Sources has a rule for GitHub Actions: the token must be for `luvchakra/wonder-home`, branch `main`, workflow `release.yml` or `release-tests.yml`. It opens the test site and the builds about to go live (environments `preview` and `production`). GitHub signs the token for a few minutes, so no key is stored (`scripts/release-way-in.mjs`), and it never follows a redirect (`e2e-release/site.ts`). Renaming either workflow means changing the rule. `locked.spec.ts` checks that a request without the token still meets the sign-in.

## Settings in Vercel

- **Repository dispatch events** on (Settings → Git), or a release whose tests come first starts 12 minutes late, and nothing backs up the others.
- **GitHub deployments** on (same page), or `release-start.yml`, when that signal hasn't come, has no address for the build and the final check can't open it when tests can stop a release.
- **"Release gate" deployment check**: a GitHub commit status, blocks the live address, production only, timeout 30 days. Added on 2026-12-27, after the first release had worked. Without a working pipeline it blocks every version: removing the check lets them through again.

## When something is stuck

- **A new version isn't going live.** The "Release gate" status on the commit says why. Pending: it waits for tests or an answer. Failed, "kept off": the site was rolled back while it was on its way; it goes out with the next release, or when `release.yml` is started again for it. Missing: `release.yml` didn't start, and `release-start.yml` should start it (above); or run it by hand with the full commit.
- **Several merges at once.** They go one at a time; if more wait, only the newest runs and it carries the others.
- **The portal is down.** Vercel → Deployments → the version → Promote. This skips the gate and leaves no change request: for emergencies only.
- **Rolling back.** The portal's CI/CD page has a Roll back button, which uses one Vercel key for this project held by the portal (HOME-87, 2026-12-27; "wonderapps portal rollback" in Vercel → Account Settings → Tokens). By hand: Vercel → Deployments → the version before → Instant Rollback.
