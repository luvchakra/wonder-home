# The test site's scheduled jobs get through Vercel's login (HOME-97)

**Date:** 2026-12-28 · **Kind:** fix, test environment

## Why
Vercel's login in front of the test site answered 401 to every scheduled call, so no reminder, calendar sync or matured deletion ever ran there. The owner said yes to a pass key for them.

## Done
- One automation pass key on the Vercel project, kept only in the test project's Vault (`vercel_bypass`). `scripts/test-env/migrate.mjs` puts it in each job's header.
- A nightly retention job for test, since `vercel.json` schedules that route on production only.
- The three jobs that call the site are off: each call counts toward the free hours live shares, which stood at 83%. `docs/test-environment.md` says how to switch them on.

## Verified
Each job's own command, run once by hand on the test project: reminders answered 200 (9 steps ran), calendar sync 200, retention 200, which carried out a matured deletion for an account made for it: sign-in gone, home closed. Nothing older than its window was there to delete. The retarget SQL ran twice on the test project with the same result.

## Open
- Switching the jobs on, once Vercel usage allows it.
- Calendar sync had no subscribed calendar to fetch on test.
