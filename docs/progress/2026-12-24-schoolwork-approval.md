# Schoolwork a child marks done waits for a grown-up (08-037)

**Why.** A child's "Done" on a goal has waited for a guardian or an Admin since 2026-10-20; on schoolwork it counted at once, star included. Ticket HOME-05 asked for the same rule. Its other stories are left until after launch.

**What changed**

- The child's own Done is kept as `submitted`, a status the table always had and nothing wrote; `done` now means a grown-up agreed. No stored value changed (live had none `submitted` and one `done`, which stays done).
- One place decides whose word it is, `completeSchoolItem` (`school/repository.ts`), so a tap on Home, "Mark as done" on a reminder and "mark my worksheet done" in HomeTalk follow it alike.
- Stars, streak, badges and a goal set from schoolwork count only `done`. A yes keeps the day the child did it. Waiting work is off the to-do lists and its due reminders stop; "Not yet" brings both back.
- The parent answers on Kids & School → Homework, "Waiting for you". The notice shares the goal tick's source (`goal_checkin`) and words, so no notification constraint changed, and its link now opens the place to answer (goals too). It arrives and clears right after the tap.
- Migration `20261224180000`: a trigger refuses a signed-in child writing `done`, or changing work already agreed, and an index for the delivery clock. Apply it **after** the deploy: the previous code writes a child's Done as `done`, which it refuses.

**Verified.** Unit tests for the rule, the notices and HomeTalk's reply; `scripts/test-school-rls.mjs` with a signed-in child; and in a browser against a throwaway local Supabase (`scripts/e2e-local-supabase.sh`), at 360 px and 1280 px: child sends two, parent says yes to one and not yet to the other, the star and the notices follow. The local database was deleted afterwards.

**Open.** Nothing. PR #693 deployed, then the migration was applied to live on 2026-12-24 (trigger, index and history row checked; no stored row changed).
