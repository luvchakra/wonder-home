# AI for every decision, phase 1: matching (2026-12-12)

## What and why
The owner asked to replace the rule-based decisions in HomeBrain, HomeSend and HomeTalk with AI. The plan (Claude Doc: https://claude.ai/artifact/TuZS7Uy85rGPy4pN94v6X6) lists 46 rules-only decisions: 32 judgement calls that move to the model, and 14 guards that stay rules. The owner chose that split on 2026-12-12.

Phase 1 adds the shared mechanism and moves the first three judgement calls:

- `homebrain/judge.ts`: the rules gather the candidates, the model picks one or "none", and `checkPick` accepts only a candidate it was shown, at confidence 0.8 or above. Otherwise the rule decides. New model call kind `judge` (10 s) in `ai/provider-clients.ts`. `homebrain/judge-household.ts` resolves the household's key and data-use policy, like the tidy judge.
- S3/S4, which record on file an item is: `reconcile.ts` `judgeAgainstRecords`, used by `matchOnRecord` (the deadlines pass's matched-bill update and Needs-you). The model's pick settles "two bills could match", which the rules could only ask about. Guard: an identical record is never taken for a new one.
- S5, which bill a payment paid: `intake/payment-judge.ts`. The model judges the payee, where the rules matched words. Guard G11: a bill whose amount disagrees is never marked paid. Autopay runs still match by rule.
- The deadlines pass looks the judge up once per household (`DeadlinesOptions.judgeFor`, which tests set to rules only).

## Verified
- Typecheck for core and web passes.
- Unit tests: `homebrain/judge.test.ts`, `intake/payment-judge.test.ts`, and new cases in `intake/reconcile.test.ts`. The homesend, hometalk, homebrain, evaluation and finance suites pass (1,883 tests).
- Import boundary, service-role and secret lints pass.
- Not verified against a live provider: this session had no provider key. The judge only ever narrows the choice to candidates the rules found, and every failure falls back to the rules.

## Open
- B5 (dropping the rules' 0.75 override of the model's question reading) is held back until a live evaluation run can show a real model reads "who is in the family?" correctly. It was the cause of the override on 21 Oct.
- Live eval cases for the judge (`npm run eval -- --cases …` with a provider).
- Phases 2–5 per the plan.
