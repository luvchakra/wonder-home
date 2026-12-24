# Full download: one table's check, not all 200 (2026-12-24)

**Why.** "Download full data" and "Download my data" call `household_export_rows` once for each household table. Every call checked its table name by listing every household table in the schema. On `wonderhome-test` that made it the most expensive statement by far: 20,982 calls and 5,160 s between 5 and 24 December, found while looking into the slow nightly tests. The live project has the same function.

**What.** `supabase/migrations/20261224100000_household_export_check.sql` replaces the function. It asks the catalog about the one table named, by the same rule. Signature, answers, refusals, row level security and grants are unchanged, and it is safe in either order with the code.

**Measured** on a local database, warm, one page of each of the 192 tables a member may read:

| | Before | After |
|---|---|---|
| Buffers | 369,383 | 5,349 |
| Time | 448 ms | 176 ms |

**Verified.** `scripts/test-household-reset-rls.mjs`: everyone's download still equals what their own session reads, table by table, for four roles. A new test checks that every other table and view, and names that are nothing, are refused.

**Open.** The live project gets the migration only after the owner agrees.
