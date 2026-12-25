# Reminders that come back, and Appointment events (2026-12-25)

Two tickets from the owner's list (HOME-19, HOME-28), following `2026-12-24-lost-reminders.md`.

## "Take pills every day" (HOME-19, story 23-018)
HomeTalk read the sentence as one reminder and dropped "every day".
- **Reading:** `conversation/repeat-phrase.ts` reads how often from the words (every day, every other day, every Monday and Thursday, weekdays, the 1st of every month, "for 5 days", "until Friday") into the calendar's own recurrence rule. The rules and the model both leave it in `parameters.repeat`; `settleRepeat` puts right a model that left it in the day. A time nobody said is asked for. More than one time a day is said to be one reminder each.
- **Coming back:** each day is its own `notifications` row (`notifications/repeating.ts`), sharing `decision_factors.series`. When one falls due, the delivery clock makes the next, so one waits ahead. The next is always after now: days missed are skipped, never sent late. Yesterday's leaves the list when today's arrives.
- **Ending it:** "Not needed" clears that day only. Stop repeating (Notifications), Remove reminder (Calendar) and HomeTalk's Undo end the series. No migration.
- **Also fixed:** Undo of any HomeTalk reminder set `expired`, which the recipient guard refuses to a signed-in person, so it could not cancel. It now sets `resolved`.

## Events filed as "Appointment" (HOME-28, story 23-019)
The calendar skipped every such event, expecting Health to remind. Only one a Health appointment stands behind (`health_appointments.family_event_id`) is skipped now; if that cannot be read, none is reminded about, so nothing comes twice.

## Verified
- `repeat-phrase.test.ts`, `repeating.test.ts`, evaluation cases HU-105 to HU-109 with the built-in rules; conversation, notification, evaluation, jobs, calendar, help and i18n unit tests.
- Signed in on a private local Supabase at 360 px: set by talking, undone, stopped from Notifications and removed from the Calendar; five days replayed on the real tables.

## Open
- The live AI model was not run on these sentences (it costs money). The rules read them on their own in English.
- "Stop reminding me to take pills" said to HomeTalk: done the same day (`2026-12-25-invited-and-stop-reminders.md`).
- One reminder keeps one time a day.
