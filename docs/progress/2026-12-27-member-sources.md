# Where new members come from (HOME-99, story 16-019)

The owner asked for the source of new members in every app, shown in the WonderApps portal.

## What was done
- **In the tab.** `VisitSource` (root layout) notes the source on the visit's first public page, in `sessionStorage` only: a valid `utm_source` tag first, then the referring site, else "direct". The rules are `marketing/member-source.ts`, the same grouping in all the apps. A tag with capitals, spaces, an email address or more than 40 characters is dropped, and an id or token in the address is never kept.
- **Saving.** An email sign-up sends it with the form, because the emailed link may open in another browser. After Google (or a phone code) the same tab hands it over on the first page past the way in. The server checks every value again and calls `public.record_member_source`.
- **The database holds the rules:** once per account, only within a day of sign-up, always "share" for someone a household invited, and nothing about a child. A trigger removes the row if an account is linked to a child later.
- **Totals.** `wonderapps_dashboard.new_members_by_source`, counts by India-time day. Left out: platform admins, children, unconfirmed addresses, reserved test addresses, and ids in `wonderapps_dashboard.excluded_accounts`. The portal's role reads the view only.
- **Said plainly.** `/legal` has "How you found us"; `TERMS_VERSION` is `notice-2026-12-27`. The line above it now says "Your family's information" is never used for advertising, so the two agree. The data download has a "How you found WonderHome" section (export scope `account`).
- Event and job links shared from the app carry `share` tags that name what was shared, never who.

## Checked
Unit tests for the grouping and the server's checks; `test-member-sources-rls.mjs` (once only, a day's limit, invitation, child, portal role, deletion); `e2e/member-source.spec.ts` on a local Supabase at phone and desktop sizes.

## Good to know
- Apply the migration before the code goes live: the data download reads the new table.
- A real Google sign-in can't be automated; the browser test covers the same path with a first sign-in in the same tab.
- A child who signs up alone, with an address no household recorded, can't be told from an adult until they are linked; then their row goes.
- Members from before this, or whose browser refuses storage, read "unknown".
