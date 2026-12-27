# The landing page, shorter and in plain words

Owner, 2026-12-27, for every app: landing pages up to date, compact, fully
working, not too technical, not pitchy, about what the app does for the person
using it.

## What was wrong
- About 13,000 px tall on a computer and 21,500 px on a phone, in English only.
- Twenty feature cards, twelve "new" ones and eight "coming soon" ones; three
  made-up family quotes; three plan cards that all read ₹0.
- "Your household is never training data." Help says only what is true:
  WonderHome doesn't train on it, and AI companies follow their own terms.
- The mock screens offered to Pay a bill and Track a grocery order. Neither
  exists. The "Contact" link led to a section with no way to contact anyone.

## What was done
- One body, `apps/web/app/_screens/landing/body.tsx`, in all eight languages.
  The portal's Landing page setting now chooses the opening only
  (`landing-classic.tsx`, `landing-new.tsx`); live keeps "Classic".
- Every line was checked against the Help guide and the plan catalogue.
- Removed: the plan read with the service key, the scroll script, the device
  mock-ups, "What's new", and the CSS only they used.

## Open
- `/legal` and the line under sign-up still make the older AI training claim;
  they go with the Terms and Privacy work (HOME-03).

## New homes start on Pro (20-013, the same day)
A new home started on Free, which holds no meals, bills, school, health or voice
chat, so the page promised what a visitor then couldn't find. The owner chose on
a card: start every new home on Pro while WonderHome is free.

- `billing/starting-plan.ts`, called by `createHousehold`, writes the row as the
  person creating the home. If it fails the home is still made, on Free.
- It stops by itself after 31 March 2027, and the database refuses it as soon as
  Pro has to be paid for. Homes that already exist are not changed.
- The small line about Pro is off the landing page; Help says it.
- **For whoever publishes the payment plans:** homes that started this way stay
  on Pro when Pro becomes paid, as those that switched by hand do. Decide then
  what they move to.
