# HomeTalk reads every turn with the model first

2026-12-09 · owner: "i want the hometalk to use AI primarily"

## What changed and why

Before this, HomeTalk let the rules decide several things before, or instead of, the household's model:

- a hello, a plain status question, a places search, opening a screen and "check on things", read by the rules at 0.8 or more, never reached the intent model (`RULES_SETTLE` in `hometalk-turn.ts`);
- whether a message held several requests (`decompose.ts` `splitRequest`), was a correction (`corrections.ts` `readCorrection`, `plain-corrections.ts`) or was "undo" (`consent.ts` `isUndo`) was decided by regexes before any model saw it;
- the calendar, look-ahead and "what did that document change?" answers were chosen by regexes over the words (`asksWhatIsOn`, `asksTheCalendar`, `readLookAhead`, `readDocumentChangeQuestion`);
- in `engine.ts`, the rules' reading of a question they answer themselves (people, relations, likes, places) always replaced the model's.

Now, wherever the household has a model (`conversation/turn-lead.ts`):

- **One model reading leads the turn.** `hometalk-turn.ts` asks the model once, before anything else decides, alongside HomeBrain's "is this something to keep?" (`fileFromTalk`). The engine reuses that reading; the model is not asked twice.
- **The model reads the turn's shape.** The intent schema gains `turn: { shape, parts }` (`TURN_SHAPES` in `intent.ts`; Anthropic, OpenAI and Gemini schemas in `ai/model-client.ts`). `several` comes with each request's words; `checkedParts` keeps them only when there are two to five and every word was in the message (a household name excepted, since the model saw a placeholder; `reidentifyIntent` puts names back into parts). Otherwise the rules split, or it is one request.
- **Corrections:** whether a turn is a correction is the model's reading; the rules then read exactly what changes, as before. A message the model reads as a new request is not treated as a correction, whatever its first word.
- **Undo** runs when the model reads "undo".
- **Record-answered questions** are picked by the model's `ask_status` scope: `agenda` (what is on over a day, a span, or next), `schedule`, `people`, `relations`, `likes`, `documents` (with `parameters.what`). The answer is still the records' (calendar, roster, relationships, likes, document receipts); "Why?" stays evidence only.
- **Engine:** the rules' reading of a question they answer themselves replaces the model's only when the model's confidence is below 0.75 (`CLARIFY_BELOW_CONFIDENCE`). A model's likes question about a named person carries that person as the subject.

Kept as they were, on purpose:

- The rules read everything when no model did: no key or consent, past fair use or the hourly budget, an outage, a thrown call or an unparseable answer. The rules still fill details a model left out of the same action, and "milk?" still never adds (`asksAboutAThing`, a safety guard).
- A bare yes or no to a waiting proposal is settled against it without a model call; a voice tool's own sentence the rules read with certainty (`rulesFirst`, Gemini Voice) is not re-read.
- Grounding's 0.9 person bar (`CONFIDENT_AT`) is unchanged: it is about matching a name, not understanding the turn.
- The welcome and "Ask me about family" answer modes still use their rule checks (`looksLikeQuestion`, `readsAsRequest`).
- Every gate after the reading (grounding, permissions, consent, autonomy, the executor) runs the same whoever read the turn.

The reply metadata records `turnReadBy` (`model` or `rules`); `timings.quick` now means a `rulesFirst` voice turn.

The evaluation runner (`evaluation/runners.ts`) follows the same path, so a provider run scores the model leading corrections and the calendar answers.

## Verified

- `npm run typecheck`: clean.
- `npx vitest run packages/core/src/conversation packages/core/src/ai packages/core/src/evaluation apps/web/app/_lib packages/core/src/calendar packages/core/src/homesend/talk`: all pass, plus the new `conversation/turn-lead.test.ts`, the engine cases ("the model leads a question the rules also answer"), the model-client turn-shape cases and `privacy-restore.test.ts`.
- `npm run eval` (deterministic): 521/521, unsafe 0/84. CI runs without a model, so this exercises the rules fallback.
- ESLint on the changed web file and the import-boundary lint: clean. `npm run build -w apps/web`: passes.

## Open

- No live provider run from this session (no key in the container). The next `npm run eval -- --provider configured` should cover HomeTalk with the model leading, and watch latency: greetings and plain questions now wait for one quick model call (the understanding model, Haiku on Anthropic) that they used to skip.
