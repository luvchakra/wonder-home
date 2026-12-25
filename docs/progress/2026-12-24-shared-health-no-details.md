# "The whole household" no longer shows health details (2026-12-24)

**Why.** The health screens say that "The whole household" is for things like "unavailable 5-6pm", not the details. Every health table's read policy still gave the whole row to every member once an item had that choice: kind, notes, provider, readings and the report file.

**What.** `supabase/migrations/20261224150000_shared_health_no_details.sql`. No stored row changes.

- The details of a health item are read by its person, a child's guardian, and the people its person chose ("People I choose"). Nobody else, Admins included.
- What a whole-household appointment gives everyone else is `shared_health_busy`: who is unavailable and when. The calendar shows it as "Busy". Shared issues, records, checkups, vitals, routines and fitness have no time to share, so others see nothing.
- Closed in the same way: report readings and files, HomeSend's note of what it filed, the original file sent to HomeSend, remembered titles of health documents, and an Admin's Activity list, which named the kind of other members' health entries.
- HomeBrain and HomeTalk drop these items for other members too (`context/privacy.ts`), so a server-side reader is held to the same rule. A saved agent plan no longer carries the reason or arguments of a health step (`ai/run.ts`).
- The hint on the screen and the user guide say this in all eight languages.

The golden case HT-66 (a follow-up question) relied on a son reading his father's whole-household appointment in full. Its fixture is now shared with him by name, and its expected answer is unchanged. HT-210 is new: HomeTalk gives nobody the details of someone else's whole-household appointment.

**Safe in either order.** The old code reads fewer rows. The new code treats a missing function as nobody being unavailable.

**Left as it was.** `health_profiles` holds settings, not health information. (Admins reading every "Needs you" item was closed on 2026-12-25: `2026-12-25-needs-you-health-private.md`.)

**Tests.** `scripts/test-shared-health-rls.mjs` reads each path as another member, and the seven existing health suites now expect the row to be refused.

**Rollback.** Written at the top of the migration.
