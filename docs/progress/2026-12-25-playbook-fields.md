# Playbook settings that count, and two taken off the form (02-011)

A playbook entry asked for three things nothing read: "Escalate after", "What
has to happen first" and its hours. On the live project none of the 100
entries had any of them saved (read only, 2026-12-25).

## What each does now

- **Escalate after** is "Tell the backup after (hours)", 1 to 24. When a bill,
  school or pet reminder goes unanswered, its backup is told once after this
  long instead of the policy's own wait (`notifications/backup-wait.ts`).
  Empty means the usual wait, not "never" as the old hint said. The same
  person's second channel still comes first: halfway there when the wait is
  short. Saving it makes the next delivery tick look at open reminders.
- It is offered only on entries whose reminders can reach a backup
  (`reachesBackup`), because anywhere else it would again change nothing.
- **What has to happen first** and **the hours** are off the form. Making them
  count needs a planner that runs the pure code in `household/outcomes.ts`,
  which is a new feature. `playbook_dependencies` and `operating_window` keep
  what they hold, and a save no longer overwrites either.
- The message after saving, the edit sheet's line and the guide (eight
  languages) no longer promise planning around hours or dependencies.

No migration.

## Verified

Unit tests for the waits, whole reminder passes with a sooner, later, paused
and unrelated entry, and saves that leave old values alone. Typecheck, lint,
build, bundle check, help links. In a browser at 360 px and desktop on a local
database.

## Open

Homework and pet entries made in setup are per child and per pet
(`school.homework_done.<child>`, `pets.fed.<pet>`). Reminders look
responsibilities up by the plain key, so those entries' owner and backup are
not used, and the setting is not offered on them. This was so before; done
the same day as 02-012 (`2026-12-25-own-responsibilities.md`).
