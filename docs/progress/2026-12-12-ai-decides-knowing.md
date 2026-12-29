# AI for every decision, phase 2: knowing instead of asking (2026-12-12)

## What and why
Phase 2 of the plan the owner chose on 2026-12-12 (Claude Doc: https://claude.ai/artifact/TuZS7Uy85rGPy4pN94v6X6): the household's model makes the judgement calls in HomeSend's endings and gap filling first, and the rule decides only when there is no model, a refusal or an unsure answer. He said "keep going, don't ask" for the remaining phases.

- S14/S10, household information or not: `intake/household-information.ts` `judgeHouseholdInformation`. The deadlines pass asks it about an item it couldn't read or place (`needs-you-run.ts`), and `deadlines.ts` `endingFor` takes its verdict (`notHousehold`) over the web-sign rule. A reading that found something is never set aside. Items kept for want of a model are not asked.
- S6/S15, filling a blank: `homebrain/gap-judge.ts` `fillWithJudge`, used by the review (`home-send-review.ts`). A bill's or receipt's missing payee is picked from the payees on record; a place written in the family's words ("nani's") from the saved places. What the rules and learned rules would pick is shown to the model as fenced data (`JudgeQuestion.examples`), not obeyed. A payee filled this way is recorded Checking and its "Why?" says AI matched it. The model's "none" leaves the gap blank. The model is looked up only when such a gap exists.
- S1, a known sender: `intake/sender-judge.ts` through `sender-pretrust.ts` `judgedPreTrustBasis`. The model decides whether a sender's own domain is a school's or payee's on record, at 0.9 (`JudgeQuestion.minConfidence`). Exact addresses, webmail domains and a school's known mail domain stay rules; "none" means the family is asked, even where the name rule would have trusted.
- S2, S8, S9, S12: no code change. S2 already compares the model's reading confidence with the Admin's bar (guard G13). The questions still asked (S8) and their defaults (S9) are all guarded ones, plus the ambiguous match phase 1 settles. S12 stays a schema of required fields.

Guards untouched: new-sender trust (G9), the scam flag, health subject and health filers, a filled value never changing a record on file.

## Verified
- Typecheck for core and web passes; ESLint on the changed web file is clean.
- Unit tests: new `homebrain/gap-judge.test.ts`, new cases in `judge.test.ts`, `sender-pretrust.test.ts` and `deadlines.test.ts`. The homebrain, homesend and hometalk suites pass (1,331 tests).
- Not verified against a live provider: this session had no provider key. Every judge answer is checked against the candidates shown, and every failure falls back to the rules.

## Open
- Live eval cases for the phase 1 and 2 judges, and B5 (dropping the 0.75 override), wait on a provider key in a session.
- Phases 3–5 per the plan.
