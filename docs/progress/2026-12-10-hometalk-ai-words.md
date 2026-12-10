# HomeTalk's answers in the AI's words

**Owner, 2026-12-10:** "Yes, use AI for all these activities" (after a review found the model understood every
turn but rules wrote most replies).

## What changed
- `packages/core/src/homebrain/reword.ts`: `rewordWithModel` turns each line of the rules' answer into one fact,
  names as placeholders, and has the household's answer composer say it (`purpose: "reword"`), or tell back what an
  action did (`"confirm"`). `composeGrounded` validates it (one retry), and a draft that drops an amount, a clock
  time or a link is refused. Any failure, or more than 8 s, keeps the rules' words.
- `ai/model-client.ts`: `AnswerInput.purpose` adds one task line after the facts (system prompt and cache unchanged).
- `hometalk-turn.ts`: reworded are opening a screen, places, likes, relationships, the family list, calendar spans,
  day/week schedules, what's next, getaway places, HomeBrain answers the rules wrote (and the agenda summary), and
  confirmations of executed actions. The gate is the one a translated reply passes (`mayTranslate`). "Why?",
  Undo, failures, welcome and Ask-me-about-family stay WonderHome's own words. The Undo line is added after.
  Reply metadata records `reworded`, `rewordKept` and `rewordRejected` (codes only).
- Help: `talk-to-wonderhome.body.19` in eight languages.

## Verified
- `reword.test.ts`: names as placeholders, dropped detail, invention, slow model, "I've added" refused.
- vitest on homebrain, ai, conversation, help and i18n.
- `npm run eval` (544/544, unsafe 0/89).
- Typecheck, `lint:help-links` and `npm run build -w apps/web`.
- Live (Anthropic): a calendar day, a relationship and two confirmations were all said by the model, about 1.3 to 2.4 s each.

## Open
- Multi-part turns, approved actions and voice-link replies still confirm in the rules' words.
- Each reworded reply adds one model call, about 2 s.

## Balance for speed (same day, owner: "a balanced use of AI and rule based replies … the time it takes for the reply and also the quality")
Production timings (last 45 days, p50 total): a reply the rules wrote 1.6 s, one the model wrote 4.7 s. A reword adds 1 to 2 s.
- Said in WonderHome's own words, at once: what an action just did, opening a screen, places (shown as cards), and any
  reply of fewer than four lines (`worthRewording`, `REWORD_MIN_LINES`).
- Said by the model: a reply of four lines or more (a busy day, the family, a summary), and HomeBrain answers the rules wrote.
- The reword runs on the fast tier (`createAnswerComposer(…, { quick: true })`, Haiku on Anthropic), with a 3 s limit (`REWORD_BUDGET_MS`).
- HomeBrain's own answers keep the balanced tier: answering from the facts is where the model's judgement counts.
