# WonderHome joins the shared release pipeline (2026-12-26, changed 2026-12-27)

**Why.** The owner chose to bring all six WonderApps apps into one release pipeline, and on 2026-12-27 asked for automatic tests to be a switch, off by default, with versions going live without them. How it works: `docs/releases.md`.

**What was done**
- `/api/version`: the first 12 characters of the running commit.
- `release.yml`, `release-tests.yml`, `release-start.yml`, `release-approved.yml`, `release-pr-closed.yml`, two reporting jobs in `ci.yml`, and `scripts/release.mjs` (an unchanged copy from wonder-apps; never edit it).
- `release-test-site.yml` puts a version on the test site, only when tests are on. It is the only release workflow that may write to the repository, and it installs nothing.
- Checks in `e2e-release/`: a made-up member on the test site, and read-only ones that are safe on live.
- The checks pass Vercel's sign-in with GitHub's own short-lived token (Trusted Sources). No key is stored.

**Verified before merging.** The read-only checks against the live site (all but the version, which needs this change live); that the test site and a build's private address stay closed without the token; putting a version on a scratch copy of the repository; `actionlint`; the script and route tests. The workflows themselves can only run from `main`.

**Open**
- The settings in Vercel (`docs/releases.md`, "Settings in Vercel") wait for the owner's yes.
- The first run with tests on.
- One-click rollback needs a hosting key, which is not approved.
