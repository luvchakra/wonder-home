# WonderHome joins the shared release pipeline (2026-12-26, changed 2026-12-27)

**Why.** The owner chose to bring all six WonderApps apps into one release pipeline, and on 2026-12-27 asked for automatic tests to be a switch, off by default, with versions going live without them. How it works: `docs/releases.md`.

**What was done**
- `/api/version`: the first 12 characters of the running commit.
- `release.yml`, `release-tests.yml`, `release-start.yml`, `release-approved.yml`, `release-pr-closed.yml`, two reporting jobs in `ci.yml`, and `scripts/release.mjs` (an unchanged copy from wonder-apps; never edit it).
- `release-test-site.yml` puts a version on the test site, only when tests are on. It is the only release workflow that may write to the repository, and it installs nothing.
- Checks in `e2e-release/`: a made-up member on the test site, and read-only ones that are safe on live.
- The checks pass Vercel's sign-in with GitHub's own short-lived token (Trusted Sources). No key is stored.

**Verified before merging.** The read-only checks against the live site (all but the version, which needs this change live); that the test site and a build's private address stay closed without the token; putting a version on a scratch copy of the repository; `actionlint`; the script and route tests. The workflows themselves can only run from `main`.

**Live on 2026-12-27.** The first release (#742, CHG-10) went from merge to live by itself, and the 10 live checks passed. The settings in Vercel are on, and "Release gate" was added after it.

**Second set of shared files, same day.** Only a migration that can lose stored data asks the owner now. The new check "Stored data" (part of `ci`) asks before the merge, because migrations here reach live by hand. A `Founder check:` is only a note.

**Third set, same day: faster.** Measured before: a pull request ran up to 16 jobs, a merge about 17 more, 10 of them main's own checks; one release waited 138 seconds for a machine. Merge to live took 201 to 264 seconds.
- The release starts at the merge, beside the build.
- A pull request's checks run on fewer machines (`scripts/ci-run.sh`), and the supply-chain scan is one job.
- `main` keeps its full check after a merge, on one machine instead of ten (`after-merge.yml`). It wasn't dropped: pull requests run only related tests and needn't be up to date with `main`, and it saves the caches they read.
- First result (#747): merge to live took 98 seconds. Its pull request ran 7 jobs and was green in 3 minutes; main's own check took under 7 minutes beside the release.
- Because the release starts at the merge, a migration now runs on live before it (`docs/releases.md`, "Database changes").
- Self-merging, which the shared files offer, is not used.

**Fourth set, same day.** "Stored data" also asks about a migration that adds rows and overwrites the ones already there. `release-start.yml` no longer runs at every merge, and `release-tests.yml` no longer listens to Vercel, so each release starts each helper once. The regular look of `release-approved.yml` starts a release, or the tests beside one, that nothing else started.

**Fifth set, same pull request.** "Stored data" also catches a column dropped, renamed or retyped without the word `column`, more kinds of drop, and SQL in functions the same file creates and runs. What a function already in the database does is a written rule instead. The live check uses the Chrome already on GitHub's machines.

The pull request showed a fault of the third set: a test that loads every language's words passed Vitest's 5 seconds, because the production build now runs on the same machine. A test may now take 30.

**Open**
- The first run with tests on.
- The Roll back button has its hosting key since 2026-12-27 (HOME-87). The owner tried it on 2026-12-28: the version before went live, then the current one was put back, with no new build.
