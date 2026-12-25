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

- **Groceries could lose the reader's place** when coming back from an item to a long list, because only the first 24 rows were there at first. A list opened inside the app is now drawn whole at once, and the page holds the undrawn rows' room (`GrownRoom`). A full reload did not keep the place before the speed work either (checked on a build of the commit before it): the page streams in after the browser has looked for it.
- **HomeSend's Added recently** could miss an entry added this week from an item last touched before that. Those items are now read by id, only when there are any.

One deliberate limit: School no longer reads work that was finished more than a year ago. Open and missed work is read whatever its age, and HomeTalk still reads all of it.

Tests: unit tests beside each changed module (plan with the membership, reminder claim, formatters, long lists, school and HomeSend reads, HomeTalk's offer, header), and `e2e/speed-regressions.spec.ts`, which runs nightly against the test project with a second household beside the first.

## The whole application, by people who may not (same day)

The owner then asked for thorough tests, negative cases first, of the entire application.

- `apps/web/action-boundaries.test.ts`: every server action (358, found from the source) called by someone signed out, without a household, from another household, by a child and by a helper, then as an Admin with 11 hostile values in every field. Checked: nothing written with the service key for those who may not, nothing asked of an outside service, no claim of success to an outsider, no crash.
- `apps/web/route-boundaries.test.ts`: the same for every address with a handler, plus eight broken bodies; and every `/api/v1` address is in the OpenAPI document, so a pull request catches what only the nightly run did.
- `e2e/household-roles.spec.ts`: every screen as an Admin, a child and a helper (open or closed, nothing of another household or an adult's private things in what is sent to the browser), direct writes with their own session, and one "add" per module that turns away bad input before taking the real thing.
- `scripts/test-foreign-key-indexes-rls.mjs`: every foreign key has an index.
- The app's code runs for real in the first two, against a stand-in for Supabase (`apps/web/test/world.ts`). They prove the app's own checks; row-level security is proved by the database scripts and the browser specs.

Defects found and fixed:

- Withdrawing an invitation or a health consent that is not yours answered 500; it is 403 now. The database's refusal is read as one in `api/errors.ts`.
- Sharing to WonderHome with a body that is not a form crashed; it now goes to HomeSend's "did not arrive".
- A HomeTalk request about someone else's household left a usage row naming that household.
- Leaving a chat with no thread named crashed.
- A bill amount too large to store failed with a server error; it is refused with a reason.
- `/conversation/starters` was missing from the OpenAPI document (red in the full E2E run).
- A link to one setting (`/settings/ai#auto-add`, and every result of the settings search on another page) usually landed with its card still folded: 38 of 40 tries, and 36 of 40 on a build from before the speed work. `OpenOnHash` looked before the page had streamed in; it now waits for the part it names (0 of 40).
- 34 foreign keys had no index, and "Reset home" passed the statement limit on the test database. Migration `20261223120000_index_every_foreign_key.sql` adds them and gives the reset a minute. That the missing indexes caused the slowness is likely, not proven.

Left as it is, for the owner to decide: a helper may use "Tell WonderHome something" in HomeBrain, while the action's own message says only an adult can.

## The full browser run on the test environment (same day)

After the merge: 369 passed, 11 failed, 44 never ran. The failures are time-outs (sign-in over 15 s, a page over 30 s), not wrong answers. A test that only calls the database, with no app in between, took 65 s for about 60 calls there and 0.3 s on a local copy, so the test project's database was slow. The same time-outs failed the nightly on 19 and 22 December, before the speed work. The nightly now uses two workers, not four, and `household-roles.spec.ts` runs once, not per screen size. A second run that way: 400 passed, 5 passed on a retry, 1 failed (a setting not saved within 5 s) and 8 after it did not run. Checks now wait up to 15 s against a real project. Why the database slows (its size, or tired after several runs in a day) is not known: it can't be read from a session.

## Open

- Real production timings need the Vercel and Supabase connectors on the owner's accounts.
- Bills (790 KB) and Meals (592 KB) are still heavy pages before compression: each row carries its whole detail. Done 2026-12-25: [Lighter Bills and Meals](2026-12-25-lighter-bills-and-meals.md).
