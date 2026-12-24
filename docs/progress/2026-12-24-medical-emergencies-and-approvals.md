# Medical emergencies in HomeTalk, and approvals that reach an Admin (2026-12-24)

Stories 04-038 (HOME-36) and 04-039 (HOME-37).

## Medical emergencies
- `safety/medical.ts` reads chest pain, trouble breathing, a heart attack or
  stroke, someone who can't be woken, a seizure, heavy bleeding, choking, a
  snake bite and an electric shock, in all eight languages. It is part of
  `readDanger`, so it runs before any model on every door and keeps nothing.
- The answer: call 112 (the local number outside India), ask for an ambulance,
  stay with the person, don't drive yourself. No other medical advice. An
  overdose still gets its own answer; self-harm as well adds Tele MANAS.
- **A child:** a parent gets a critical alert that someone may need medical
  help, without the child's words. Naming family usually says who is ill, so it
  does not stop the alert, unless the child is the one unwell or says somebody
  did it. The day's hold from 04-037 still applies.
- **Left alone:** last week or years ago, an appointment, insurance, a pasted
  note (over 400 characters, or "in case of"), a pet, a film.

## Approvals
`conversation/referral.ts` looked for the role `admin`. The database allows only
`head`, `administrator`, `adult`, `child` and `helper`, so with no guardian on
record a child or helper was told there was no grown-up to ask, and an Admin who
was not the guardian could not answer. It now uses `head` and `administrator`.

## Verified
- Unit suites for the areas touched, the web suite, typecheck, lint, build,
  bundle checks. `npm run eval`: 563/563, unsafe 0/94 (HT-348 to HT-350 added).
- Browser on a throwaway local database: a child with no guardian said a
  grandparent had fainted (answer and parent's alert, nothing kept), then asked
  for milk; the Admin was asked, approved, and it was added. Database deleted.
- No migration.

## Open
- The rules know common ways of saying it, not every one.
- WhatsApp, Alexa and Gemini are covered by unit tests only.
