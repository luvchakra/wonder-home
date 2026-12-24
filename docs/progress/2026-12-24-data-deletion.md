# Data deletion removes what it promises, and ownership can be handed over

**Why.** "Have your data deleted" (Settings → Privacy & security) blanked the
member row, languages and roles, and nothing else. The person's phone, email,
health records, chats with HomeTalk and everything they sent in stayed. An
owner was told to hand over ownership first, and nothing in the app could.

**What changed**

- `public.fulfill_member_deletion(request)` carries out one matured request in
  one transaction. It takes only a request id: the request must be a deletion,
  pending and past its date, and the owner is refused.
  - **Goes:** every row about the person (80 table.column pairs,
    `wh.member_deletion_removed()`), private calendar entries, what they sent to
    HomeSend, files, reminders and assistant notes built from any of it, and
    their sign-in when this was their only home (platform staff keep theirs).
  - **Unassigned:** bills, events, chores and so on they looked after.
  - **Stays:** the household's records and the audit trail, pointing at a member
    row emptied to "Removed member". A HomeSend item behind a shared record
    keeps an empty shell, so that record keeps Checking and Undo; a bill's or
    purchase's own document stays with it.
  - Words other people wrote that mention the person are not rewritten. The
    screen says so.
- Files are listed in `privacy_file_removals` and leave it only once Storage has
  removed them; anything refused is retried every night.
- `public.transfer_household_ownership()` and "Hand over ownership" on the same
  screen: the owner only, password or a fresh Google sign-in, to an adult who
  can sign in and isn't leaving. The old owner stays an Admin.
- **Closed on the way:** the households update policy let any Admin name
  themselves the owner through the API. `households_guard_owner` refuses it.
- An account that signs in with Google alone could never confirm a deletion (it
  has no password). A fresh Google sign-in now counts.
- The screen says what goes and what stays, in all eight languages; so does help.

**A new table can't slip past.** `packages/core/src/privacy/member-deletion.json`
classifies every reference to a member, and `scripts/test-member-deletion-rls.mjs`
fails on one nobody has decided about.

**Verified** on made-up data only: a row in every household table for two people,
one deleted, every row of the other and of another household byte for byte the
same; a realistic home; the nightly job against a local Supabase with real
Storage and Auth; `e2e/data-deletion.spec.ts` at phone and desktop width.

**On live** nobody has ever asked for deletion (read-only count, 2026-12-24), so
no earlier request left anything behind.

**Open**

- The migration needs the owner's yes before it goes to live. Until then a
  matured request waits, and handing over answers "not available yet".
- An owner with nobody to hand over to can clear the home with Reset home, but
  their own profile and sign-in stay. Closing a whole home is not built.
