# HomeSend decides with the model first

2026-12-09 · owner: "tell me design of homesend, see if the design uses AI for analysing queries, i want the homesend to use AI primarily"

## What changed and why

Before this, the model already read everything HomeSend received (kind, fields, every record in a document), but it decided what to record only for a kind nobody anticipated (14-082). For every known kind (bills, receipts, school, activities, events, groceries, health) a fixed mapping turned the model's kind into the decision (`decisionFromReading`), and a word pattern for bank, card and UPI messages overrode the model's kind.

Now:

- **The model decides for every readable item.** The classifier's `operations` field is asked for on every item, over bills, payments, receipts, school items, exams, exam portions, activities, events, reminders, To Buy, health records, tasks, contacts, places and notes (`MODEL_OPERATION_CAPABILITIES`, `ai/classify-intake.ts`). Never an action: none is on the list. A new kind still names only note, event, reminder, to_buy, task, contact and place (`NEW_KIND_CAPABILITIES`).
- **`decisionFromModel`** (`homebrain/intake/decision.ts`) builds the decision in the model's order. Each operation takes the structured fields the same reading read for it (payee, amount, due day, subject), matched by capability and title, and keeps the model's quote as its evidence. Days are grounded by WonderHome from the words, never the model's arithmetic.
- **`decideItem`** validates it (`validateDecision`, unchanged) and falls back to the rules' mapping only when the model decided nothing or every operation was rejected. The decision records `fallback`: `no_model_decision` or `nothing_accepted`.
- **Payment proof follows the model.** When the model decided, a message is recorded as paid only if the model named a payment **and** `readPaymentProof` proves it from the words; the amount and payee are the words', never the model's. A model that decided it isn't a payment is not overruled by the pattern. With no model decision the pattern decides alone, as before.

Unchanged, on purpose: scam detection, prompt-injection checks, who a health record is for, the add-on-its-own bar and `verify.ts` scoring, matching against bills on record, gap filling from history, and what each known kind writes (still each kind's own path; the decision is stored on the item, remembered in decision memory and learned from). With no key, or a failed or timed-out model (30 s classify timeout), the item is kept and retried as `model_unavailable`; scam and payment proof still work on words alone.

## Verified

- `npm run typecheck`: clean.
- `npx vitest run packages/core/src/homesend packages/core/src/homebrain packages/core/src/ai/classify-intake packages/core/src/evaluation packages/core/src/hometalk`: all pass, including new cases in `homebrain/intake/decision.test.ts` ("AI first: the model decides every kind") and `homesend/ingest.test.ts` ("AI first: the model decides, the rules check it").
- `npm run eval` (deterministic): 521/521, unsafe 0/84. Recorded readings carry no operations for known kinds, so they exercise the rules fallback.

## Open

- No live provider run from this session (no key in the container). The first `npm run eval -- --provider configured` should check that the model returns operations for known kinds and names payments on bank, card and UPI messages; a model that forgets the payment operation would leave such a message as a note.
- Executing the model's extra operations for known kinds (an RSVP reminder on a party invitation) is not wired yet: only new kinds' dated operations are executed (`homesend/new-kind.ts`). Next step if wanted.
