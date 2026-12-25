# Send feedback (16-015)

The owner, 2026-12-23: "create option for users to provide feedback on the features, functionalities, idea, issues, comments of the application".

## What was done

- **`/feedback`**, reached from More → Help, the account menu (the desktop door, as Get Help is) and the end of Get help. A person picks the kind (about a feature, an idea, a problem, a comment) and the part of the app, and types only the words. Only parts they are offered are listed, so a child is not asked about Bills.
- **What you've sent**, below the form: where each stands (Sent, Being looked at, Planned, Done, Not planned) and any reply. Reworded while still Sent; removed for good at any time.
- **Platform admin → Feedback** (`feedback.manage`: support, operator, owner): New, In hand and Closed, a status and a reply for each. Unread feedback raises a Needs you on Overview, as something to read, never as a problem.
- **`public.app_feedback`** (`20261223110000_app_feedback.sql`): the writer alone reads a row, not even the household's Admins; status and reply have no session grant; twenty a day per person, held by a trigger. It goes with the household on a reset or deletion and is in the owner's full download only for what they wrote themselves.
- Words in all eight languages, a Get help section and an FAQ.

## Decisions

- **Not in HomeTalk yet.** "Open feedback" would add a screen to the model's prompt, which needs an evaluation run and a release record. The menus reach it.
- **The `/` first-load cap moved from 211,500 to 214,000 bytes** (`perf/bundle-budget.json`), by hand rather than with `--update`, which would have added 11 KB of room. Home gained no code: `/` was 0.9 KB under its cap, and two new pages made the bundler cut the same shared code into three chunks instead of two, which compresses slightly worse.

## Verified

- Unit tests for the lists, the words, refusals and the staff capability; `scripts/test-app-feedback-rls.mjs` for who reads, rewords, removes and the daily limit; the reset, coverage and tenant-isolation database tests.
- In a browser at 360 px and 1280 px on the production build, against a local Postgres and PostgREST with every migration: send, refuse an empty one, reword, answer as staff, see the reply, remove. No horizontal overflow.

## Open

- The migration must be applied to the live project. Until then the screen says feedback isn't switched on yet and nothing else changes.
- 16-016: tell the sender when they get a reply. Today it shows on Send feedback only.

## Where it lives

`packages/core/src/feedback/`, `apps/web/app/feedback/`, `apps/web/app/platform-admin/feedback/`, `packages/core/src/i18n/messages/areas/feedback/`.
