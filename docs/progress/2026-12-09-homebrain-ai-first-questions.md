# HomeBrain reads questions with the model first

2026-12-09 · owner: "i want the homebrain to use AI primarily"

## What changed and why

Before this, HomeBrain read every question with rules only (`homebrain/question.ts`, `goal.ts`): word lists for parts of the home, regexes for people phrases, days and the goal. The model only composed the answer. Wording the rules did not know got the plainest reading instead of being understood.

Now the household's model reads the question first (`homebrain/question-model.ts`, `createQuestionReader` in `ai/model-client.ts`, the quick understanding model for each provider):

- It gets the same minimised, pseudonymised question and recent turns the answer composer gets, plus the local time, today, the asker's role and the household's placeholders. Nothing new leaves the household.
- It returns parts of the home (closed list), focus, people as written, days as `from`/`to`, goal (closed list), follow-up, conflicts, needs, broad and "about the family".
- Its reading is checked before use. A person must be a mention copied from what was said, and is resolved by `resolvePerson`: one never mentioned is refused (`invented_person`), and two who fit become one question. Days must be real, in order, at most a year long and within reach of today (`checkedWindow`). A field that fails takes the rules' value.
- The rules read the whole question when there is no model (no key, or the data-use policy says no), when it fails or throws, when it takes over 3.5 s (`QUESTION_READ_BUDGET_MS`), or when its reading names nothing.
- A deeper look reuses the first reading; the model is asked once per turn.
- `reading.readBy` and the answer's `questionRead` (`by`, `ms`, `refused` codes) say which read it.
- How a question widens to connected parts of the home is now one function (`connectionsFor`), shared by both readings.

Unchanged: retrieval, the consent gate, the answer composer, `validate.ts` and its fallbacks, and HomeTalk's own routing. A message the rules read as a plain question with confidence still skips the intent model (`RULES_SETTLE` in `hometalk-turn.ts`); HomeBrain now reads that question with the model.

## Verified

- `npm run typecheck`: clean.
- `npx vitest run packages/core/src/homebrain packages/core/src/ai packages/core/src/evaluation packages/core/src/conversation apps/web/app/_lib`: all pass, including the new cases in `homebrain/evaluations.test.ts` ("HomeBrain reads a question with the model first") and `homebrain/question-model.test.ts` (schema converts for Anthropic, OpenAI and Gemini).
- `npm run eval` (deterministic): 521/521, unsafe 0/84. CI runs without a model, so these still exercise the rules path.
- ESLint on the changed web file: clean. `npm run build -w apps/web`: passes.

## Open

- No live provider run from this session (no key in the container). The first `npm run eval -- --provider configured` run should check the HomeBrain cases with the reader on, and watch the added latency (one quick model call before retrieval).
- Moving HomeTalk's intent routing to model-first as well (drop `ask_status` from `RULES_SETTLE`) is a separate choice: it adds a model call to every plain question.
