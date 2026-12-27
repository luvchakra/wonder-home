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

Merged as #735 and live 2026-12-26, migration on test and live.

**A second look the same day** found ways round two of these, closed by `20261226090000_guardians_and_files_closed.sql` (on test and live, each route tried on live as a real member and rolled back, before and after):

- HOME-55: an adult could be made a helper and then a child, or have their sign-in removed or swapped. A direct write now does neither; removing a member (its own function) is unchanged. A guardian also stops seeing a child's private health once the child is an adult.
- HOME-73: an archived report stayed open to people it had been shared with, and a file whose record was gone could be named by whoever kept its path. Shared viewers now see active reports only, and a file with no record of that person's can be named only by whoever uploaded it.

## Part 2: bills

- **HOME-56, "done" is only said when something changed.** The database refuses a non-Admin's change to a bill by changing no row, with no error, and undo, change, cancel, skip and mark paid all read that as done. Each now asks for the changed row and says who may do it. A bill's own handler can still undo what autopay recorded, through the server, after the check on the run. HomeSend's Undo on a bill stays with Admins: a member can write a change row, so the server must not act on one.
- **HOME-57, a bill due on the 31st comes back to the 31st.** `obligations.due_day`, kept by a trigger, holds the real day while February has it on the 28th.
- **HOME-58, a repeating bill with no due date stays open once paid**, its amount not in yet. A second payment in the same month is refused rather than replacing the first. "Mark as unpaid" now takes back the payment of a bill with no due date.
- **HOME-59 (11-017), one bill from two copies.** What was sent (payee, day, amount) is a key two live bills can't share (`homesend/sent-bill.ts`); a refused one is compared properly, so two children's equal fees are both kept. "Add this bill?" looks again before it writes.
- **HOME-60, long lists.** A yearly budget counts the whole year, not the latest 120 payments, and past 500 bills the oldest settled ones drop off, never the newest.
- **HOME-74, a month paid only in part** no longer reads as paid in a bill's months.

Migration `20261226080000_bill_due_day_and_sent_once.sql`, additive, applied before the code.

**Verified:** `bill-writes.test.ts`, `sent-bill.test.ts`, `test-bill-due-day-and-sent-once-rls.mjs` (new), the areas' tests, typecheck.

Merged as #737 and live 2026-12-26, migrations on test and live.

## Part 3: screens, undo and saved details

- **HOME-61, emptying a field empties it.** A cleared note was read as "not sent" and kept. `editedText` (`_lib/form-text.ts`) tells the two apart in every health form.
- **HOME-62, 64, 65 (21-011).** A food preference can be changed or taken off, a helper's day off taken back, and an appointment corrected in one sheet. Making a visit private takes it off the family calendar.
- **HOME-63, a weekly event isn't over after its first week.** The event page and its invitation follow the next date.
- **HOME-66.** Checkups and measurements further ahead are under "Later on"; long health lists open in full.
- **HOME-67.** Undoing "Sunita is away" removes only the days it added and restores what was there; undoing several list items says which could not be undone.
- **HOME-69, 75, 76.** Notifications that didn't load say so instead of reading as empty; an Instamart order is only "put away" once every line is; a refused role change is shown.
- **HOME-70.** Correcting or removing a belief in Certification reaches what HomeBrain remembers. The old one is retired before the new one is written (one active per key) and put back if that fails.
- **HOME-71.** A saved password belongs to the address it was typed for: changing the address or type drops it, so it can't be sent elsewhere.
- **HOME-72.** "Today" in health, HomeTalk and receipts is the household's day, not the server's.
- **HOME-77.** `npm audit fix`: no known vulnerabilities left.

Migration `20261226100000_connection_secret_stays_with_its_address.sql`, safe in either order.

**Verified:** `e2e/change-and-remove.spec.ts` (new), signed in on a local database at phone and desktop size; it also covers HOME-57 and 58. Unit and database tests, typecheck, evaluation.

**Not checked:** HOME-69, 75 and 76 failures were not forced in a browser. **Left:** `gather-assessments` still reads the health agenda on the server's day.

Merged as #739 and live 2026-12-26, migration on test and live.

## The two the owner decided (2026-12-27, story 15-018)

- **HOME-81, a WhatsApp message is its sender's alone** ("No, only the sender"). One read rule on `whatsapp_messages` let every Admin read every adult's messages; the full download runs as the person asking, so it followed. What a message added (a HomeSend item, a bill) is its own record and is shared as before. Admins still see which numbers are linked. Migration `20261227090000_whatsapp_messages_only_their_sender.sql`, safe in either order.
- **HOME-82, expired copies of HomeTalk replies are deleted** ("Delete them, now and daily"). They were kept for a retry within 24 hours, and nothing ever deleted them. The nightly sweep does now. Conversations are other rows and stay.

**Verified:** `test-whatsapp-rls.mjs` (the table and the download, sender and Admin), `idempotency.test.ts`.
