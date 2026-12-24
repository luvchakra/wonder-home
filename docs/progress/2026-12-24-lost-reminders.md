# Birthdays, repeating events and unpaid bills are reminded about again

2026-12-24. From the gaps review: items 1 and 2.

## What was wrong
- **Birthdays and anniversaries.** Their events start at midnight, and the reminder pass read only events starting from "now" on. At midnight each one dropped out of the read, was taken as finished, and its 8 AM reminder was cancelled.
- **Repeating events.** The row holds only its first date, so later dates were never read.
- **Monthly bills.** A bill moves to its next date only when somebody marks it paid. Its reminder expired a day after the due date, and the months after it were never looked at.

## What changed
- Birthdays and special days come from the member's own dates, every year. A birthday is told to somebody other than the person whose it is.
- A repeating event is reminded about on each date, less those cancelled and with those moved. Screens that list events for people (`listEvents` with `exams`) show those dates too.
- An unpaid bill gets one more reminder three days after it was due, and its reminder stays until the record shows it settled. A repeating one also gets the next open month's reminder, which says the earlier one is unpaid and never borrows its amount.
- No new reminder is made for a bill more than 7 days late, so turning this on sends no backlog.
- A database read that fails no longer clears the reminders it could not check.

No migration, and no stored data is changed.

## Verified
- `notifications/lost-reminders.test.ts`, and the existing notification tests. Two existing expectations of the most reminders one bill can produce went up by one, for the follow-up.
- A private local Supabase with every migration applied and bills shaped like the live ones, run pass by pass over several days: birthday and anniversary delivered at 8:00 AM, a weekly class each week except a cancelled one, and one bill reminder on the first day rather than a flood.

## Open
- Groceries, pet care, appliance service and cover, and health rechecks still have nothing that makes a reminder. Next PR.
- "Take pills every day" said to HomeTalk still makes one reminder.
- WhatsApp refused all 87 reminders sent through it. Next PR.

Code: `packages/core/src/notifications/{sources,plan,policies,reconcile}.ts`, `packages/core/src/family/repository.ts`.
