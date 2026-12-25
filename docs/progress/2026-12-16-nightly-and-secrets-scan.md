# Nightly E2E and the weekly secrets scan back to green (2026-12-16)

The owner asked for every failing workflow on `main` to be fixed. State on 2026-12-16:

| Workflow | Was | Cause | Now |
|---|---|---|---|
| E2E nightly | red every night since 2026-12-06 | three causes, below | fixed here |
| Supply chain `secrets` (weekly) | red every scheduled run since 2026-11-03 | 29 old fixture findings in the full-history scan | fixed here |
| Migration drift | red 2026-12-13 to 16 | `20261122150000_homesend_decision_measures` missing from the live history | green since the 10:29 UTC run on 2026-12-16; nothing to change |
| CI `unit-tests` | red on two pushes on 2026-12-12 | fixed by the next pushes that day | green |
| Delivery clock | one "failed at startup" on 2026-12-07 19:25 UTC | a single GitHub start-up failure among the five-minute runs | green; nothing to change |

## E2E nightly

1. **Gemini Live cases never found their button** (every night from 2026-12-06). The test project `wonderhome-test` has no WonderHome Google key in Platform admin, so Gemini Live was "not_google" and the button read "Start a voice conversation with WonderHome". `hometalk-talk-button.spec.ts` now gives its household a made-up voice key; it is never sent, because these cases refuse the microphone and Gemini Live opens the microphone before it asks for a session.
2. **The run outgrew its 10-minute budget.** `e2e/timings.json` was stale (no timing for `screens.spec.ts` and six other specs), so `e2e-plan.mjs` estimated 2 minutes and gave 10; the suite now takes about 10, and on 2026-12-16 it was cut off with tests not run. Refreshed from the 2026-12-13 and 2026-12-16 reports (larger of the two per spec): estimate 8, budget 24.
3. **Sign-in waited 5 s.** Six specs expected the sign-in form to land within Playwright's default 5 s. The trace from 2026-12-16 shows the sign-in request still in flight at 5 s (the action answers with the signed-in page rendered, every read a round trip to ap-south-1, four workers at once). They now wait `SIGN_IN_TIMEOUT` (15 s, `e2e/sign-in-timeout.ts`); a failed sign-in still fails.

Still to watch: on 2026-12-16 one write in `screens.spec.ts` hit the database's statement timeout (`57014`) and the "Needs you" tap waited past 15 s. Both point at the test project being slow under the full run, not at the product. If they recur after this change, look at the test project's load during the run (reset-home's household deletes run alongside) before touching the tests.

## Secrets scan

The push-time scan reads only new commits; the weekly one reads the whole history and every branch (784 commits). Every one of its 29 findings was checked by hand and is a test value: fake career-site keys, idempotency keys, JWTs with no real signature, the Alexa test certificates' throwaway keys, placeholder model keys, and the fake AWS key on `scratch/secret-gate-proof` that proved the gate. `.gitleaksignore` lists them by fingerprint. Verified with gitleaks 8.24.3 over all branches: 29 leaks before, none after.

Nothing needs rotating. `scratch/secret-gate-proof` can be deleted by the owner; it holds only that proof commit.

## Verified

Type check of the touched specs, `npm run lint:secrets`, `playwright test --list`, gitleaks over the full history. The specs themselves need the test project's secrets, which only the nightly has; the next nightly is the check.
