# Lighter Bills and Meals pages

**Date:** 2026-12-25 · **Kind:** performance

## Why
The 2026-12-23 speed work left Bills and Meals as the two heaviest pages. The owner wants every screen fast, with no function lost.

## What made them heavy
- Every folded row was sent with its whole opened view already drawn (elements, icons, class names), though nobody sees it until the row is opened.
- Each row repeated the same words for its buttons and sheets: a recipe's 16 share labels, a meal's 30 ingredient labels.
- A recipe went twice: once for its edit form and once more as its written-out share message.
- Bills drew a chart per bill in the page, and Recipes drew all of WonderHome's dishes.

## What changed
- **A row is sent as values and words, and drawn in the browser** (`bills/bill-row-view.ts` with `bill-rows.tsx`; `meals/meal-card-view.ts` with `meal-cards.tsx`; `meals/recipe-cards.tsx`). Its detail is drawn when it is opened, from what is already there: no request, no wait.
- **Words shared by every row go once**, through one provider per page.
- **The share message is written when the sheet opens.** The kitchen items meals use go once, whichever meals use them.
- **The total's chart and the first eight cards of each recipe grid come with the page**; the rest follow at once, in room kept for them (`ui/use-grown`, as on Groceries).

One visible difference: a bill opened from the counts at the top now says how many days it is overdue, offers what is left on a part-paid bill and shows whether autopay is on, as the list below always did. Before, it offered the whole amount again and always showed autopay as off.

## Before and after
A production build on a local copy: 26 bills with a year of payments, 18 planned meals, 24 household recipes and 60 WonderHome dishes. Not production timings.

| Page | Before (KB) | After (KB) | Compressed (KB) |
|---|---|---|---|
| Bills | 743 | 307 | 61 → 41 |
| Bills, Transactions | 431 | 251 | 32 → 31 |
| Meals, this week | 494 | 367 | 47 → 42 |
| Meals, Recipes | 687 | 284 | 45 → 34 |

The `/bills` first-load script grew by about 1 KB compressed (its rows are now drawn in the browser), so its cap in `perf/bundle-budget.json` goes from 201,000 to 204,000 bytes. A script is kept between visits; the page is not.

## Verified
- Old and new builds side by side on the same data: every row opened on 8 addresses, as an Admin, an ordinary adult, a child and a helper, in English and Hindi, at 360 px and 1280 px. The words, controls, links and page height are identical, apart from the difference above. The sheets behind the rows were opened on both too, and their words and starting values match.
- Unit tests beside both view files. `e2e/speed-regressions.spec.ts` has a new test: a row more costs little, opens onto everything it had, and nothing of another household is in the page. It fails on the old build.
- The browser specs for roles, screens, domains, shell, reset and speed, at phone and computer sizes; types, lint, bundle checks.

Found on the way: `e2e/domains.spec.ts` expected the standard error from `/auth/email-hook`, which answers Supabase in Supabase's own shape since #703, so the next nightly run would have been red. It has its own test now, with a forged signature.

## Open
- Meals still sends the recipe picker's list (about 50 KB before compression) for "Plan a meal". Fetching it on opening would make the page lighter and the first tap slower, so it stays.
