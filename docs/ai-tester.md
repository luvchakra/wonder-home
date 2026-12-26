# The AI tester

`npm run ai-test` puts made-up families in front of the real app and has them talk to HomeTalk, send things to HomeSend and ask HomeBrain hard questions, by chat and by voice. It tests what a person would meet: the running app, its database and rules, the screen, and (when paid for) the real model. `npm run eval` stays the release gate; this finds what the gate has no case for yet. A fault found here is fixed in the product and gets a unit test or an evaluation case.

Code: `scripts/ai-tester/`. Scenarios: `scenarios.mjs`.

## Run it

```bash
scripts/e2e-local-supabase.sh > /tmp/ai-tester.env     # a database on this machine; needs Docker
npm run ai-test                                         # free: no AI is called
npm run ai-test -- --only HT-12,HS-03                   # or --area HomeSend
npm run ai-test -- --live --budget 2                    # the real AI, never past $2
npm run ai-test -- --live --budget 4 --judge --improvise 2
scripts/e2e-local-supabase.sh stop
```

The report, every conversation in words and the app's log go to `test-results/ai-tester/` (`report.html`, `transcripts.md`, `app.log`).

- **Free run.** Nothing leaves the machine. The app answers from its own rules, so this checks danger answers, what is written to the records, payments, privacy and the voice screen. Steps only a model can answer are marked skipped, not passed. It ends with what the same run would cost with the real AI.
- **Paid run** (`--live`). Costs money: only with the owner's yes to the amount. `meter.mjs` holds the key, sets aside the most each call could cost before sending it, and refuses calls once the budget would be passed. `--judge` has a second AI read every conversation against what a good answer is; `--improvise N` has an AI family member carry the conversation on for N turns nobody wrote. Without `--judge`, read `transcripts.md`.

## What keeps it safe

The database must be on this machine (`requireLocal`), so it can never write to the live or test project. The `E2E_SUPABASE_*` values in a cloud session point at live and are not read. The app starts with a clean environment and never sees the real key. Each scenario has its own family, removed afterwards.

## What voice covers

A real browser opens `/ai` at phone size and holds the whole spoken conversation: WonderHome hears words (with how sure it was), answers, and what it says aloud is captured. The browser's ears and mouth are replaced, so these need a person with a device: a real microphone, accents, background noise, how the voice sounds, Google's Gemini Live, and Alexa.

## Add a scenario

Add it to `scenarios.mjs`: who speaks, what they say, `want` (a good answer, in words, for the judge), and where it can be checked by rule, `says`, `never` or a `check` on the records. `always: true` marks an answer that must be right even with no AI.
