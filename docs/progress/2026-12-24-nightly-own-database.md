# The nightly E2E suite gets its own database (2026-12-24)

**Why.** The nightly failed on 19, 20 and 22 December on code that passed on the nights between: sign-ins still spinning after 15 s, saves not landing in 30 s, one Supabase 504 when a spec created its user, and the database's own statement timeout (`57014`). It ran against the shared `wonderhome-test` project, on Supabase's Free plan at the smallest compute size. #679 eased the load (two workers, one part at a time), but the run still depended on a database it shares and can't size. The owner asked for a way that stops this coming back.

**The cause, measured.** One more full run against `wonderhome-test` (51567215212), with the machine's counters sampled every 15 s: after the first four minutes it spent 81 to 88% of its time waiting for its disk, 8 to 13% working, and none held back by the host. One small read took 0.5 to 2.7 s at the median and 11 s at worst. Postgres itself read almost nothing from disk (a cache hit rate above 99.9%), so the likely reason is the machine running out of memory and swapping; that part was not measured. With much longer waits in the tests all 416 passed, but the tests took 28 minutes, and six households could not be deleted within the 8 s statement limit even after three attempts. Waiting longer was therefore not kept as the fix.

**What.** `e2e-nightly.yml` now starts its own Supabase on the runner before the build (`scripts/e2e-local-supabase.sh`): the Supabase CLI (pinned, 2.122.1) runs Postgres, Auth, PostgREST and Storage in Docker and applies every file in `supabase/migrations`. The build and Playwright use it; it is gone when the job ends. Its settings are `e2e/local-supabase/config.toml`, kept out of `supabase/` so the Supabase GitHub integration and `supabase link` never read it as a hosted project's: seed off, the app's port 3100 as site URL, and Auth's per-IP limits raised, since every request comes from 127.0.0.1 (the app's own `auth.attempt` limit still applies).

- Back to four workers; the one-part-at-a-time limit is gone, since each part has its own database.
- The clean-up step is gone: every night starts from the same empty database.
- No secrets: the nightly no longer reads `TEST_SUPABASE_*`, and reaches no hosted project, test or production.
- `wonderhome-test` stays the test environment for the `test` branch, seeding and checks run by hand.

**Verified** (a 4-core machine like a GitHub runner):
- All 257 migrations apply to the local stack; starting it takes 35 to 55 s.
- Full suite against it with four workers: 436 tests, 414 passed, 22 skipped on purpose (as on the hosted runs), none failed, none passed only on retry, 2.4 minutes. The same suite took about 18 minutes on two workers against `wonderhome-test` and failed three of the last six nights.
- The branch's own nightly run on GitHub is in the PR.

**Cost.** About a minute to start the stack, against roughly 15 minutes less of tests: fewer Actions minutes once the repository is private, not more.

**Open.** A migration that needs something only the hosted project has (a Vault secret, a real cron target) would now fail the nightly; so far every one applies. If the CLI's images are ever slow to pull, the step's time shows it.

Code: `scripts/e2e-local-supabase.sh`, `e2e/local-supabase/config.toml`, `.github/workflows/e2e-nightly.yml`; docs `docs/CI.md`.
