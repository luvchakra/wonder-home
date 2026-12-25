# WonderHome — Smart Notifications

## Live Module Tracking

| # | Priority | Story ID | Story | Status | Notes |
|---|---|---|---|---|---|
| 1 | P0 | 23-001 | Reminders from real records | Done | `notifications/sources.ts` derives reminders from unpaid bills, pending school items, planned meals, the grocery list, pet care and family plans. `notifications/reconcile.ts` brings the table in line (create / update / resolve / expire), is throttled per household, and runs after any signed-in page, before the feed reads and from the daily cron. Rows carry `category`, `source_type`/`source_id` and a window. Live-verified end to end on the real project |
| 2 | P0 | 23-002 | Reminder policies and timing windows | Done | `notifications/policies.ts`: per-category presets as data (bills 3 days + due day, school evening before + morning of, meals when cooking starts from the recipe's time, groceries late afternoon, pets on the day, family an hour before). `planStages` works in the household's zone; stages are bounded (≤10, DB-checked). `reminder_preferences` holds a person's chosen preset |
| 3 | P0 | 23-003 | Idempotency, auto-cancellation and lifecycle trail | Done | The thread key plus the open-per-thread index is the dedupe key, and an unchanged reminder is never rewritten. A finished source resolves its reminder; a moved date reschedules it; a dismissed stage never returns, though a later one can. `wh.log_notification_transition` records every change of state in closed words |
| 4 | P0 | 23-004 | Quiet hours on the household's clock | Done | Fixes the UTC bug in `decide.ts`/`channels.ts`: quiet hours are read in the household's time zone, to the minute. A reminder is deferred, brought forward, or — only when urgent — breaks the quiet. The household's HomeTalk quiet-hours rule is the default for people with no setting of their own |
| 5 | P0 | 23-005 | Notification center: feed, categories, detail, actions | Done | `/notifications` reconciles first, then shows the person's own reminders most pressing first (priority → deadline → newest) under All / Action needed / Upcoming / Updates, with category chips. Each row (`ReminderRow`, an `ExpandableRow`) opens to the live record behind it — a bill's amount, due date, payee and repeat; a school item; a meal and its recipe time; a pet; a family plan — read now through the person's own session, never copied. Mark as paid goes through `finance/repository.ts`'s `markObligationPaid` (a recurring bill rolls to its next due date with history; Admins only), Mark done through `completeSchoolItem`/`markPetCareDone`; the reminder clears by reconciliation, never by editing it. The nav badge counts what is new; opening the feed marks it seen. Browser-verified at 360px and desktop |
| 6 | P0 | 23-006 | Snooze and custom reminders | Done | "Remind me later" on every open row: 15 minutes, an hour, later today, tomorrow morning, or a picked day (the next week) and time on the household's clock (`atLocal`), bounded by the database to 31 days. The confirmation names when it comes back |
| 7 | P1 | 23-007 | Notification settings | Done | `/settings/notifications`: quiet hours to the quarter hour on the household's clock, and per-kind timing (the policy's own presets, picked never typed) with an on/off each; saving reconciles so waiting reminders move at once. The per-channel cards stay below |
| 8 | P1 | 23-008 | Smart batching | Done | The grocery list is one reminder a day ("Milk, bread and eggs are running low"). A child's school things due the same day, going to the same person, are one reminder ("Aarav — 3 things for tomorrow", source `school_day`, the child), naming each item and marking all of them done through `completeSchoolItem`. It is as urgent as its most urgent item, so nothing critical hides in it. Batching is set per kind in the policy (`batching`) |
| 9 | P1 | 23-009 | Today at a glance and member-specific view | Done | Upcoming is today and tomorrow, grouped Today / Tomorrow / Later on the household's clock. Every view is only the person's own, and one responsible person gets each reminder. Settings' "What comes to you" lists the responsibilities that route reminders to this person, first or as backup, with a link to change them. Decision: no "Household" view of other people's reminders — a person's reminders are theirs, and the Admin already manages who owns what |
| 10 | P1 | 23-010 | Escalation | Done | A reminder moves through its policy's stages (bounded; `maxRemindersFor` = stages + one backup). When the policy escalates (bills after 3 h, school after 1 h, pets after 2 h) and the responsible person's last reminder has gone unanswered that long, the responsibility's backup hears once, naming who has not answered, under their own quiet hours and settings. Never again once they dismiss it; recorded as `escalated` on the unanswered reminder |
| 11 | P1 | 23-011 | HomeBrain smart digest | Done | "HomeBrain summary · Today" above the list: today's reminders, in the order they come, built from the same rows — a summary, never a second source. On unless the person turns it off (`notification_preferences.daily_digest`) |
| 12 | P1 | 23-012 | Timing learned from behaviour | Done | Off unless the person turns it on (`learn_timing`). Evidence is only them acting on a reminder itself (`acted` events, 60 days); five or more, with the middle half within two hours, moves the first reminder of that kind to their median time, on the quarter hour. Never over a timing they chose, never a "before" reminder, never past the next stage; quiet hours still apply, and the row says so only when a learned time actually moved it |
| 13 | P0 | 23-013 | Push notifications that arrive in time and only when they matter | Done | The owner, 2026-10-18 (PR #237): Web Push with VAPID (`notifications/web-push.ts`), a device per row in `push_subscriptions` (own rows only), `public/sw.js` to show it and open the right screen, and "Push on this phone" in Settings → Notifications (turn on, send a test, turn off). A push goes only to the recipient's devices, in their language, when `pushWorthSending` says it earns the interruption: critical always, high and timed reminders within a daily ceiling, low never; quiet hours hold except for critical; a newer word on the same thread replaces the older on the phone. pg_cron calls `/api/v1/notifications/dispatch` every five minutes (`deliverDueNotifications`), so a reminder lands at its time. Migration `20261018280000` live. Checked locally with a QA key pair: Chromium subscribed through Google's push service, the test push and a normal bill reminder were sent, a low one stayed in the app. Production waits on the owner: the VAPID keys on Vercel and `cron_secret` in Vault |
| 14 | P0 | 23-016 | Birthdays, repeating events and unpaid bills are reminded about again | Done | Gaps review, 2026-12-24 (PR #688). Birthday reminders were cancelled at midnight, a repeating event was reminded about on its first date only, and an unpaid monthly bill silenced every month after it. Each date now has its own reminder, an unpaid bill gets one follow-up three days after it was due, and no reminder is made for a bill more than 7 days late. `docs/progress/2026-12-24-lost-reminders.md` |
| 15 | P0 | 23-017 | Groceries, pet care, appliances and rechecks remind | Done | Gaps review, 2026-12-24 (PR #691). Each was promised and nothing made it. Groceries come from what has just run low (`groceriesRunningLow`), pet care from Care reminders on a pet in Family, appliances from their service, warranty and service-contract dates (`assetSubjects`, new kind "Home & Upkeep"), rechecks from `health/checkup-reminders.ts`. Nothing long past is brought back. Migration `20261224160000`. `docs/progress/2026-12-24-promised-reminders.md` |
| 16 | P0 | 23-018 | A reminder set in HomeTalk comes back every day | Done | HOME-19, 2026-12-25 (PR #699). "Take pills every day at 9" was one reminder. How often is read into the calendar's own rule (`conversation/repeat-phrase.ts`); each day is its own row, the next made when one falls due (`notifications/repeating.ts`), missed days skipped. Stop repeating, Remove on the Calendar and Undo end it. Open: ending one by saying so in HomeTalk. `docs/progress/2026-12-25-daily-reminders.md` |
| 17 | P1 | 23-019 | Events filed as Appointment remind | Done | HOME-28, 2026-12-25 (PR #699). Only an event a Health appointment stands behind is left to Health; any other is reminded about like the rest of the calendar. |
| 18 | P1 | 23-020 | Everyone invited to a family event is reminded | Done | HOME-30, 2026-12-25 (PR #PRNO). Only the owner, or one Admin, heard. Each member on the event who has not declined now has their own reminder, at their own timing and quiet hours (`plan.ts` `chooseReminderRecipients`). A private event stays its owner's. |
| 19 | P1 | 23-021 | HomeTalk stops a reminder when asked | Done | HOME-38, 2026-12-25 (PR #PRNO). "Stop reminding me to take pills" and "cancel my reminder to call the bank" end the speaker's own reminder (`stop_reminder`), with Undo; two that fit are asked about. |

**Status flow:** `Not Started` → `In Progress` → `Blocked` → `Done`

## Module Purpose

A notification appears because it is useful to this person at this moment, not merely because an event happened. Reminders come from real household records, go to the one person responsible, land at a time that fits the kind of thing they are about, respect quiet hours on the household's own clock, and disappear the moment the thing is done.

Source: `Smart_Notification_System_Master_Implementation.md` (2026-09-24) and its 12-screen mockup. The audit of what already existed, and the decision taken on each gap, is in `design/SMART-NOTIFICATIONS-AUDIT.md`. This module extends module 06 (Actionable Notifications) rather than replacing it.

## Epic Map

- **Epic 23-E01 — Engine:** stories 23-001 to 23-004.
- **Epic 23-E02 — Notification center:** stories 23-005, 23-006, 23-007, 23-009.
- **Epic 23-E03 — Fewer, better interruptions:** stories 23-008, 23-010.
- **Epic 23-E04 — Intelligence:** stories 23-011, 23-012.

## Dependencies

- Module 06 (decision engine, channels, lifecycle).
- The domain modules whose records are reminded about: 08 (school), 09 (groceries), 10 (meals), 11 (bills), 12 (family), 13 (pets).
- `design/SMART-NOTIFICATIONS-AUDIT.md`.

## Invariants

- **Real records only.** No reminder exists without a real record behind it, apart from a person's own HomeTalk reminder.
- **No duplicated domain data.** A reminder never copies a domain record; it names it.
- **The recipient controls state, not content.** A recipient can change a reminder's state; its content is WonderHome's.
- **AI never decides the essentials.** No model decides whether, when or to whom a reminder goes. The engine works with AI switched off.

## Module Completion Rule

The P0 engine (23-001 to 23-004) comes first. The notification center (N2) only shows what the engine decided. Intelligence (N3) only suggests, and every suggestion passes through the same policies.
