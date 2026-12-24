# HomeSend: helpers and children see only what they sent; nothing goes to AI once sharing is off (2026-12-24)

**Why.** Tickets HOME-25 and HOME-26, found by reading the code and the live access rules.

- HOME-25: every member could read every HomeSend item and file, so a househelper could read bills and bank messages.
- HOME-26: "What the assistant may share" was checked for HomeTalk, never before HomeSend read a photo, message or voice note.

**HOME-25.** `supabase/migrations/20261224200000_homesend_private_from_helpers.sql`; no stored row changes.

- HomeSend items, what they changed, their files, learned decisions and sender lists are read by grown-ups. A child or helper reads only what they sent, files included. Sender lists and learned decisions of others are not theirs at all.
- Bill attachments, shares, skips and autopay follow the bill's own rule (`wh.finance_households()`).
- The context store HomeTalk answers from is read without RLS, so `context/privacy.ts` `maySeeHomeSend` holds it to the same rule.

**HOME-26.** `homebrain/intake/sharing.ts` is checked before every default reader: the classifier, the stronger second read, speech, the bill, payment and tidy judges, the channel decider, the decision-memory embedder and the school photo reader.

- What a photo holds isn't known before it is read. So an item goes to AI only while sharing is on **and** every kind is allowed. With one kind unticked, nothing sent in goes.
- A choice that can't be read is never a yes: the item waits and is tried again.
- An item held back is kept (`understanding.notShared`), listed on the HomeSend page to fill in by hand, never retried, asked about or set aside before the 30-day archive. The sender is told plainly, on WhatsApp too.
- Bank and payment messages the rules recognise are still recorded; no model is involved.
- Turning sharing back on doesn't read what was kept: fill it in, or remove it and send it again.

**Safe in either order.** The old code reads fewer rows with the new policies. The new code runs with the old ones.

**Verified.** `scripts/test-homesend-privacy-rls.mjs` (7) with the related RLS suites (147 pass), `homebrain/intake/sharing.test.ts`, core and web unit suites, offline eval 560/560 (unsafe 0/94), typecheck, lint, build and bundle checks.

**Open.** Nothing. HomeTalk's own checks of the same setting are unchanged.
