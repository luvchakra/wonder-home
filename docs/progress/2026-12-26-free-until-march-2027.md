# Free to use until 31 March 2027 (20-012)

The owner asked (2026-12-25) for the app to say clearly that it is free until 31 March 2027, that payment plans are published after that, and that until then people should enjoy it and give feedback.

- **Where:** both landing pages (the classic one also beside its prices), sign-up, near the top of Home, and Your plan. Help's "Your plan" and "Do I have to pay for Pro or Max?" say it too. All eight languages.
- **Code:** `billing/free-period.ts` holds the date; `_components/free-notice.tsx` draws it. It disappears by itself at midnight in India after 31 March 2027, and Home's phone Send feedback card, which it stands in for, comes back. The dates in Help are written words, so those need an edit then.
- **Children's Home** doesn't show it: money stays with the adults.

## Made subtle (owner, 2026-12-26: "keep this free message subtle not in middle of pages")
The cards are gone. The message is now one small line at the foot of the same pages: the landing footer, under the sign-up form, and after the closing line of Home and Your plan. The phone's Send feedback card is back on Home. This replaces the placing described above.

## Checked
Unit tests (the date's edge, every language, the landing page before and after), typecheck, lint, client bundle, and a local production build driven at 360 px and 1280 px, with Arabic and Hindi for the signed-out pages.

## Prices hidden (owner, 2026-12-26: "Hide the prices")
`publishedPrices` (`billing/account.ts`) keeps a price off Your plan until its plan charges (`requires_payment`), and the classic landing page does the same. Until then each plan reads ₹0, the Monthly/Yearly choice is gone, and nothing says "always". Prices stay saved in Platform admin, which says members can't see them. Marking a plan paid publishes its price by itself. Help and the Legal page's "Prices" line were changed to match.

## What was found first
- The classic landing page (the one live) and Your plan show Pro at ₹299 a month or ₹2,870 a year and Max at ₹599 or ₹5,750, tagged "Free during early access". That reads as plans already published.
- The Free plan is described as "₹0 always" and "Free, always", which promises more than March 2027.
- Still open: no plan is marked as paid, so nobody can be charged today. The date doesn't enforce that: staff could still mark a plan paid before it.
