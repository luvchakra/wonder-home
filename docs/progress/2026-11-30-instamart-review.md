# Instamart review: the address by name, a bill that adds up, a way through UPI-only (25-052)

**2026-11-30.** The owner's screenshot of the Instamart order review, and "review the Instamart feature and fix it".

## What was wrong
1. "Your order will be delivered to: clcr4hhck2brsvvebi6g" — Swiggy's `selectedAddress` is the address id, and the cart showed it.
2. "To Pay ₹1569" under ₹1566.00 + ₹3.01: Swiggy rounds To Pay, and the screen showed Swiggy's strings as they came, so the lines did not add up (rules 9, 22).
3. A UPI-only cart ended in a disabled Place order plus advice: a dead end. Swiggy's docs also say the cart "may not contain the full live payment list"; WonderHome read only the cart, so a cart that took cash could look UPI-only.
4. "Add a tip" looked tappable.
5. Found on review: a suggested product outside the first eight search results was dropped silently on Review cart; one line Swiggy could not search failed the whole list; items Swiggy cannot deliver silently disabled Place order; a Swiggy rate limit read as "unreachable".

## What changed
- `commerce/instamart/client.ts`: `readAddressBook` (tag, line, Swiggy's `resolution.defaultAddressId`); `readCart` never uses an id as `deliverTo` (`looksLikeId`) and keeps `addressId`; `explainBill` reads the bill in paise with a Rounding line for a sub-rupee gap and "Other changes by Swiggy" for a larger one, FREE as Free, a tip offer as No tip; `readPaymentOptions` and a `get_payment_options` read with every live cart, cash sent to checkout by Swiggy's own id; the practice store answers like Swiggy (address id, ₹3.01 fee, tip offer, whole-rupee To Pay, UPI only from ₹1,000, Home and Work).
- `commerce/instamart/service.ts`: `rememberInstamartAddress` and `connectionFor` read `preferred_address_id` with a fallback; Disconnect forgets it.
- `commerce/instamart/links.ts`: `SWIGGY_INSTAMART_APP_URL` (`https://www.swiggy.com/instamart`). Swiggy documents no deep link to the Instamart cart (mcp.swiggy.com/builders, read 2026-11-30); the cart already sits in the person's Swiggy account.
- `/groceries/order`: addresses as radio cards (label and full line), the picked one remembered; the bill to the paisa; "delivered to" names the picked address; UPI-only shows the reason and **Finish in the Swiggy app** instead of a disabled button (WonderHome never pays); undeliverable items named; a line that could not be searched says so.
- Migration `20261130120000_instamart_preferred_address.sql`: `instamart_connections.preferred_address_id text` (an id only). Safe in either order.
- Words in eight languages; help ¶21 (meals-and-shopping) and its date.

## Reviewed and unchanged
Consent: an order is placed only by a tap on the reviewed cart (fingerprint must still match), once per reviewed cart (idempotency key), an unanswered checkout never retried; no HomeTalk, voice or WhatsApp path reaches Instamart. Order status moves forward only; cancel guidance is Swiggy's customer care. Price freshness: Review cart reads Swiggy's cart again, and Place order checks the fingerprint (lines and total) again.

## Verified
- `vitest`: instamart 21 tests (6 new), i18n and help 106; typecheck; ESLint on the touched files; `lint:help-links`.
- Browser: the order component in the practice store at 360 px and 1280 px, no horizontal overflow: UPI-only cart (₹1,202.00 + ₹3.01, Rounding −₹0.01, To Pay ₹1,205.00; Finish in the Swiggy app; no Place order) and a cash cart (Work address named; Cash on delivery / Swiggy Money; Place order enabled). The test project's keys were not in this container, so this ran on a throwaway, uncommitted page over the practice store rather than signed in as a QA household; no QA account or household was created, and the scratch page and dev server were removed.

## Open
- The owner runs the migration on production (SQL in the PR); the test environment gets it from `test-env.yml` on merge.
- 25-053 tip (Swiggy documents none), 25-054 follow a cart finished in the Swiggy app, 25-033 UPI through Swiggy's `bridgeUrl`.
