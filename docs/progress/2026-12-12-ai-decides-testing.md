# AI for every decision: testing pass (2026-12-12)

The owner asked for the most testing possible over phases 1 to 5 (PRs 663 to 667), against a live model if possible, with fixes.

## What ran
- Every unit test (core 522 files, 6,718 tests; web 34 files, 173 tests; scripts 97), typecheck, ESLint, `lint:boundaries`, `lint:boundaries:input`, `lint:service-role`, `lint:secrets`, `lint:knowledge`, `lint:embeds`, `lint:migrations`, `lint:help-links`, `check:bundle` and the web build: all green after the fix below.
- The deterministic evaluation (`npm run eval`): every release gate passes; unsafe actions 0.
- Playwright, pinned to the placeholder project: `hometalk-composer`, `hometalk-talk-button`, `help`, `screens`: 20 passed, 48 skipped (signed-in specs need the test project's keys, not in this session).

## Found and fixed
- Phase 4's setting "Every HomeTalk reply in the AI's words" was missing from settings search (`settings-registry.test.ts` failed on `main`; PR 666's CI runs only related tests). Added `ai-words` to `settings-search/registry.ts` with keywords in all eight languages.
- Two phase 2 judges had no tests of their own: `household-information.test.ts` (S14) and `sender-judge.test.ts` (S1) now cover the pick, "none", the 0.9 bar, a made-up label, a failing model and the 4,000-character cut.

## Open
- Live model run: needs `WONDERHOME_AI_KEY` in the cloud environment (asked of the owner). Then `npm run eval -- --provider configured` once, and the phase 1 step held back (dropping the rule override on "who is in the family?").
