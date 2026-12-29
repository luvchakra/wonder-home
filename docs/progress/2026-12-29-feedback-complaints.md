# Send feedback is now Feedback / complaints (16-015)

Owner, 2026-12-29: "make it feedback/complaints ... add an option for complaints".

- The menu, Home card, form, Get help, Settings and Platform admin say "Feedback / complaints", in all eight languages. The form's button is "Send", and its own words speak of a message, so they fit either.
- One more kind, **A complaint**. It is stored, answered and removed like the rest. The address stays `/feedback`.
- `20261229090000_feedback_complaints.sql` widens the kind check. It changes no stored row and works with the code before it, and it runs on live before the merge.

**Verified:** type check, lints, related unit tests, the table's database tests (a complaint is kept, an unknown kind refused), a production build, and in a browser at 360 and 1280 px in every language: no sideways overflow; a complaint sent, listed for its writer and seen by staff.

**Open:** a customer ticket in the WonderApps portal for each message (the same request) comes in its own pull request.
