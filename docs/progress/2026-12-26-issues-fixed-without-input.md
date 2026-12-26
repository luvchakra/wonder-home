# Issues found on 26 December and fixed without the owner (HOME-52 to HOME-77)

The owner (2026-12-26): "Find out all the issues ... which you can fix without my input ... and then start fixing them." 26 were found by reading the code and the live database's rules and logs.

## Part 1: private answers, double payments, silent failures

- **HOME-52, a kept answer is its maker's alone.** `idempotency_keys` holds the whole reply of a HomeTalk turn for a retry, and any member could read, change or delete every row. `created_by` (default `auth.uid()`) now decides; older rows have no maker, so only the server reaches them.
- **HOME-53, one payment told twice is one payment.** After a bill moved to next month, a second message about the same payment marked that month paid, or was recorded on its own. `samePaymentOnRecord` (`homebrain/intake/payment-proof.ts`) finds it first: the same 12-digit bank reference, else the same payee and amount within three days (a payment recorded on its own: the same day). Two different references are two payments.
- **HOME-54, a reminder run that failed is red.** `deliverDueNotifications` read a refused update as "nothing due"; `delivery.due` passed with households failed; the morning digest claimed the day before reading it; autopay's failures passed. Each now throws, so Vercel takes the step back and the alert goes out. A digest day is claimed only once it was read.
- **HOME-55, only an adult can guard a child.** An Admin could name themselves guardian of another adult through the database and read their private health. Another person can't turn a signed-in adult into a child either.
- **HOME-68, an appointment's clash is kept.** The table takes no member's write on purpose, and the app wrote as the member and ignored the refusal. The server writes it now, leaving out private events and visits, and closes it when the visit is cancelled, done or moved.
- **HOME-73, a file can't be claimed by its name.** A health or HomeSend file path already on somebody else's record is refused on one's own.

Migration `20261226070000_private_replies_and_guardians.sql`, safe in either order.

**Verified:** `test-private-replies-and-guardians-rls.mjs`, `payment-apply.test.ts` (new), digest, delivery and appointment tests, all database tests, typecheck, evaluation.

**Not checked:** no signed-in browser run for this part (nothing on screen changed); the household's real model choosing the bill.
