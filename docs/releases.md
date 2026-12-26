# Releases: from a pull request to the live site

Every change goes through five stages and goes live by itself when they pass. Every go-live has a change request (`CHG-12`) in the WonderApps portal with its tickets, version number and test results: <https://wonderapps.biz/dashboard/tickets/changes>, stages at <https://wonderapps.biz/dashboard/cicd>. Both are private. The pipeline is shared with the other WonderApps apps; its own account is `docs/releases.md` in `luvchakra/wonder-apps`.

| Stage | What happens here | Where |
|---|---|---|
| Checks | The pull request's checks | `ci.yml` (`report-start` and `report` tell the portal) |
| Test site | Every unit test, the full browser suite on a fresh build with a throwaway database, then the version itself on `test.home.wonderapps.biz` | `release.yml` |
| Final check | The live database has every migration the version needs. The pages of the build that will go live are not opened yet (below) | `release.yml` |
| Go live | The commit status "Release gate" turns green and Vercel switches `home.wonderapps.biz` | `release.yml` |
| Live check | Read-only checks of the live site, signed out | `release.yml` |

A failure at any stage stops the change; before "Go live" the live site is untouched. That holds only once the Vercel project has the "Release gate" deployment check (below). Until then Vercel switches the live site as soon as it has built, and the pipeline only reports.

## What a pull request says

- `Fixes HOME-<n>` closes that ticket once the change is live. `Refs HOME-<n>` only comments on it: use that when a person or a later run still has to confirm it.
- `Founder check:` followed by steps, one per line, holds the change for the owner's answer after its tests. For prices, legal text, and anything only a person can judge.
- Ticket numbers only, never ticket text: the repository and its logs are public.

It also waits for an answer when a migration can lose or break stored data (drop, truncate, delete, rename, change of type, `not null`), or when it brings back something rolled back. There is no hosting key yet, so an approved change goes live at the next scheduled run of `release-approved.yml`, which GitHub can start hours late. To pick it up at once: Actions → Release approved → Run workflow.

## Database changes

Expand first, contract later: one release adds the new column or table; a later one, once nothing reads the old one, removes it. The test database gets a migration by itself on merge (`test-env.yml`). **Apply it to the live project while the test stage runs**: the final check stops a version whose migrations the live database lacks. After applying it, run Release again by hand with the same commit and address.

## The test site

- The job "Put it on the test site" adds one commit to branch `test` whose files are exactly the version's (`scripts/release-test-site.mjs put`). Nothing is merged or rewritten, and a version older than what is there is not put back. It is one Vercel deployment on top of production's.
- The checks are in `e2e-release/` (`playwright.release.config.ts`). `signed-in.spec.ts` makes its own account and household and deletes them; the sample family and the shared sign-ins are never touched, and the seed is never run. `live.spec.ts` only reads, and is the one file that runs on the live site.
- **Getting past Vercel's sign-in.** It stays on for everyone. Vercel → project → Settings → Deployment Protection → Trusted Sources has one rule for GitHub Actions: the token must be for `luvchakra/wonder-home`, branch `main`, workflow `release.yml`, and it opens the `preview` environment only. GitHub signs the token for a few minutes, so no key is stored anywhere (`scripts/release-way-in.mjs`). Renaming `release.yml` means changing the rule. `locked.spec.ts` checks that a request without the token still meets the sign-in.
- **The final check.** The build that will go live is in Vercel's `production` environment, also behind the sign-in, and the rule does not open it. If the owner allows it: add `production` to the rule's environments and set `OPEN_CANDIDATE` to `"true"` in `release.yml`.

## Settings in Vercel

- **Repository dispatch events** must be on (Settings → Git), or `release.yml` never starts.
- **"Release gate" deployment check**: a GitHub commit status, blocks the live address, production only, timeout 30 days. Added only after a change request has been seen, because without a working pipeline it blocks every release.

## When something is stuck

- **A new version isn't going live.** The "Release gate" status on the commit says why. Pending: tests are running or it waits for an answer. Missing: `release.yml` didn't start; run it by hand with the full commit and the address Vercel gave the build.
- **Several merges at once.** They are tested one at a time; if more wait, only the newest runs and it carries the others.
- **The portal is down.** Vercel → Deployments → the version → Promote. This skips the gate and leaves no change request: for emergencies only.
- **Rolling back.** One-click rollback isn't set up here (it needs a hosting key). Vercel → Deployments → the version before → Instant Rollback.
