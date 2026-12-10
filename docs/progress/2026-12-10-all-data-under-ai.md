# Every kind of household information goes to the model by default

**Owner, 2026-12-10:** "bring all data types under ai".

## Why
A review of HomeBrain found that its model path is wired AI first everywhere, but the default
data-use consent (`DEFAULT_DATA_USE`) sent only `general` and `child` facts. A question about a bill,
a health record, where someone is or a private message therefore never reached the model:
`homebrain/turn.ts` saw the answering fact was withheld and answered from the facts alone.

Production (`wonderhome`, read 2026-12-10): of the 37 HomeTalk turns in the last 30 days that reached a
provider, 7 answers were model-written, 14 deterministic and 14 had no HomeBrain answer. Only one of 78
households had saved its own data-use choice, and it already allowed every class. The Anthropic key was
refused 69 times from 14 to 20 Nov and replaced on 22 Nov; no alert is open now.

## What changed
- `ai/privacy.ts`: `DEFAULT_DATA_USE.allowedClasses` is every class but `credential`
  (`general`, `child`, `health`, `financial`, `location`, `private_message`). Names still leave as
  placeholders, retention stays off, credentials never leave, and a saved narrower choice is kept.
- `hometalk-turn.ts`: each reply's metadata now carries `brainRead` (`model` or `rules`) and
  `brainReadMs`, so a question reader that missed its 3.5 s budget is visible.
- Help (`help.guide.privacy.body.4`, eight languages) says every kind is on from the start and can be unticked.
- Tests that pinned the old default now check both: the default sends, a narrower consent withholds.

## Verified
`vitest` on ai, homebrain, conversation, voice, voicelink, evaluation and help (all pass); `npm run eval`
(544/544, unsafe 0/89, privacy 71/71); typecheck; `lint:help-links`.

## Note
`architecture/SECURITY-BASELINE.md` asks that household consent be represented before sensitive content is
sent. It is represented as this default, which the Settings → AI Assistant screen shows and an Admin can untick.
