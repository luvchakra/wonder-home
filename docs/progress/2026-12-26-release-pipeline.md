# Releases test themselves before going live (2026-12-26)

**Why.** The owner chose to bring all six WonderApps apps into one release pipeline. How it works: `docs/releases.md`.

**What was done**
- `/api/version`: the first 12 characters of the running commit.
- `release.yml`, `release-approved.yml`, `release-pr-closed.yml`, two reporting jobs in `ci.yml`, and `scripts/release.mjs` (an unchanged copy from wonder-apps).
- Each version goes to branch `test` by itself, is tested on the test site and then released.
- Checks in `e2e-release/`: a made-up member on the test site, and read-only ones that are safe on live.
- The tests pass Vercel's sign-in with GitHub's own short-lived token (Trusted Sources). No key is stored.

**Differences from wonder-apps**
- The push to `test` is a separate job, the only one that may write to the repository; it installs nothing.
- Events from test-site builds get their own queue group, so they can't displace a release that is waiting.
- The final check asks whether the live database has every migration. It does not open the held build's pages: that build is behind Vercel's sign-in, and only the test site was approved.

**Verified before merging.** The read-only checks against the live site (all but the version, which needs this change live); the "still locked" check against the test site; `actionlint`; the script and route tests. The workflow itself can only run from `main`.

**Open**
- "Release gate" in Vercel, once the first change request has been seen.
- Opening the held build's pages waits for the owner.
- One-click rollback needs a hosting key, which is not approved.
