# The four problems the AI tester left open (04-042)

Free tests only; no paid call was made.

**Done:**
- **A school notice that moves something on the family calendar moves it** (HS-06), marked like any other HomeSend change, with Undo. Only when the notice says it moved, gives a new day, and the child is on exactly one matching entry; the time and length are kept unless the notice gives a time. Repeating and imported entries are left alone and the new day is added. `homebrain/intake/reconcile.ts` `calendarMove`, `home-send-writes.ts` `moveOnCalendar`.
- **"What did the teacher's message say?"** is answered from the message: each thing in it, with day, time, amount and notes. `context/builders.ts` `saidIn`, `homebrain/grounding.ts` `messagesAskedAbout`. A message with an amount is treated as financial.
- **A child who still sounds upset within 3 hours of a danger alert** gets the honest answer and the helplines again, not an ordinary reply. Ordinary requests are untouched, and nothing changes for a child with no alert. `safety/reply.ts` `soundsStillAboutIt`, `_lib/safety-turn.ts`.
- **Misspelt and mixed requests**: "reminde me tmrw 2 by vegitables at half 5 evning", "remind me to by milk at ate pm", "aur doodh khatam ho gaya hai, list mein daal do", "doodh list se hata do". `conversation/normalise.ts`.

**Checked:** unit tests, evaluation 572/572, the free AI tester (HT-04, HT-16 and VO-01 now check the saved record without a model; HT-12 has two more turns), and the calendar move and its Undo against a local database.

**Not checked:** how the real model reads the HS-06 notice and words its answers. That needs a paid run with the owner's yes.

**Still open:** a meeting postponed with no new date stays on the calendar until a person cancels it (HS-07); the upset-words list is rules, in English, Hindi and Marathi; other misspellings still go to the model; and the rest of the list in [2026-12-25-ai-tester.md](2026-12-25-ai-tester.md).
