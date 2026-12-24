# Old data is deleted automatically (15-013)

The owner, 2026-12-24: "fix this: WonderHome doesn't delete old data
automatically", then "Keep default retention period as 2 months and make this
time period configurable in the admin portal."

## What was wrong

The nightly job hid passed entries after 90 days, but its last step only
counted what it would delete. Settled notifications waited 180 days, and what
HomeSend set aside was kept forever, files included.

## What was done

- **Default 60 days**, a choice in Platform admin → Configuration → Old data
  (`WONDERHOME_RETENTION_DAYS`: 1, 2, 3 or 6 months, a year, never). A
  household's own choice in Settings → Privacy & security still wins, and the
  picker marks the platform's default as recommended.
- **The purge deletes.** 30 days after an entry is hidden it goes for good.
- **Settled notifications and set-aside HomeSend items** are deleted directly.
  They are not hidden first, so no migration and no reader changes.
- **Safer sweep.** The old one took the first 200 households and never moved
  past them; it now walks every old row by id. Households' choices are read to
  the end rather than in one answer PostgREST may cut at 1,000 rows, which
  could have cleaned a household that asked to keep everything.

What is kept whatever its age, and why, is in `docs/data-retention.md` §11.

## Verified

- Unit tests for each rule above, including a failed read deleting nothing.
- The foreign keys that a delete cascades through, read from a database built
  from all the migrations; that is how gift plans were found.
- The live nightly runs of 20–23 December reported nothing hidden and nothing
  to delete, so nothing can be deleted for good from hidden entries before
  late January 2027.
- Not checked in a browser: the change to the screens is one more choice in a
  list staff already use, and new words in an existing card.

## Open

- School work (15-012): deleting finished work would lower a child's points.
- A place to see and bring back hidden entries (15-012).
