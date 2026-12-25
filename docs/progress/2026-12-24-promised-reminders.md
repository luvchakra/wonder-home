# Groceries, pet care, appliances and rechecks remind; why WhatsApp refused

2026-12-24. From the gaps review: item 7, and WhatsApp.

## Reminders nothing ever made
- **Groceries** read `cart_suggestions`, which nothing writes. They now come from what has just run low: the household's own count at or under its low mark, or past purchases where nobody counts. Today's and yesterday's only, so old zeros are not repeated daily. Items already on the list to buy are left out.
- **Pet care** had reminders but no way to add any. A pet in Family now has Care reminders (add, change, remove). Repeating care moves on from a date nobody marked done.
- **Appliances** had dates and no reminder. Service, warranty and service contract are reminded about a week before and on the day, as a new kind, Home & Upkeep, with its own switch and timing. A service already asked for is quiet.
- **Rechecks**: a week before and on the day at 9:00, once each, to the person or a child's guardian. One already booked is left to its appointment.
- Nothing already past makes a new reminder.

## WhatsApp
All 87 sends were refused by Meta with an error in the 400 range that was not about sign-in. The app threw away Meta's error number, so the exact cause is not on record. The template, `wonderhome_notice`, was last noted as still in review (2026-10-24); a template that is missing or not approved is refused this way.
- A refusal now keeps Meta's number (`metadata.providerCode`), and a set-up fault reads "not set up" rather than "couldn't be reached".
- **Test WhatsApp** checks the template. It needs the WhatsApp business account id, which is not saved on live.

## Database
`20261224160000_missing_reminder_sources.sql` lets a notification be about an appliance and adds four triggers that make the next reminder check happen at once. It changes no stored row. Until it runs, appliance reminders are refused and the rest work, up to six hours later than they could.

## Verified
- `notifications/promised-reminders.test.ts`; notification, home, health, WhatsApp and i18n unit tests.
- Nine days replayed on a private local Supabase with the migration applied; the pet's Care reminders used in a browser at 360 px.

## Open
- The live migration ran on 2026-12-24, after the owner's yes.
- WhatsApp going live (27-011) needs the owner at Meta.
- "Take pills every day" said to HomeTalk made one reminder: fixed in `2026-12-25-daily-reminders.md`.
