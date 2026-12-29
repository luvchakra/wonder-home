# AI for every decision, phase 3: HomeTalk's grounding (2026-12-12)

## What and why
Phase 3 of the plan the owner chose on 2026-12-12 (https://claude.ai/artifact/TuZS7Uy85rGPy4pN94v6X6). Phase 2 merged and deployed as PR 664 first.

- T1, who or which one: `conversation/ground-judge.ts` `groundWithPicker`. The rules ground as before. Where they would ask "Which person did you mean?" or "Which one do you mean?", the model picks among the same candidates first, from what was said and the last four turns. The turn builds the picker (`hometalk-turn.ts` `pickReferent`) and masks people's names as roles through `minimiseContext`. The pick goes through `answerClarification`, the path a tap takes, and is grounded again. `confidenceLead` then leads the reply with "I took it as … — if not, say which." A day or time question is still asked. This adds a model call only on turns that would have asked.
- T4, which older proposal a new one replaces: `proposal-supersede.ts` `judgedSupersede`, at 0.9. Only the things' names are shown. Referrals and other actions are never touched. An exact same name still supersedes by rule.
- T5, which entry a plain correction fixes: `hometalk/entry-corrections.ts` `whichEntry`. Only when several of the speaker's own 48-hour entries fit. Names are shown as roles. Unsure means the newest, as before.
- No code change for T2/T7 (date and time arithmetic over the phrase the understanding model already read; replies already say what was assumed), T3 (the understanding model's own slot choice) or T6 (the list of what Undo can do).

## Verified
- Typecheck for core and web passes; web build passes.
- Unit tests: new `conversation/ground-judge.test.ts`, new cases in `proposal-supersede.test.ts` and `hometalk/entry-corrections.test.ts` (including that a name reaches the model only as "Child A"). The conversation, hometalk and homebrain suites pass (1,723 tests).
- Not verified against a live provider: no key in this session.

## Open
- Live eval cases and timing at p95 for the clarify-turn model call wait on a provider key.
- Phases 4–5.
