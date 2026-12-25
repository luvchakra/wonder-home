# HomeTalk's speed, what was left (14-057)

Follows `2026-12-24-hometalk-speed.md`. The owner asked for unfinished work to be continued, at no cost, so no paid
model call was made: everything here was tested with stand-ins.

## Live timings

None yet. A read-only query on 2026-12-25 found no HomeTalk reply with timings since PR 682 went live, so yesterday's
measurements have nothing to be compared with.

## What changed

- **The question is read while the records load.** Reading a question needs its words and the names in the home, never
  the records, but it waited for them. `startReading` (`homebrain/turn.ts`) now starts it first and `askHomeBrain`
  passes it on. It saves up to the time the records take: 10 ms to 3 s in earlier production turns.
- **Voice starts with the opening sentence.** `sayOpening` picks the first whole sentence out of the checked words as
  they arrive, the voice says it, and only the rest follows once the reply settles (`conversation/speech.ts`,
  `earlySpeech` in `use-live-voice.tsx`). Both ways a reply is read out, whole or as a summary, begin with that
  sentence. A reply that settles differently is said whole, and so is a danger reply. This works on HomeTalk and from
  the talk bar on other screens. Gemini Live speaks for itself and is unchanged.
- **Pause means pause.** A reply that settled after a pause used to be spoken anyway. It no longer is.
- **Live words in other languages.** The translation call is the same one as before, now streamed with an Anthropic key.
  A finished line is shown only once it passes every check against the line it translates: the same names, dates and
  amounts, no digit or markup of its own (`checkedLines`, `conversation/reply-language.ts`). The first line that fails
  ends the stream, and the whole checked reply replaces what was shown. The household's consent is asked first, as before.
- **"।" ends a sentence** when a Hindi, Marathi or Bengali reply is spoken.
- A translated reply records `ms` and `firstLineMs` in its `localized` metadata. Numbers only.

## Verified

- Unit tests: 2,486 in the core areas touched and 249 in the web app. Typecheck, web lint, boundary, service-role,
  secret and help-link lints, the security suite (12 of 12) and the offline evaluation (572 of 572) pass.
- Browser at 360 px and 1280 px on the production build, with a stand-in turn, recogniser and voice. The opening was
  said about 0.35 s into a reply that settled at 1.8 s, then only the rest. A pause cut it off and nothing more was said.
  Another screen behaved the same. Hindi lines appeared one at a time.
- After that check, the talk bar on other screens was changed to load the speech and stream code with the first spoken turn,
  which keeps Bills and HomeSend inside their page-weight budget. That last step was type-checked and built, not driven again.

## Open

- Not tested: the streamed translation and the earlier reading with a real model, a whole turn against a real database,
  and real voices on a phone.
- First words at p95 against the 2.5 s goal: read `timings.firstWords` once live has served some questions.
- Gemini and OpenAI keys still show the reply only when it is whole. Checking a change there needs paid calls.
- Test data: none was created. The temporary browser page was removed.
