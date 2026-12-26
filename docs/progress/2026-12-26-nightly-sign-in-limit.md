# The nightly ran into the sign-in limit (2026-12-26)

**What happened.** The nightly on `main` (run 51877622176) failed 8 tests on the desktop size, each at sign-in and on both attempts: `reset-home`, `screens`, `sign-out` (5) and `speed-regressions`. The page said "WonderHome is pausing for a few minutes".

**Why.** The app allows 30 sign-in attempts per internet address in 10 minutes (`auth.attempt`), and it worked as intended. On the runner every test comes from 127.0.0.1, so the whole suite shared that allowance. #712 and #713 added specs that sign a fresh person in for every test, and the total passed 30. Nothing was wrong in the app.

**What.** `e2e/own-address.ts` gives each test its own address through `x-forwarded-for`, as the different people the tests stand for would have. Every spec takes `test` from it, and `scripts/ci-and-e2e.test.mjs` fails if one doesn't. The limit itself is unchanged and still on during the run. On the live site Vercel sets that header, so nobody can choose theirs.

**Verified.** The full suite on GitHub from the branch; the run is in the PR.
