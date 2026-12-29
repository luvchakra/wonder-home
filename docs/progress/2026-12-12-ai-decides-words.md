# AI for every decision, phase 4: words (2026-12-12)

## What and why
Phase 4 of the plan the owner chose on 2026-12-12 (https://claude.ai/artifact/TuZS7Uy85rGPy4pN94v6X6). Phase 3 merged as PR 665 first. The plan put this phase behind a setting because it reverses the speed trade-off the owner chose on 2026-12-10 (#662).

- New Admin setting **Every reply in the AI's words** (Settings → AI Assistant, off by default): `conversation/reply-words-repository.ts`, one `ai_autonomy` policy row like "Ask before acting on what I say". Saved by `saveAiWordsAction`, shown with the shared switch row (`homesend-tidy-switch.tsx`, `which="ai_words"`).
- On (T8, T9): `hometalk-turn.ts` rewords every reply the rules found, including confirmations of what was done, opened screens and places, and drops the four-line minimum. The budget rises from 3 s to 6 s (`REWORD_FULL_BUDGET_MS`). Off: unchanged.
- T10: every reword is still checked by `composeGrounded`/`validate.ts`, must keep every detail, and falls back to the rules' words. Failures, refusals, "Why?" and Undo's line stay WonderHome's own.
- S16 (HomeSend's words back to a sender) is not moved: WhatsApp replies must never echo an amount or health detail, and the reword check does not hold that yet. Open below.
- Help: "Talk to WonderHome" body 19 explains "I took it as …" (phase 3) and the new setting, in all eight languages; section date 2026-12-12.

## Verified
- Typecheck for core and web; ESLint on the changed web files; `lint:help-links`.
- i18n, help, conversation and reword tests pass (937), and `cache-headers`/`client-writes`.
- Not verified against a live provider (no key in this session), and not driven in a browser at 360 px: the new row reuses the existing switch row unchanged.

## Open
- S16 needs a reword check that refuses amounts and health details before HomeSend's replies can move.
- Timing at p95 with the setting on, from a live run.
- Phase 5.
