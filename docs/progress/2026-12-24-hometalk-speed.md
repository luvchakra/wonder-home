# HomeTalk answers sooner: the answer starts early and appears as it is written (14-056, 14-057)

The owner, 2026-12-24, said to continue with the second item of the agreed fix order: HomeTalk's speed.

## Where the time went

A question took three model calls in a row, not two: understanding the turn (Haiku), HomeBrain reading the question
(Haiku, added 2026-12-09), and writing the answer (Sonnet). The household's facts were also read only after the first.
On production the last two questions that went through all of it took 7.8 s and 14.3 s; nothing showed until the end.

## What changed

- **The answer starts while the turn is still being understood.** For a plain question (`mayBeForHomeBrain`),
  HomeBrain reads the facts and the question and starts writing at once. What the turn is stays the first model's
  reading; an answer started for a turn that proves to be something else is dropped, with nothing shown or recorded.
  The cost is that dropped answer.
- **The reply appears as it is written.** Whole sentences only, each put through `validateAnswer` first; the first one
  that fails ends the stream. The settled reply then takes its place. The HomeTalk screen asks for it with
  `accept: application/x-ndjson`; every other caller gets the same JSON as before.
- **No rewording after two refused drafts.** Those turns took about 11 s on production, about 3 s of it a rewording
  that ran out of time every time (4 of 4 recorded).

**Not one merged call, as 14-056 was written.** One call would have to choose the facts by rules and read requests with
a new prompt, giving up what the live-model run of the same day had just fixed. Overlapping leaves every reading as it was.

## Measured

Nine golden questions, real model, from the cloud container, three at a time. No database time is in these.

| | First words, p50 | First words, p95 | Whole reply, p50 | Whole reply, p95 |
|---|---|---|---|---|
| One after another (18 runs; nothing shows before the end in the old app) | 4.6 s | 6.2 s | 4.6 s | 6.2 s |
| Now (36 runs) | 2.8 s | 3.6 s | 3.2 s | 4.6 s |

`timings` on each reply now adds `early` and `firstWords`; read them on production once it has served some questions.

## A defect found on the way

With `answer` as the last field the model wrote, 3 of 18 replies trailed off into repeated links or `</br>`. With
`grounded` after it, none of 36 did.

## Verified

- Live model: 142 question cases (all HomeBrain ones and HomeTalk's questions), 141 passed; HT-124 missed once and
  passed 6 of 6 on repeat.
- Unit tests for the cut-anywhere draft reader, finished sentences, held words, refused sentences and the stream.
- Browser at 360 px and 1280 px on the production build, with a stand-in turn behind the real screen and stream: words
  arrive in steps, the settled reply replaces them, a failure half way shows the error and "Try again".
- Not run: a whole turn against a real database. This container holds no test-project keys (its E2E address is the
  live project, so it was not used).

## Open (14-057)

- Voice still speaks only once the reply is whole.
- Gemini and OpenAI keys, and languages other than English, get the early start but not the words as they come.
- First words at p95 are 3.6 s against the 2.5 s goal; the slow ones are questions HomeBrain's reading takes 2 s or more on.
- Test data: none was created.
