# Reminders go to whoever each child's and pet's responsibility names (02-012)

Setup writes homework, the school bag and pet care once per child and per pet
(`school.homework_done.<child>`, `pets.fed.<pet>`). Reminders only looked for
the plain key, so the owner, backup and "Tell the backup after" on those
entries were saved and ignored.

## What it does now

- A school or pet reminder looks up that child's or pet's own entry first,
  then the shared one (`household/own-outcome-key.ts`, used by setup too).
- Its owner is reminded, its backup is told if nobody answers, after its own
  wait. The setting is offered on these entries.
- **A child who owns the entry is not reminded.** That rule was already there
  and tested ("never asks the child herself"). Setup's words are that the
  child owns it "with <adult> keeping an eye on it", so the adult named as
  backup gets the reminder. Before, it went to any guardian. "Tell the backup
  after" is not offered there: the backup already hears first.
- A responsible person set on the pet care record itself still comes first.
- Two children or two pets whose names make the same key (the same name, or
  names with no Latin letters) use the shared entry, never each other's.

No migration.

## Verified

Whole reminder passes in unit tests: a pet's own owner, backup and wait, the
other pet left alone, a child-owned entry, an adult holding one child's
homework. Typecheck, lint, build, bundle check, help links, and the form in a
browser at 360 px and desktop on a local database.

## Open

The key holds the name used at setup, so after a child or pet is renamed the
shared entry answers until the responsibility is set again.
