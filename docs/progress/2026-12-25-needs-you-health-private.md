# "Needs you" questions about health are only for whoever is asked (2026-12-25)

**Why.** Follow-up to `2026-12-24-shared-health-no-details.md`. A "Needs you" question carries the document's title and date, and every Admin could read every question in the household. An Admin's tap could not file the document, because the document is its sender's alone. It only withdrew the sender's question. A request to approve a health entry was readable by every member.

**What.** `supabase/migrations/20261225160000_needs_you_health_private.sql`. No stored row changes, and it is safe in either order with the code.

- A question about a health document is read and answered only by the person asked. One with nobody to ask is settled by its default, as before. Bills and everything else are unchanged.
- A request to approve a health entry is read by whoever asked, whoever was asked, and the Admins.
- The daytime "1 thing needs a word" notice no longer counts somebody else's health question for an Admin (`notifications/notices.ts`).

**Tests.** `scripts/test-shared-health-rls.mjs` and `notifications/notices.test.ts`.

**Open, for the owner.** Any Admin may still approve a child's or helper's health request, so any Admin reads its summary. Limiting that to the child's guardians changes who may approve.
