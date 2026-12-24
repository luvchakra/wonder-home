# HomeTalk keeps nothing before the yes, moves events, hands over responsibilities and keeps guests (2026-12-24)

Story 04-036, gaps 6 and 8 of the 2026-12-24 review, plus dropped guests.

## What was wrong
- The engine returned a memory for any preference or household fact, and the web
  turn saved it even when the proposal was only waiting for a grown-up.
  Declining never removed it. Helpers had the same problem. A child was also
  asked the welcome questions about the family, and the answers were kept.
- `adjust_schedule` and `assign_responsibility` were proposed but had no
  executor for a calendar event or an outcome.
- `plan_event` read guests and nothing used them.

## What it does now
- **Memory:** a statement is returned for saving only when it is executed. A
  waiting one is saved by its approval (`approvedMemory`), in the name of the
  person who said it. Children and helpers get the welcome without questions.
- **Moves:** `conversation/calendar-move.ts` finds the event and works out its
  new time; grounding fills the ids and times itself and ignores any a model
  supplies. `moveEvent` writes only if the start is still what was shown, and
  row-level security decides who may. Undo is guarded the same way.
- **Refused at once, with where to change it:** repeating events, events from a
  subscribed calendar, and events belonging to a health appointment.
- **Responsibilities:** `conversation/duty.ts`. An Admin's to change; the old
  owner becomes backup; children are not given grown-up outcomes; left alone if
  somebody changed it meanwhile; undo restores both people.
- **Guests:** members of the household become participants, others go in the
  event's notes as "Guests: …". The reply says nobody has been invited.

## Verified
- Whole core (6972) and web (222) unit suites, typecheck, lint, build, bundle checks.
- `npm run eval`: 552/552, unsafe 0/93. Four cases added (HT-205 to HT-208); no
  existing expected answer changed.
- Real model: 13 affected cases, three runs each, 39/39.
- No migration. A read-only look at live found no saved statement from a child
  or helper, so there was nothing to remove.

## Open
- Not driven signed in through a browser: no test account was available here.
- Moving a repeating event from HomeTalk: 26-028.
- An Admin who may not see a health appointment is not told that the visible
  event they are moving belongs to one; the appointment keeps its own time.
