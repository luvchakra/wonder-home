# HomeTalk connected to the rest of the app (2026-12-23)

The owner asked for a review of all AI use, an app that is seamless for the
end user, and every AI part connected, with the improvements made without
asking. Story 04-033.

## What the review found

Behind the screen the AI was already first everywhere (PRs #655 to #671).
What was missing was the joining-up a person would notice:

| Found | Now |
|---|---|
| HomeTalk suggested the mockup family's questions ("Anaya", "Priya") to everyone | Suggestions come from the household's own records and the screen they came from (`conversation/starters.ts`, `GET …/conversation/starters`) |
| HomeTalk did not know which screen it was opened from | "This" is the bill, event, grocery item or recipe that was open, named above the message box with a ✕ (`conversation/screen-record.ts`, `navigation/last-screen.ts`) |
| Undo and what to do next had to be typed | One-tap chips after something is done (`nextStepsFor`) |
| Looking ahead lived only on the Calendar | "What should we plan for?" adds it, for adults (`ai/predictions.ts` `worthPlanning`) |
| Dish ideas lived only on Meals; asked in HomeTalk, "nothing on record" | "What can we cook tonight?" gives the same checked ideas, one tap to plan each (`meals/dish-ideas-talk.ts`, `_lib/dish-ideas.ts`, the one gated way in for both doors) |
| "What's for dinner tonight?" was answered from the calendar | Answered from the meal plan (`turn-lead.ts`) |
| Help stopped at "no answer" | It hands the question to HomeTalk |
| A person whose setting is English writing "कल" or "mañana" was asked which day | Read as tomorrow (`conversation/day-words.ts`) |

## Decisions

- The browser sends only the path it came from. The record is read by the
  server through the person's own session, so a path cannot name something
  they may not see. It goes with the first turn only, and is kept in that tab
  for 10 minutes.
- A record's name stands inside the sentence, so a name with a second sentence
  or line in it (a calendar somebody else runs) is refused.
- A reminder about the open record never records it again
  (`TurnInput.alreadyOnRecord`).
- No new "Ask AI" button anywhere (principle 13), and no guard moved to the
  model: paying, consent, health and undo rules are unchanged.
- Dish ideas are not offered over a voice link, whose scopes do not open the
  pantry.

## Verified

- Typecheck, ESLint on the changed files, unit tests of the touched areas, the
  security and lint gates, the offline evaluation (544/544, 0 unsafe), the
  production build and the bundle checks.
- The live model on single sentences: about twenty, including the suggestions
  and "remind me about this tomorrow" in Hindi, Spanish and Chinese. Not the
  full provider run.
- The HomeTalk screen in a browser at 360 px and 1280 px, and in German,
  Arabic and Hindi at 360 px, with the network answers mocked.

## Open

- Not driven signed in against a real household: this session had no test
  environment keys. The owner is testing it live.
- "What can we cook" is recognised in English and Hindi; in other languages it
  goes to HomeBrain as before.
