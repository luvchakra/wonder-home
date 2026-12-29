# AI for every decision, phase 5: background thinking (2026-12-12)

## What and why
Phase 5, the last phase of the plan the owner chose on 2026-12-12 (https://claude.ai/artifact/TuZS7Uy85rGPy4pN94v6X6). Phase 4 merged as PR 666 first.

- B1, merging two notes in the night's sleep: with a model available, near-identical pairs (0.985 and above) now go to it too (`sleep/consolidate.ts` `modelFirst`, set by `sleep/run.ts`). Its "not the same" stands. The 0.985 rule merges a pair only where the model gave no verdict, for example when the pair may not leave the household.
- S11, the daily tidy: an item whose day is still ahead is now asked about when a newer item from the same sender exists (`intake/tidy.ts` `decideByRules`). The model can say it was replaced in other words ("PTM on Friday" after "PTM moved to Monday"), and `checkVerdict` accepts that only with a newer item it was shown. Money and health keep their rule.

## Not moved, and why
- S7, the nightly check: a model finding more duplicates or clashes would ask more "Needs you" questions, against the 2026-11-20 "minimum inputs" decision. It needs a version that only removes false alarms.
- B4, when a one-off proposal stops mattering: already asks the model when the rules can't place the day. The rules' day comes from the words or the calendar, and a wrong model day would expire a waiting request early.
- B2 (salience 0–3), B3 (inferences), B6 (which facts answer a question), S13 (which exam a school document is about): each needs its own design and eval cases. Not started in this pass.

## Verified
- Typecheck; `homebrain/sleep`, `intake/tidy.test.ts` and `homesend/tidy-run.test.ts` pass with new cases.
- Not verified against a live provider (no key in this session).
