# A list of people for the WonderApps portal (16-022)

The owner asked for the list of users, with all the details known about each, in the WonderApps portal.

## What was done
- **One view**, `wonderapps_dashboard.users_list`: id, name, email, joined, last seen, sign-in method, source, plan, status, and `details`, a flat set of plain labels. The portal reads it live and keeps no copy.
- **Left out:** our own and test accounts (`left_out`), deleted accounts, and any account that is or may be a child's: linked to a child's place in any household, past ones included; an age under 18 recorded; or an email or phone a household recorded, or invited, for a child. An adult who shares such an address is left out with it.
- **Never in it:** passwords, tokens, codes, IP addresses, the phone number itself, anything written in the app, and health entries, even as a count.
- **`security_barrier`**: without it, a reader's own condition can run on a hidden row and show its email in an error message. This was seen on a local copy, and is in the test.
- `/legal` now says what we see about an account; before, it said only the household sees anything. `TERMS_VERSION` is `notice-2026-12-29`.
- The local test database now has the portal's role, so the migrations' own grants are tested.

## Checked
`scripts/test-users-list-rls.mjs`. With 5,000 made-up accounts on a local database: a count 0.05 s, a page of 50 about 0.5 s.

## Good to know
- "Last seen" is the latest of a recorded action, a HomeTalk message, the app being open and a sign-in. Counts cover what is still kept: old messages are deleted.
- There is no consent to marketing emails to show, because WonderHome sends none. "Reminder emails" is the person's own setting.
- Somebody under 18 whom no household has recorded can't be told from an adult.
- Platform admin's own people list writes an audit row for each view. The portal's reads don't: they are read-only here.

## Open
Run on live just before the next planned release.
