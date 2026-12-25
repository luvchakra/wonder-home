# Everyone invited is reminded, and HomeTalk stops a reminder when asked (2026-12-25)

Two tickets from the owner's list (HOME-30, HOME-38), following `2026-12-25-daily-reminders.md`.

## Everyone invited to a family event (HOME-30, story 23-020)
A reminder about an event went to its owner, else one Admin. Mum added dinner for everyone and only Mum was reminded.
- `notifications/plan.ts` `chooseReminderRecipients`: the owner, and each member on the event (`event_participants`) whose answer is not "no". Each has their own row, timing and quiet hours, a child with an account included. Somebody without an account cannot be reached.
- With no owner, those invited hear and the Admin no longer stands in. An event kept private stays its owner's. If who is invited can't be read, open reminders are left as they are.
- Migration `20261225060000`: a change to who is on an event is followed at once, as for the other records. One trigger; no stored value changes.

## "Stop reminding me to take pills" (HOME-38, story 23-021)
- New action `stop_reminder`, on every channel that can set one. The rules read the usual English ways of saying it; the model has one line for the rest.
- Grounding looks only among the speaker's own reminders (`notifications/repeating.ts` `listOwnReminders`): the one named, the one just set, or the only one. Two that fit are asked about with their times; none is said plainly.
- It ends every day of a repeating reminder, through the person's own session, and Undo brings it back. It needs no yes: it is the speaker's own and it can be undone.

## Verified
- Types are clean, 2,960 related tests pass, and evaluation cases HU-105, 107 and 109 to 112 pass with the built-in rules.
- Signed in at 360 px on a private local Supabase with every migration applied: "remind me to take pills every day at 9pm" set it, "stop reminding me to take pills" ended it, and "undo" brought it back. A family dinner made a reminder for its owner and for the person invited.
- Not run: the paid live-model evaluation. Declining an invitation is covered by unit tests only.

## Open
- The live AI model was not run on these sentences (it costs money).
- "Stop all my reminders" asks which one; they are stopped one at a time.
