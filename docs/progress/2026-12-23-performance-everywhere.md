# 2026-12-23 — Performance across every module

The owner: "Make sure that the performance is optimized everywhere in all the modules, and the response time for any kind of activity should be very fast."

## How it was measured

Production builds of `main` (326ce83) and of this branch, one after the other on the same machine: `next start`, a local PostgreSQL with a year of one household's data among 41, PostgREST 12.2.8, and 10 ms added to every call. 47 screens were profiled; 17 were compared, 7 loads each, median time to the last byte. These are not production timings: this session could not read Vercel's or the live project's metrics (both connectors are signed in elsewhere). Run-to-run noise is about ±15 ms.

The database was not the problem: every query ran in under 10 ms. The time went on building date formatters, on reads waiting for each other, and on drawing.

| Screen | Before (ms) | After (ms) | Page before → after (KB) |
|---|---|---|---|
| Home | 223 | 173 | 262 → 263 |
| Calendar | 370 | 137 | 369 → 369 |
| Family | 248 | 142 | 279 → 279 |
| Bills | 251 | 151 | 784 → 790 |
| Meals | 170 | 149 | 592 → 592 |
| Groceries | 199 | 113 | 1239 → 410 |
| Grocery item | 161 | 97 | 177 → 177 |
| Health | 151 | 113 | 348 → 348 |
| HomeTalk | 196 | 126 | 205 → 205 |
| HomeSend | 192 | 97 | 336 → 176 |
| School | 126 | 100 | 296 → 297 |
| Chat thread | 158 | 115 | 520 → 520 |
| Notifications | 192 | 136 | 454 → 454 |
| Notification settings | 223 | 121 | 224 → 224 |
| Settings | 196 | 152 | 548 → 548 |
| Househelper | 131 | 83 | 139 → 139 |
| More | 74 | 61 | 174 → 175 |
| **Median** | **192** | **121** | |

The first byte (the frame of the screen) arrives in about 20 ms on both.

## What changed

- **One formatter per style, not per value** (`packages/core/src/lib/intl.ts`). Building an `Intl` formatter is far dearer than using one, and a Calendar month built thousands. All 82 files that built their own now share them; `intl.test.ts` fails on a new one.
- **The header no longer holds up the page.** The unread dot, the photo and the staff link are promises the shell fills in (`components/shell/soon.ts`), so a page's reads start one round trip sooner.
- **The plan comes with the membership read** (`billing/subscription-row.ts`), so a plan check in a render costs no round trip. It is kept for one request only, by client.
- **Fewer waits in a row** on Family, HomeTalk, Notifications, Notification settings, Househelper, HomeSend and a grocery item.
- **Bounded reads.** Finished school work is read a month back for Home and a year back for School; HomeSend reads the week it shows and its changes 60 days back; undo and remove read only the items they touch. The unbounded reads were also a correctness risk: past the API's row cap (1,000 by default) the school read, oldest first, would have dropped what is due next.
- **Groceries draws its first 24 rows in the page** and the rest straight after (`ui/use-grown`). Search, filters and counts always use the whole list.
- **Home and Bills drew themselves twice.** "Mark paid" sat inside the row's own button, which is invalid HTML: the browser discarded the server's page and drew the whole screen again (React error 418, on `main` too). It now sits beside the toggle. All 47 screens were scanned for nested controls; none are left.

## Reminder pass: worth knowing

On PostgREST 12.2.8, `claimReconcile`'s update answered 42703 because its `or` filter names a column its `select` left out, so the pass never ran there. The columns are now selected. Whether the live project's PostgREST version did the same is not known.

## Verified

Types; lint on every changed file; unit tests; security suite; evaluation; bundle checks; 45 screens opened in a browser at 360 px and 1280 px with no script errors and no sideways scrolling.

## Regression review (same day)

The owner asked that the speed work cost no functionality, and for hard tests with many negative cases. Every change was read again for behaviour. Two regressions were found and fixed:

- **Groceries lost the reader's place** on reload in a long list, because the undrawn rows had no height. The page now holds their room (`GrownRoom`), and a list opened inside the app is drawn whole at once.
- **HomeSend's Added recently** could miss an entry added this week from an item last touched before that. Those items are now read by id, only when there are any.

One deliberate limit: School no longer reads work that was finished more than a year ago. Open and missed work is read whatever its age, and HomeTalk still reads all of it.

Tests: unit tests beside each changed module (plan with the membership, reminder claim, formatters, long lists, school and HomeSend reads, HomeTalk's offer, header), and `e2e/speed-regressions.spec.ts`, which runs nightly against the test project with a second household beside the first.

## Open

- Real production timings need the Vercel and Supabase connectors on the owner's accounts.
- Bills (790 KB) and Meals (592 KB) are still heavy pages before compression: each row carries its whole detail.
