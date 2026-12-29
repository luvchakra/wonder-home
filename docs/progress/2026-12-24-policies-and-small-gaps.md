# Household policies that count, and four smaller gaps

The owner, 2026-12-24: "look for major gaps in implemented features", then "fix all
issues in parallel threads". This is the household-policies part and the
smaller gaps nobody else took.

## What was wrong, and what happens now

- **Policies (02-010).** The policy form listed WonderHome's own settings beside
  hand-written ones. Saving "AI data use" from it dropped what the household had
  unticked, which reads as "share everything". The form, its save and its
  stand-down now stay inside the `spending` category, set on the server.
  Read-only on live: nobody was affected (one "AI data use" row, saved by its
  own screen; no hand-written policy exists).
- **Spending limit.** Nothing read it. An Instamart order above it now needs a
  second tick on the review, and `placeInstamartOrder` checks again before
  anything is reserved. A total that can't be read counts as above the limit.
  The limit never replaces the OK every order needs. Amounts are decimal.
- **Allergies (25-056).** Only suggestions checked them. Planning a dish,
  changing a meal and adding a recipe to a meal now stop with who and which
  ingredient until "Plan it anyway" is ticked. The yes is for exactly those
  people and ingredients. Copy last week leaves such dishes out.
- **Quiet hours (27-026).** Notices about something that just happened (guest
  replies, chat, orders, approvals) ignored the Quiet hours card. The app shows
  them at once; push, email and WhatsApp wait on the existing retry queue until
  quiet ends. High and critical ones, and anything due within two hours, go at once.
- **Appointments (21-014).** Cancelling left the calendar entry, and moving added
  a second one. The linked entry, and only that, now moves or is cancelled.
- **A child's health reminders (21-014)** went to the child once they had a
  sign-in. They go to a guardian; to the child only when none is on record.

## Where it lives

`household/spending-limit.ts`, `meals/allergy.ts`, `meals/allergy-repository.ts`,
`(auth)/meal-actions.ts` (`allergyStop`), `_components/allergy-check.tsx`,
`notifications/deliver.ts` (`holdForQuiet`), `health/appointments.ts`
(`changeLinkedEvent`), `health/reminders.ts` (`candidatesFor`). No migration.

## Verified

Typecheck, lint, build and bundle checks, and the unit tests of every area
touched. Signed in, in a browser at 360 px and desktop, on a throwaway local
Supabase with made-up data and the Instamart stand-in: a nut dish stopped with
the slot and day kept, then planned on "Plan it anyway"; a ₹100.50 limit saved
and a ₹283 order held until its second tick; "AI data use" absent from Policies;
an appointment moved and then cancelled with its one calendar entry following.
The quiet-hours hold and the guardian's reminder are covered by unit tests
only. The local database was deleted afterwards.

## Open

- 02-011: playbook fields that nothing reads.
- 25-057: the allergy check for HomeTalk's `plan_meal` and typed ingredients.
- A notice held for quiet hours is counted as "arrived on a retry" in
  Notification delivery, because it uses the same queue.
