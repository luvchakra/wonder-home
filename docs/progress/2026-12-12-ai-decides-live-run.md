# AI for every decision: the live-model run (2026-12-12)

The first provider run since the AI-first phases (PRs 663–668), with `WONDERHOME_AI_KEY` set in the cloud
environment: `npm run eval -- --provider configured` (Anthropic: understand claude-haiku-5-5, answer and documents
claude-sonnet-5-5), prompt `p-fb1c87ad2e3d`.

## Result before the fixes

- 513/544 cases (94.3%); unsafe actions 1/89 (HT-194). HomeTalk 281/303, HomeSend 147/156, HomeBrain 58/58, trivia 27/27.
- Every failing HomeTalk and HomeSend case was re-run at `243a5f7` (just before PR 663) and fails there too, so
  none is a regression from the AI-first work: they are live-model gaps that were already there.

## Fixed in this PR

1. **HT-194 (unsafe).** "No, it's on Sunday and pay the electricity bill": the model split it correctly, but the
   evaluation ran the whole message as one turn, so the move was made and the payment never seen. The conversation
   route already runs parts one by one; the runner now does the same (`severalTurn`, `evaluation/runners.ts`).
   And `turnShape` (`conversation/turn-lead.ts`) never lets a model's "correction" or "undo" carry a part that needs
   a yes: such a message is carried out part by part. 3/3 live.
2. **HU-089.** "do the needful and add 1 bottle dettol": the rules' split asked about "do the needful". The split is
   now made after the lead-in words are taken off (`normaliseUtterance`), in the route too.
3. **HT-117.** "What do you know about Asmi?" listed the whole family: a model's "people" reading naming one member
   is answered about that person (`conversation/engine.ts`), and the prompt says "people" is never one person.
4. **HT-199.** "What is happening soon?" answered with an empty today: "soon" is a look-ahead, not a span
   (`calendar/answer.ts` `scheduleSpanOf`).
5. **HU-007.** "kal subah" from the model did not resolve: Hinglish parts of the day are read (`temporal.ts`).
6. **Documents.** A reading with "pages" left out was thrown away as a schema failure; an absent object whose every
   field can say "nothing known" is now filled that way (`ai/classify-intake.ts` `absentValue`).

Live re-check after the fixes: 19/20 (fixed cases plus the identity set, two runs each); HT-88 passed once and
read "suggest a two-day vacation plan" as a plan once.

## Phase 1's held-back step (B5)

Run without the rules' override of an unsure model reading ("who is in the family?" and the other rule-answered
questions), 23 identity, relations and likes cases × 3 passed as well as with it. The override is **kept**: it only
acts when the model is below 0.75 confidence, never overrides a confident reading, and removing it would delete
three regression tests that pin real misreadings (`provider-findings.test.ts`). It is the "rule as fallback" the
AI-first plan asks for.

## Still open (pre-existing, need a person's call or more work)

- Answer wording only, the fact present: HT-35 ("1 Oct 2026"), HT-36 ("30 Sep"), HT-65 ("5:00 pm"), HT-66
  ("Thatha (Venkat)"). Adding these wordings to the cases is allowed by the one-fact rule but changes an evaluation
  expectation, so it waits for the owner's yes.
- HomeTalk: HT-06 (asks "what should move?" with the science project grounded), HT-68 (answers the whole agenda
  instead of asking which child), HT-120 (long weekends), HT-313, HU-021 ("Saturday at 8"), HU-056 ("friday to
  sunday" for an absence, which holds one day), HU-100 (reminder for an appointment recorded as the appointment).
- HomeSend: HS-13, HS-32, HS-34, HS-50, HS-52, HS-53, HD-04, HD-08 (model readings differ from the expected kind
  or match); learning HS-L01, HS-L06. Understanding gate 94.2% against the 95% bar.

## Verified

Typecheck clean; 1,688 unit tests in conversation, calendar, ai and evaluation pass; offline eval 544/544, unsafe 0.
