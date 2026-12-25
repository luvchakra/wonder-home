# WhatsApp messages and feedback are deleted on a schedule

Story 15-017 (ticket HOME-33), 2026-12-25.

## Why
Neither `whatsapp_messages` nor `app_feedback` had a deletion schedule. The
owner agreed to 2 months for messages and 1 year for feedback, and asked for
both to be configurable on the platform admin page.

## What changed
- The nightly job deletes messages 60 days after they were sent and feedback
  365 days after, whatever their status (`privacy/cleanup-platform.ts`).
- Two settings in Platform admin → Configuration → Old data. Neither offers
  "never": the point of the ticket is that these always go.
- The times are the platform's, the same for every household. A household's
  "Keep everything" is about its passed entries and doesn't hold these.
- What a message added (HomeSend item, entry, photo) stays.
- The Privacy Centre's list and Help say so in all eight languages; the list
  shows the times in force.
- If the saved settings can't be read, nothing is deleted and the run reports it.

## Open
- Production has no backups: what the first run deletes can't be brought back.

Code: `privacy/platform-retention.ts`, `privacy/cleanup-platform.ts`,
`jobs/daily.ts`, `platform/settings/registry.ts`, `apps/web/app/_lib/settings-labels.ts`.
No migration.
