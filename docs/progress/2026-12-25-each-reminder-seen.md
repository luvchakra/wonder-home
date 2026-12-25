# Each promised reminder seen going out, and days counted by the calendar (2026-12-25)

HOME-16, story 23-022: PR #691 added grocery, pet care, appliance and recheck reminders, and nobody had seen one sent.

## Where each was seen
Live had sent none of the four: it holds no pet care, no recheck and no low-stock level, and its one appliance reminder is planned for 24 May 2027. So each was seen on a private local Supabase, not on live. The records were added on the app's own screens; `scripts/jobs.mjs delivery` then ran with the process clock moved to 26 December, mail going to a local test mailbox.

| Kind | Sent (household's clock) | In the app | Email |
|---|---|---|---|
| Pet care (medication) | 08:05 | yes | yes |
| Recheck | 09:05 | yes | yes |
| Appliance service | 10:05 | yes | yes |
| Groceries | 17:05 | yes | no, by design: low priority never interrupts (`push-gate.ts`) |

Not seen: push to a phone, WhatsApp (costs money).

## Found and fixed
- **Days were counted by the clock, not the calendar.** `daysBetween` floored the difference between now and a midnight, so for most of the day a bill due today read "was due 1 days ago" and a service due tomorrow "in 0 days". It now counts calendar days, and the Home, Bills and Groceries agendas pass the household's own date (`home/household-day.ts`). Gifts use it too. Wording says "tomorrow" and "yesterday".
- **"Add pet", "Invite" and "Add helper" on Family** scrolled to a closed card: a `Link` to a fold on the same page fires no `hashchange`. `OpenOnHash` now also looks after such a tap, on every page that uses it.

## Verified
Typecheck, 2,028 related unit tests (`home/household-day.test.ts` is new), and the screens at 360 px. One old expectation moved from 105 to 106 days: 17 September to 1 January is 106.
