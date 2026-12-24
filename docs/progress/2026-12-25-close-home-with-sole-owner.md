# An owner nobody can take over from can have their data deleted

**Why** (HOME-22). "Have your data deleted" sent every owner to "Hand over
ownership". With no other adult who signs in, there was nobody to hand over to,
so the owner's profile and sign-in could never go.

**What changed**

- When nobody can take over, the owner asks like anyone else (step-up, 30 days,
  call it off any time) and the request **closes the home** when it matures.
  `supabase/migrations/20261224210500_close_home_with_sole_owner.sql` replaces
  `public.fulfill_member_deletion`; it changes no stored row.
  - **Goes**, in one transaction: everything Reset home clears
    (`public.reset_household`), the owner's own rows, profile and sign-in, and
    the sign-in of a child who belongs to no other home. Every uploaded file
    under the home joins `privacy_file_removals`, which the server empties.
  - **Stays**: the household's row, renamed "Closed home" with status `closed`,
    and what a reset keeps (plan and billing history, metering, audit trail),
    naming nobody. A helper's or another adult's sign-in is their own.
- **It waits rather than closes** while another adult who signs in is in the home
  (`is_owner`), or a payment provider still charges for the plan (`paid_plan`).
  Both are checked when asking (`deletionStanding`) and again, under a lock, on
  the day; a waiting request is tried every night and is not logged as an error.
- The screen says what closing means and what stays, in all eight languages; so
  does help.

**Choices made here, not the owner's words**: a child's sign-in goes with the
home; a paid plan is ended by the owner first instead of being cancelled for them.

**Verified** on made-up data: `scripts/test-member-deletion-rls.mjs` closes a home
with a row in every household table and checks nothing is left but the kept
tables, nobody is named, and another household is unchanged byte for byte;
`e2e/data-deletion.spec.ts` asks on screen against a local Supabase with real
Auth and Storage, at phone and desktop width.
