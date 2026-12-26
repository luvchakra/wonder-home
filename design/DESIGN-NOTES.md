# WonderHome — Design notes

Working notes that sit alongside the design contracts. The contracts are:

1. `UI-UX-REQUIREMENTS-v3.md` — the complete UI/UX implementation requirements
   (mobile application + landing page). **This is the primary contract.**
2. `UI-MOCKUP-IMPLEMENTATION-SPEC.md` — the earlier screen spec; still valid
   where v3 does not override it.
3. The mockup sheets (`WonderHome-*.png`) — look and feel, not a feature list.

This file records how we read them and the rules the code encodes.

## The one-line brief

> The family should manage the home. WonderHome should manage the management.

Every screen is judged against that. If a screen asks somebody to update
routine household work, it is wrong. If a screen shows a number nobody can
explain from data, it is wrong. If a screen offers a button that does nothing
because the provider behind it is not live, it is wrong.

## Visual language (v3 §2)

| Token family | Decision |
|---|---|
| Surfaces | Warm cream page (`--wh-background`), white cards, a fixed radial page gradient behind everything |
| Type | Sora via `next/font` (self-hosted; CSP allows `font-src 'self'` only), deep navy, fluid hero/display/title sizes (`--wh-text-*`) — brand guidelines, `design/WonderHome-brand-guidelines.png` |
| Primary | Blue (the brand's Primary Blue) for every committing action and the active nav state |
| States | Green handled · warm yellow attention · red only for the genuinely critical · blue informational |
| Domains | One colour per household domain (`--wh-tone-*`), used for the icon tile, never for text |
| Shape | 1.25rem cards, pill actions, three shadow depths (card / raised / float) |
| Motion | One easing, three durations, transform+opacity only, all removed under `prefers-reduced-motion` |

Tokens are defined once in `packages/core/src/ui-theme.css`, consumed through
Tailwind theme variables, and shared by the product and the landing page. Dark
tokens exist but apply only under an explicit `data-theme="dark"`: there is no
reviewed dark design yet.

## Rules the components encode

1. **Colour follows domain, not urgency.** A bill is money-coloured whether it
   is due tomorrow or paid. Urgency is carried by wording and by which action a
   row offers; colour alone is not a signal every reader receives.
2. **A row separates the name from the reason.** `ActionRow` shows what it is,
   why it is here, and the one thing to do. A row with nothing to do has no
   action, which is a meaningful state.
3. **Every metric is a count of something the system evaluated.** `MetricGrid`
   takes values and never invents one. "Handled quietly" is `checked − needs`.
4. **Tabs are URLs.** `SegmentedControl` renders links with `aria-current`, so
   a tab is deep-linkable, works without script, and survives the back button.
   A tab's label never breaks inside its pill: when the tabs do not fit on one
   line, whole tabs move to a second line (2026-10-22, after the six setup
   tabs read "Who / does / what" on a phone).
5. **Every data-driven screen has the three states** (v3 §49): `EmptyState`
   says what happens next, `ErrorState` offers a way forward and never shows
   the raw failure, `LoadingState` is a skeleton in the content's shape.
6. **Sheets and dialogs are Radix.** Focus, escape, scroll lock and naming are
   the parts a hand-rolled dialog gets wrong. Every sheet has a real title.
7. **An action preview and an executed action look different** (v3 §48). The
   `ActionPreview` state badge and the presence of Confirm / Change / Cancel
   are the difference; nobody should mistake "will do" for "did".
8. **The domains are never in the phone's tab bar** (v3 §4). Five primary
   areas at every size; domains live in the desktop sidebar and behind More,
   filtered server-side by the member's permissions.
9. **UI visibility is never authorization** (v3 §47). The personal view and the
   secondary navigation are presentation; every page and every API route asks
   the server again, and RLS asks a third time.

### Two voice intentions, two buttons (rule 14, read the other way)

Rule 14 says no two buttons for the same job. `TalkComposer` is the case
that clarifies the opposite: **speaking and conversing are not the same
job**, and for a while they shared one microphone plus a toggle bolted
under the Send button, which is why nobody could tell what a tap would do.

- The **microphone** means "put what I said in the box so I can check it".
  It ends at a transcript the person edits and sends. It never starts a
  conversation.
- The **waveform** means "let's talk". WonderHome answers out loud and
  keeps listening until it is paused or ended.

They are adjacent, the same size, and differently coloured, because they
are siblings rather than a primary and its variant. The state machine is
explicit (`talkComposerState`, and it has its own test) because the
failures here are illegal *combinations* — a Send button appearing while
the microphone is open would commit words somebody is still saying.

The brand mark sits inside this one control, which nothing else in the
product does. The exception is deliberate and narrow: the composer is the
door to WonderHome itself rather than a row about something else, and the
approved sheet draws it that way.

### Two cards to a row, never three (rule 19)

The phone layout has one hard ceiling: **two cards per row, ~48% each,
never three.** `DomainGrid` and `HandledList` are already pairs;
`MetricGrid` stacks full-width by default and takes `pairs` to opt in.

The opt-in is the point. Rule 18 exists because four stat tiles crammed
into one phone row truncated "Need you" into "Nee…", so the default has to
stay full-width — a screen that adds a longer label later must not quietly
re-create that. `pairs` says "I have checked these labels fit at half
width", which on Home means four one-word counts. Where content would be
*cut* at half width it goes full-width instead; wrapping is fine, cutting
is not (rule 15 decides, and it wins).

Primary reading is never half a row. Today's focus and the family moment
stack on a phone and only pair from `sm`; the two-up grid is for
shortcuts and at-a-glance counts.

## The brand mark (rules 1, 3, 5)

The mark is a rounded-square tile carrying the brand's Primary-to-Secondary
gradient (indigo `#6366F1` into emerald `#10B981`, diagonal), a white house
silhouette centred on it, and a heart cut from the house's middle so the
gradient shows through — "the home with heart" the current brand sheet's app
icon reads as.

It is the one place in the product where colour is not doing a job in the
rule-3 sense — the tile's own two-colour gradient is identity, not a signal —
but unlike the earlier rainbow mark it now shares its two colours with the
system: the gradient runs Primary into Secondary, the same pair `--wh-primary`
and `--wh-handled` are built from. It appears as identity — in the header, on
the signed-out frame, on the landing page, as the app icon, and at the left of
`TalkComposer`, the door to the assistant itself — and never inside a row, a
tile or a state.

**One geometry, three consumers.** `packages/core/src/brand/mark.ts` holds
the house path, the heart path and the tile gradient. `components/ui/brand.tsx`
renders the JSX from it and `scripts/build-brand-assets.ts` writes the `.svg`
and `.png` files `apps/web/public` serves. Icons are the assets most likely to
rot — binary, far from the component they should match, and nobody notices a
stale one until it is on somebody's home screen — so `npm run brand -- --check`
runs in CI and fails when what is on disk no longer matches the mark.

**The mark carries its own surface now, and needs nothing from what it sits
on.** The previous mark filled its house body with the surface it was drawn
over, so a card had to redeclare `--wh-brand-surface` for the mark inside it
to look right. The current mark's tile is opaque top to bottom — gradient,
house, heart — so it renders identically wherever it appears; `Card` no
longer redeclares anything for it.

**The wordmark is solid ink now, not a rainbow.** "WonderHome" is set once in
the brand's Neutral ink (`--wh-brand-letter-ink`, light and dark variants),
read from `WORDMARK_LETTERS` exactly as before — every letter is still tagged
with a tone, so the live `Wordmark` component and the share-card generator
needed no structural change, only a palette with one entry instead of four.

**The mark is not a watermark.** A full-colour logo faded to 40% over a
gradient reads as a printing mistake. Where a warm surface wants decoration,
that is `LeafDecor`'s job (rule 5), which is what the landing feature cards
use.

## The brand guidelines refresh

A full brand-guidelines sheet was supplied — logo, app icon, colour palette
(Primary Blue `#0EA5E9`, Accent Green `#22C55E`, Warm Yellow `#FBBF24`, Navy
`#0F172A`, Light Gray `#E5E7EB`), typography (Sora, for every type role) and
mockups — and is kept at `design/WonderHome-brand-guidelines.png` for the same
reason the logo source is: so a value here can be checked against it or
redone. Three deliberate scoping decisions, so the next session does not
re-litigate them:

- **The semantic tokens moved to the new palette, and so did the mark.**
  `--wh-primary` (Primary Blue), `--wh-attention` (Warm Yellow),
  `--wh-handled` (Accent Green) and `--wh-foreground` (Navy) in
  `ui-theme.css` derive from the supplied hues — converted to OKLCH and
  checked for contrast against white/cream rather than lifted as literal
  swatch lightness, which is a marketing lightness, not a button-fill or
  body-text one. The mark (`brand/mark.ts`) was redrawn to the sheet's logo
  when the sheet was confirmed as the direction: the earlier two-stroke
  roof-and-wave mark is gone, replaced by the two-tone house (blue left, warm
  yellow right, a four-pane window, a leaf over the bottom-right corner)
  described at the top of that module. The wordmark lockup follows the sheet
  too — "Wonder" in navy, "Home" in blue, the tagline small, upper-case and
  letter-spaced beneath.
- **The Light Gray swatch was not adopted for surfaces.** Rule 1 is explicit —
  warm cream, never grey — and the sheet's own mockups render on a warm cream
  background too. A brand board's neutral swatch is for print and UI chrome in
  general, not a licence to cool down the one thing this product is
  deliberately warm about.
- **Domain accents (`--wh-tone-*`) are unchanged.** They are WonderHome's own
  internal categorisation, not part of this brand identity, and the sheet
  does not speak to them.

Typography moved from Inter to Sora everywhere `--wh-font-sans` reaches,
wired the same way Inter was (self-hosted via `next/font`, one variable, no
external font request). The tagline changed too — `Happier Homes. Brighter
Tomorrows.` is `Less mental load. More family time.` now, since the sheet shows it
under the lockup and again in the footer mockup: `brand/mark.ts`'s
`TAGLINE`, the manifest, the root layout's description and both places
`UI-UX-REQUIREMENTS-v3.md` names it.

## A second brand sheet, and the palette and mark that came with it

A new brand-guidelines image replaced the one above as the base: Primary
`#6366F1` (indigo), Secondary `#10B981` (emerald), Accent `#F59E0B` (amber),
Warm `#F472B6` (pink), Neutral `#1F2937`, Light `#F8FAFC` — Tailwind's own
indigo/emerald/amber/pink/gray/slate-50 swatches, which is what let the soft
and hover shades below borrow known-contrast steps from those same scales
rather than being eyeballed. `--wh-primary` moved to indigo (base indigo-600
`#4F46E5` for guaranteed 4.5:1 against cream, the sheet's own indigo-500
`#6366F1` reserved for decoration — the mark's gradient and nothing else),
`--wh-attention` to amber-700, `--wh-handled` to emerald-700; `--wh-tone-ai`
(the assistant/HomeTalk violet) was already close to this palette's family
and was left alone. The mark (`brand/mark.ts`) was redrawn to the new app
icon: the house-and-leaf gradient shape is gone, replaced by the rounded
gradient tile, white house and heart-cutout described in "The brand mark"
above, and the wordmark's rainbow letters became one solid ink colour.

Two things this pass deliberately left alone: the tagline's exact wording and
punctuation (`Less mental load. More family time!` — the new sheet's casing
differs only trivially and the string is hand-typed in enough screens and
tests that a punctuation-only sweep was not worth the risk), and the warm
cream page/surface system (rule 1) — the sheet's "Light" swatch is a UI-chrome
reference the same way the first sheet's Light Gray was, not a licence to
cool the page down, and the same reasoning that kept the first sheet's neutral
off `--wh-background` applies here.

## The nav drawer (rules 4, 6, 10)

The phone's bottom bar has always had five destinations, and "More" was
always a real fifth one — a full page listing every household domain, Manage,
Settings, Notifications and Help. That page still exists and is still a real
route, but tapping "More" no longer means leaving the screen you were on to
reach it: it opens the same full menu as a drawer over whatever you were
already looking at, and picking anything in it closes the drawer and takes
you there. A new hamburger trigger at the top left of the mobile header does
the same thing, so a person is never more than one tap from the whole menu
regardless of which primary area they are in.

**Radix owns the drawer**, the same way it owns `Sheet` (rule 6) — `Dialog`
gives it focus trapping, escape, scroll locking and the accessible naming a
hand-rolled panel gets wrong. It differs from `Sheet` only in shape: a sheet
rises from the bottom (or centres on desktop) and always names itself in a
visible title; a drawer is anchored to the left edge, full height, and
carries a `sr-only` title instead, because the brand wordmark at its own top
already identifies it visually. `wh-slide-in-left` is a new keyframe for
exactly this — every other entrance in this kit either rises or fades, and a
left-anchored panel sliding up instead of in reads wrong — defined next to
`wh-rise` in `ui-theme.css` and included in the same `prefers-reduced-motion`
block.

**Collapsed by default, everywhere.** The state a viewer is in before any tap
is always closed — nothing calls `setOpen(true)` on mount. This only changes
the phone experience: the desktop sidebar is always on screen, so there is
nothing for a hamburger to open there, and the trigger is `lg:hidden` for
exactly that reason.

**Submenus, not one long list (owner, 2026-12-26).** `NavGroups`
(`shell/nav-groups.tsx`) draws the domains in the sidebar and the drawer: a
heading row per group that opens and shuts it with one tap anywhere on the
row. The group holding the current page is open by itself; one a person opens
stays open on other pages and later visits (`navigation/menu-groups.ts`, kept
in the browser). A shut group holding the current page wears the current pill
and any "new" count inside it. A group of one is a plain link.

**One nav tree, filtered once.** The drawer's content is not a second copy of
the household's permissions logic — it renders the same `secondary` list
`AppShell` already receives (filtered server-side, per rule 9), grouped the
same way `/more` already groups it: `groupSecondaryNavigation()`
(`navigation/secondary-navigation.ts`) buckets it into five labelled
sections — Family & People, Home & Food, Money & Health, Smart tools,
Manage — in that fixed order, dropping any section this viewer has
nothing in. Both the drawer and `/more` call the one function rather than
each grouping the flat list their own way, so the two can never drift apart
on which item lives in which section. A `NavDrawerProvider` context is what
lets the header's trigger and the tab bar's "More" button open one shared
drawer instance without prop-drilling open state through every intermediate
server component in the shell.

**The bell is the one way into Notifications.** The drawer leaves the
Notifications row out, exactly as the desktop sidebar does. The bell in the
header already opens it, with its unread count, on every screen, so a second
row in the menu would be two buttons for one job (rule 14). The drawer
also no longer carries a card under its hero that restated the tagline and
led to HomeBrain Review, which the AI & Smart Tools section already lists.

**The drawer opens with the same warm hero every signed-out screen does.** A
`var(--wh-gradient-hero)` band carrying `LeafDecor` (rule 5), `HomeIllustration`
bleeding off its top-right corner, the brand `Wordmark` with its tagline, the
close button, and one `ScriptAccent` line — the exact recipe
`auth-layout.tsx`'s signed-out panel and the landing hero already use,
reused rather than re-invented, since this is the one other place a
household sees the full brand at once. Below it, a single card (an
`IconTile` + title + subtitle + chevron) replaced the old pill-shaped link
to Certification — restyled to match every other row's shape, not reworded.
The identity row (avatar, name, role · household) that used to open the
drawer was dropped: `Settings & Profile` already lives in the Manage
section below it, so nothing became unreachable, and the banner is a truer
"the household's own brand" opening than a personal card was.

**A flex item with `overflow-hidden` needs `shrink-0`, every time.** The
banner is a child of the drawer's own `flex flex-col` column, sitting above
a `nav` that carries `flex-1` to fill the remaining height. By the flexbox
spec, a flex item's *automatic* minimum size is `0` the moment its own
`overflow` is anything but `visible` — so without an explicit `shrink-0`,
the banner's real content (the wordmark, the tagline, the script line) can
be shrunk by the flex algorithm down past its own padding, collapsing to a
sliver with everything below the fold clipped by that same
`overflow-hidden`. Found live, not in a diff: the banner rendered as a
~36px strip with no visible tagline or script line until `shrink-0` was
added. Any future `overflow-hidden` box placed inside a flex column in this
kit needs the same `shrink-0` (or an explicit `min-height`), or it is one
sibling's `flex-1` away from the same silent collapse.

**A `Wordmark` tagline needs a bounded width wherever it might not fit.**
The default tagline (`uppercase`, tracked, tiny) was designed for contexts
with room to spare; two new placements — this banner, and the mobile
header's centred mark once it started carrying a tagline too — do not
always have that room. `Wordmark` grew an optional `taglineClassName` prop,
merged over the default via `cn()` (which is `twMerge`, so a conflicting
utility like `normal-case` genuinely replaces `uppercase` rather than
losing a specificity fight) — the mobile header uses it for a sentence-case,
untracked, slightly larger tagline sized and `max-w-[…] truncate`-capped to
the room the centred column actually has once the hamburger and the bell/
avatar cluster take their share; the drawer's banner uses a smaller
`max-w-[…] truncate` cap of its own. Both default to ellipsis on a
narrow-enough phone rather than a raw pixel overflow into a neighbour —
the same "never clip outright, degrade to an ellipsis at the true edge
case" posture rule 15 already asks for everywhere else.

**Sign-out moved into `ViewerMenu`, and the drawer no longer links "Get
Help" itself.** The drawer used to close with its own `<form
action={signOut}>` row at the very bottom, separate from every other exit
from the menu. That form (and its "Get Help" `SidebarLink`, which sat in
its own border-topped `<ul>` above it) are gone from `nav-drawer.tsx`
entirely — log out now lives at the bottom of the avatar popup
(`viewer-menu.tsx`), the one place a person already expects account-level
actions, as a `DropdownMenu.Item asChild` wrapping the same `<form
action={signOut}>` (still a real POST, never a link, per the
session-cookie tests) styled in `--wh-risk`. `ViewerMenu`'s own `ITEMS`
array already listed "Get Help" before this change, so nothing about
`/help`'s reachability changed there; `/more`, `/settings` and `/legal`
all still link it too, so removing the drawer's own row does not orphan
the route (rule 12 is about entities, not every navigation surface
needing every link).

**The mobile header centres the mark in flow, not out of it.** It used to
be positioned absolutely so it would centre on the whole bar regardless of
how much its neighbours weighed — correct while the mark was icon-only, but
once a tagline made it wider, an absolutely-positioned block has no
awareness of the icon cluster beside it and will happily render on top of
it. It now sits in the flexible middle column between the hamburger and the
bell/avatar cluster instead, centred within whatever room that leaves it —
no more overlap possible, at the cost of true whole-bar centring when the
two side clusters are asymmetric widths, which reads as unnoticeable in
practice.

## The handwritten line, and the greenery

Two things carry the mockups' warmth, and they are easy to lose in a refactor
because neither is information.

- **`ScriptAccent`** is Caveat, self-hosted through `next/font` like Sora so
  the CSP's `font-src 'self'` still holds. One line per screen, marked
  decorative, never a control, never the only place something is said. The
  sheets put it on the splash, under the sign up form, beside the landing hero
  and at the foot of most app screens (that last one is `QuoteCard`).
- **`LeafDecor`** is the botanical corner the sheets frame their warm surfaces
  with: one inline SVG, drawn from the household's own leaf tokens rather than
  photographed, faint enough that nothing readable ever competes with it.

Both are decoration in the strict sense — hidden from assistive technology,
and every screen reads correctly with them removed.

## The "talk to" experience

The AI Assistant is the screen the product is judged by, so it has the most
rules:

- **One engine, two channels.** Voice and text hit the same endpoint; the
  channel is metadata. The microphone uses the browser's own Web Speech API
  and, where it is missing or refused, says so instead of pretending to listen.
- **Understand → Decide → Act, in that order and visibly.** A consequential
  request becomes an `ActionPreview`: what I understood, what I plan to do, the
  impact, and Confirm / Change / Cancel. Consent is a request naming the
  action, recorded server-side — never a client-side claim.
- **"Yes" only means yes to the last proposal, and only for ten minutes.** A
  stale yes is answered with a question, not an action.
- **A shaky transcript of something consequential is read back**, never acted on.
- **"Done" is never said unless a governed tool actually did it.** Autonomy may
  allow execution, but with nothing wired to execute, the honest reply is
  "prepared". This is enforced in `converse()` and tested.
- **Understanding is deterministic today.** No language-model provider has
  credentials configured, so intents resolve from the fixture set. The seam is
  `understand`; a live provider slots in there and nothing downstream changes,
  because nothing downstream ever trusted the model with a decision.

## The landing page

Apple-style storytelling in WonderHome's own design (v3 §25–§45). It shares the
product's tokens, mark, buttons, cards and icons, and its product visuals are
the real components in device frames — never screenshots, never stretched.

It closes with a contact section and a real footer — three columns where
every link resolves, because a footer full of dead ends is the fastest way to
teach somebody the product is a mock-up. There is no video call to action:
the approved sheets show "Watch Video", there is no video, and an E2E test
keeps one from appearing.

What it deliberately does **not** do:

- Show prices. None are configured anywhere; the plan cards come from the live
  catalogue and show features, not amounts.
- Quote families. The story cards are labelled *Illustrative* on the card.
- Offer social sign-in it cannot honour. The rule stands — a "Continue with
  Google" button that goes nowhere is worse than none — but it is now
  enforced at runtime: the button renders only where
  `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED` is set and Supabase has the provider.
- Claim certifications. The security section states what the code does.

Motion is one small client script (`reveal.tsx`): IntersectionObserver for
scroll reveal, one rAF-throttled listener for parallax, and nothing at all when
`prefers-reduced-motion` is set. No information depends on animation — the
Playwright suite checks that headings are readable before they scroll in.

The page also carries three small CSS motions in `ui-theme.css`, all removed
under `prefers-reduced-motion`:
- **`wh-marquee`** scrolls the language strip. It is a row duplicated once and
  moved by exactly half its width, pauses on hover, and hides the copy from
  assistive tech.
- **`wh-arrive`** plays once when its revealed parent becomes visible, as
  HomeSend's inbox rows arriving.
- **`wh-twinkle`** is a slow breath on decorative sparks.

Parallax depth comes from layered, `aria-hidden` colour fields, sparks and
tiles, each with its own `data-parallax` factor. They sit behind the content
and never over it. The "What's new" chapter is honest the way pricing is. What
works today is listed as ready. What is built but waits on an account a person
has to open says "Coming soon" in words: WhatsApp, forwarded email, Alexa and
Gemini voice, and paying for a plan. The greetings strip reads the product's
own `LANGUAGES` list rather than a marketing one. The header shows its inline
links only from `xl`, where every label fits on one line; below that it uses
the menu, never wrapped labels (rule 15).

### The document change plan (rules 4, 12, 14, 17, 21)

A document with several records in it (Deep Document Understanding 2.0) is
reviewed as one plan, not as one item: `_components/home-send-plan.tsx`,
composed only from the kit.

- **Grouped by what the reader is deciding** (rule 17): Updates, New,
  Already on record, Conflicts, Needs your answer.
- **Every record is one row** (rule 4): a tinted domain tile, the name, one
  line of why, and its outcome as a badge in words, never colour alone.
- **The chevron opens it** (rule 21, `ExpandableRow`) to exactly what would
  be written:
  - an update shows before → after once;
  - values from the household's own records sit under "From your household
    records";
  - the source page and quote come last.
- **One button** (rule 14): "Review and apply (N)". The count is what
  would actually be written; with nothing to change it says so.
- **Include, edit and answer live in the open row.** Edits are held in
  state, so closing a row never loses them.
- **The receipt says what happened record by record** (Created / Updated /
  No change / Left out / Could not complete). "Undo all" reverses the lot
  through each domain's own service (rule 12).


## Performance rules

"Snappy" is a design property, and these are the rules that keep it:

1. **Compute next to the data.** Supabase is in `ap-south-1` (Mumbai); `vercel.json`
   pins the functions to `bom1`. A page makes tens of queries, and a query
   across the Pacific is 150–200 ms before it does anything.
2. **Verify the session locally.** Tokens are ES256, so `getVerifiedUser()`
   checks the signature against the JWKS (cached process-wide) instead of
   asking the auth server. The middleware, every page and every API route used
   to pay that network round trip — now nothing does. `getUser()` remains only
   as a fallback for a symmetric-key project and for the one screen that needs
   user metadata.
3. **Ask once per request.** `createClient`, `getVerifiedUser`,
   `listMemberships` and `loadSubscription` are wrapped in React's `cache`.
   The shell, the page and each streamed section share the answers; `may()`
   for six domains costs one subscription read, not six.
4. **Navigate, don't reload.** Every link is `next/link`: prefetched in the
   viewport, rendered client-side, with `app/loading.tsx` answering the tap on
   the next frame while the screen streams in.
5. **Shell first, data streams.** A screen renders its header and tabs from the
   session alone, and wraps its data in `<Suspense>` with a skeleton in the
   content's shape. Nothing that needs the database blocks the first paint.
6. **Cache what does not change per visitor.** The landing page's plan
   catalogue comes from `unstable_cache` with an hourly refresh.
7. **Ship only what renders.** `optimizePackageImports` keeps lucide and Radix
   to the handful of icons and primitives each route uses; motion is CSS, and
   the landing's script is one `IntersectionObserver` and one rAF listener.

## The mockup sheets and where they disagree

Six sheets are approved references. They differ in detail (one shows a
"Household" tab on Today, another a "Calendar" tab on Bills) and none is
complete alone. Where a mockup shows a control no story calls for, the story
wins; where a story needs a surface the mockups never drew, it is designed in
the same visual language.

## Spec gaps filled while building

Recorded so they are not mistaken for scope creep:

| Gap | What was built | Where |
|---|---|---|
| No story covers authentication UI | Email sign-up, sign-in, sign-out | `(auth)/actions.ts` |
| Household setup needs location and currency (v3 §8) but the schema has neither | Time zone only, which is the one setting that changes behaviour; the architecture stays locale-neutral | `/welcome` |
| Household setup is "step 2 of 4" in v3 but there is no profile step and inviting is optional | Sign up → household → done, shown as 3 steps | `AuthLayout` |
| Child Goals tab has no backing model | An honest "coming" state rather than a fake streak | `/?tab=goals` |
| MFA, data export and deletion (v3 §23) are not built | Listed as *Soon*, never as a working button | `/settings` |
| No story covers first-week onboarding for the Head of Family or an administrator | A household-setup card, prominent on Home for that person's first week (from their own first sign-in or promotion), one quiet row afterwards, gone at 100%; the full checklist on Manage Household. The percentage is weighted arithmetic over facts that exist, steps that do not apply (no children, no helper) are left out, and 100% is shown as an achievement | `household/setup.ts`, `ui/setup-progress.tsx` |
| No story covered what WonderHome should *sound* like, only that it speaks | A household picks the provider, language, accent, voice family, gender, named voice, rate, pitch, volume and listening device, and separately how it listens: language, languages it may switch to mid-sentence, recognition model, punctuation, profanity masking and expected words. Every one is a control Google actually honours, named in the household's words rather than the API's; the adapter drops what a given voice family rejects rather than sending a request it knows will 400. The household's own member names go as recognition hints with nobody configuring them, which is the single biggest thing that stops an assistant mishearing | `voice/settings.ts`, `voice/google.ts`, `/settings/voice` |
| Product-direction v4 §7 asks for a sustained, hands-free exchange that transcribes as it goes, but names no provider | Browser-native `SpeechRecognition`/`speechSynthesis` only — no credentialed voice vendor is invented. A live turn's speaker is shown as a small caption ("Priya" / "WonderHome") above the existing bubble rather than a separate transcript panel, so the warm chat surface stays the one place a conversation is read, live or not. Ending the session posts a deterministic recap (`summary.ts`) the same way `status.ts` composes an answer: arithmetic over what was recorded, never a second model call | `ui/use-live-voice.tsx`, `conversation/summary.ts`, `ai/assistant.tsx` |

## The shared UI kit

All of it lives in `@wonderhome/core/ui/*` and no screen invents its own:

| Part | What it is |
|---|---|
| `BrandMark`, `Wordmark` | The gradient house-and-heart mark, inline SVG, and the name beside it set once in the brand's ink (`WORDMARK_LETTERS` in `brand/mark.ts`) |
| `Avatar`, `AvatarGroup` | Initials on a name-stable tint; a role glyph, never colour alone. `cardTintFor` gives the same tint as a card background, for a row that wants colour behind the whole thing rather than only the circle |
| `IconTile` | The tinted glyph square every row begins with; tone by domain |
| `ActionRow` / `NavRow` | Name, one line of reason, one action or a chevron |
| `Pill` / `PillLink` / `Badge` | The small rounded action or state label. `Badge` grew five domain-coloured tones (`money`/`meals`/`school`/`people`/`home`, reusing the same tokens `IconTile` already carries) alongside its urgency ones (`attention`/`risk`/`handled`), for a row that wants to say *which domain* rather than *how urgent* — Home's Today's-focus rows use a domain tone once an item's risk is too low to earn "Needs attention" |
| `MetricCard` / `MetricGrid` / `StatChips` | The counts under a greeting |
| `ExpandableMetricGrid` (with `MetricDetailList`/`MetricDetailRow`/`MetricDetailEmpty` for a panel's own rows) | A stat card that opens in place onto the real entries behind its count (rule 21), chevron down rather than a link's chevron right. Built for Home's four counts (Need you / Handled / Upcoming / Checked) and Kids & School Overview's three (Need you / Live work / Checked), all of which used to only link away to another screen — now each opens onto the actual items (reusing `AgendaExpandableRow` and the same `ExpandableRow` + `SchoolItemDetail` rows the sections below already render, never a second thinner list invented for the card), an empty-state line when there are none, with the original destination still reachable from inside the open panel. Same responsive shape as `MetricGrid`: single-column full-width by default, `pairs` opts into the two-per-row exception (rule 19) for short one-word labels only |
| `ExpandableMetricRow` | Three counts side by side at every width — the owner's calls for Kids & School (2026-10-18) and Bills & Finance (2026-10-20), rule 19's written exceptions. Each tile stacks icon, number and label so the label has the tile's whole width and wraps rather than being cut (rule 15); the open tile's entries show in one full-width panel under the row, one tile open at a time (rule 21). Never more than three, and only for short count labels |
| `InvitationCard` | The decorated invitation a guest opens from an event's link (story 26-009): a design's garland across the top, a double frame, mirrored corner ornaments, the one handwritten "You're invited!" (rule 2) and everything a guest needs in plain type. Its festive palettes and drawings live in `family/invite-templates.ts`, the one source the WhatsApp postcard (`e/[token]/opengraph-image.tsx`) is drawn from too — the invitation's own colours, used on invitation surfaces only and never for a control, which is why they are hexes there rather than theme tokens |
| `DomainCard` / `DomainGrid` | A household domain as a tile |
| `SegmentedControl` | Link-based tabs with `aria-current` |
| `Timeline` | The day as a vertical timeline |
| `CalendarItem`, `ResponsibilityCard`, `HandledList` | Domain rows |
| `HomeIllustration` | The original warm-house-and-tree illustration (rule 8). Moved here from `apps/web` once the nav drawer needed the same decoration the Home screen and the landing page already used, rather than a second one invented for it |
| `CozyCornerIllustration` | A second original illustration (rule 8) — a cat that tiptoes in from the right on arrival, settles, then blinks now and then and flicks its tail (`wh-cat-sneak`/`wh-cat-blink`/`wh-cat-tail` in `ui-theme.css`, transform only, all three removed under `prefers-reduced-motion`, leaving the cat sitting still with its eyes open), a mug, a stack of books and a plant by a sunlit window — for Home's greeting header, with the brand's handwritten line laid over it and a date/household-name chip on top (never an invented temperature: WonderHome has no weather provider, so this shows the one thing it genuinely knows) |
| `NotificationCard`, `CertificationItem`, `ActionPreview` | Threaded notification, a belief with provenance, an approval card. `CertificationItem` (HomeBrain Review) also takes optional `learnedAt` and `confidence`: the fact, its source, when it was learned, a confidence in words (never a bare score, rule 9) and whether anyone confirmed it, per HomeBrain 2.0 §12 |
| `HomeSendFindings`, `TranscriptCheck` (app, `home-send-intake.tsx`) | HomeSend's review step (Wave 3 §13, §17): "What I found" — the summary, the source and when in words ("A PDF you sent · 23 Sep"), confidence as High/Medium/Low (never a bare score, rule 9), and a plain line when the content's instructions to WonderHome were ignored; and the voice-note check that shows what was heard and waits for a person to confirm or retype it. The inbox's "Failed safely" rows use labelled icon buttons (fill in by hand, dismiss) so the name keeps the room (rule 11) |
| HomeSend reconciliation and subject question (app, `home-send-intake.tsx`, Wave 3 §9–§13) | When what was sent is already on record, the review opens with one plain sentence ("I found Asmi's existing Science Exhibition for 28 Sep. This message says it moved to 29 Sep. Update the existing event?") and one path per job (rule 14): *Update existing* / *Cancel existing* in Primary Blue, *Keep existing*, *Add as new* — never two buttons that both mean "add". Who it is for is a picker (rule 20) that starts on "Choose who this is for" and is required when the household has more than one child it could be for, under the one question that says so — never a pre-selected guess. Several needs from one notice ("I found 3 things: …") are checkboxes, each written, named in the inbox and undone on its own (rule 12); a need is never ticked for the person |
| HomeSend confirmation line and "added on its own" (app, `home-send-intake.tsx`/`home-send-inbox.tsx`/`home-send-sheet.tsx`, Wave 3 §12) | The review says *why* it is asking, in words, only when that is news: a bill or a health document carries one quiet line saying it always waits for a person; a low-confidence reading opens with its one question ("Is this something to buy: “Rice”?"). Something the household's own autonomy setting let WonderHome apply arrives as done — an info alert naming what was added and why, with its Undo right there (rule 12) — and stays in "Recently handled" as "· Added on its own", so an automatic write is never mistaken for a person's. "Keep existing" reads back as "Kept existing", not "Dismissed" |
| `ProgressRing` | A percentage that is arithmetic, with real text in the middle |
| `SetupProgressCard` | Household setup in three shapes (prominent on Home, compact, full on Manage Household). The full checklist is grouped by what each step is about (the owner, 2026-10-25): Your household and people, How the home runs, Home and money, Everyday life (`SETUP_GROUPS` in `household/setup.ts`), each heading with its own "x of y done", counted from the steps that apply (rule 9). Rule 17: related steps sit together. A group with no step that applies is left out |
| `SearchBar` | Search that submits to the assistant, because search and ask are the same thing |
| `Sheet`, `ConfirmationSheet`, `ToastProvider` | Radix dialog and toast |
| `EmptyState`, `ErrorState`, `LoadingState`, `Skeleton` | The three states |
| `ScriptAccent`, `LeafDecor` | The handwritten line and the botanical corner |
| `AiOrb`, `ChatMessage`, `SuggestionChips` | The conversation. `ChatMessage` no longer renders `AiOrb` beside an assistant bubble — alignment (`flex-row`/`items-start`), the neutral surface background and the flat top-left corner already distinguish an assistant turn from a member's without a second visual cue. `AiOrb` itself is unchanged and still used for the quiet-state hero (`assistant.tsx`, 88px) and the landing mockups. Since 2026-09-24 a `sentAt` prop puts the time in the bubble's bottom corner, the way a messaging app does: beside a short message's last words, or on its own line in the corner when the text needs the width. `ChatDayDivider` is the centred date pill between days ("Today", "Yesterday", "September 7, 2026"). Both are formatted by `conversation/message-time.ts` in the household's time zone, never the browser's or the server's, so the server render and the browser's agree and "Today" means the household's today |
| `MobileHeader` `search` / `AppShell` `headerSearch`, `fill` | A screen's own search in the header, in place of its title: the mark beside it on a phone, and in place of the global search on desktop (the page title stays as an sr-only `h1`). First used by HomeTalk's message search (`apps/web/app/ai/conversation-search.tsx`), which only reads: asking something new is still the composer's job (rule 13). `fill` is for a screen that fills the viewport down to the tab bar and scrolls inside itself; it stops `--wh-tabbar-raised-overhang` (the raised button's real ~15px rise) above the bar instead of the full `--wh-tabbar-raised-clearance`, so no empty band sits under its last line (rule 15). Scrolling pages keep the full clearance |
| `TalkComposer` | The one way into the assistant, with four states: type, speak-to-text, send, and a live voice conversation. Replaced `ChatComposer` + `VoiceInputButton` + a toggle, which between them could not say which of two voice intentions a tap meant. An optional `onAttach` prop adds a paperclip button beside the mic (Phase C, HomeSend) — a second input *modality* of the same one door, not a second door: rule 13 still says a screen never gets its own "Ask AI" shortcut, but a photo or a pasted forward is not a question, it is content, so it earns a control here rather than being typed out by hand | A `liveEngine` prop (voice phase 3) picks what runs behind the live control — WonderHome's own listen/speak loop, or Gemini Live via `useGeminiLive` — without a second control: the household chooses once in Voice settings, and the composer shows the same live field, pause and end button either way (rule 14). Since the two-row redesign (2026-09-24) the words take the full width on top and the controls sit in one row beneath: `+` (HomeSend, was the paperclip), the live-engine picker, then the mic and Send. The picker is a Radix `DropdownMenu` radio group offering only WonderHome and Gemini Live (never other model brands — which model answers a typed turn is the household's AI-key setting, not a composer choice); it starts from the household's Voice setting, a member's switch is remembered on that device only, and Gemini Live is disabled with the server's own reason whenever the gate says it cannot run. On a phone the round controls step down to 40px so the row fits 360px without clipping Send (rule 15).
| `HomeSendSheet` (`apps/web/app/_components`) | HomeSend v1's own sheet, opened by the composer's paperclip: choose upload-or-paste, review what WonderHome read (or fill it in by hand when no provider is configured), confirm into the real domain table. Mirrors `AddHomeworkButton`'s screenshot-import shape — extraction only ever fills a form, the form's own submit is what writes anything — generalised to three destinations (bill/school item/grocery item) instead of one. The confirm step itself (`HomeSendConfirmStep`/`HomeSendConfirmFields`) moved out to `home-send-intake.tsx` once a second caller needed it |
| `HomeSendInbox` (`apps/web/app/_components`, behind `/home-send`) | The rule-13 exception's own screen: a dashed drop zone (drag a file on desktop, tap "Choose a photo or file" everywhere — drag has no phone equivalent, so the tap path is never secondary), a paste toggle, then the same `HomeSendConfirmStep` the sheet uses. Below it, "Needs your review" (received/classified items not yet confirmed) and "Recently handled" (routed/dismissed) — an inbox the sheet never had room for |
| `Switch` | An on/off setting, not a choice among options (`SegmentedControl` is that) — first used for the live-conversation toggle below the composer's Send button |
| `Select` | A labelled choice among a fixed list. Deliberately the browser's own `select`, because on a phone that opens the OS picker — reachable and thumb-scrollable, which a hand-built dropdown has to re-earn and usually does not at 360px |
| `ComboboxField` | A choice among values a household has already typed — a grocery name, a category, a unit — that must never refuse a genuinely new one. A real `<select>` of the existing values (same OS-picker reasoning as `Select`) ending in "Add new…", which swaps in a plain text field for the value nobody has used yet. Replaces `Field` + `<datalist>` on the Groceries add/edit form (rule 12: a field with real answers offers them, never a fixed list that refuses the true one — and unlike a `<datalist>`, whose suggestion popover is unreliable on mobile Safari, the options are an actual dropdown a phone can open). An optional field passes `emptyLabel` ("Not recorded"), a real first option submitted as empty, so an answer once given can be cleared again, not only replaced (rule 12) — used by a transaction's payee/kind and a member's gender |
| `Stepper` | A small whole number moved with − and + ("how many children?"), for a count too small to deserve a keyboard (onboarding sheet, Family basics). The value is a real hidden form field, so the form posts it without script; each button says what it does ("Fewer children", rule 10's "never a control that says nothing"), and the number is announced as it changes |
| `ChoiceChips` | A short, known set of answers shown all at once as chips — a work schedule, the days a helper comes — when seeing every option helps more than a menu (rule 20: a choice is picked, not typed). Real radio buttons or checkboxes under the chip styling, so the group posts without script and arrows move within a radio group; chips wrap, never clip (rule 15). Given `value` and `onValueChange` it is controlled, for a choice that saves the moment it is made (the notification center's "When", 2026-10-22): a timing like "When it's time to start cooking" wraps as a chip where a closed `Select` would cut it at 360px. A longer or open-ended set stays a `Select`/`ComboboxField` |
| Onboarding frame and screens (app, `apps/web/app/onboarding/`, story 02-009) | Setup is one task at a time, so it has no navigation: a back chevron, "Step 2 of 4" with its bar, and — only on the screens with no "I'll do this later" of their own — a close that does exactly that, so the two are never both on screen (rule 14). The people steps share one tab row (Adults · Children · Pets · Help) whose tabs *save and then move*, so switching never loses what was typed. Review rows are rule 4's shape: tile, the responsibility, one line of why these owners, then the owner picker and a Keep chip (unticked means "not for us", and it is not suggested again). The summary's rows are ready or carry their one way in; a ready row has no chevron, which is itself the message. Home's resume card is the whole row as one link with "Continue" drawn inside it, not a second button beside it |
| `Slider` | A value on a scale with the value always visible beside the label, in the unit a household reads ("1.15×", "-2 semitones"), and both ends of the scale named underneath. A bare range input says something changed but never what it changed *to*, which rule 15 does not allow |
| `ExpandableRow` | A row that opens in place instead of leaving the page: a downward chevron that turns to face up, revealing already-rendered content below it. Built to replace Home's family and househelp rows, which linked to `/family?member=…` — a query the Family screen does not read, so the chevron promised navigation it did not deliver (rule 10). First used to show a member's or a helper's own responsibilities inline; now also the Family and Househelper screens' own member rows, full-width and never a half-width card (`PersonCard` retired), showing everything the household knows about that person — name, relationship, nickname, occupation, sibling order — and an edit control for Admins (rule 12); Home & Upkeep's own assessment rows, revealing status, risk and due date rather than squeezing them into the summary line; `CertificationItem`'s beliefs, whose Confirm/Correct/Remove controls (rule 12) and full source/category/risk/last-checked detail now live behind the same chevron instead of always-open under the claim; and Groceries' suggestion rows on both Overview ("Smart insights", via `AgendaExpandableRow`) and List (reason/evidence/needed-by/estimated-cost behind the chevron rather than crammed into one line). `trailingCorner` puts a row's own icon controls and the chevron in its top-right corner so the lines under the first get the full width (rules 11 and 15): Meals' like and dislike, where a column of icons squeezed the dish's time line |
| `AgendaExpandableRow` (`apps/web/app/_components/agenda-expandable-row.tsx`) | The generic `HomeAssessment`-as-chevron-row `ExpandableRow` wraps — status, risk and due date behind the arrow. Domain-neutral by construction (it only reads the shared assessment shape), so it moved out of a Home-specific filename (was `HomeAgendaRow`) the first time a second domain (Groceries' "Smart insights") needed the identical row rather than inventing its own |
| `AppShell`, `MobileHeader`, `PrimaryNav`, `NavDrawer` | The shell. The phone tab bar's icons are pictorial rather than flat outlines (a two-tone calendar-and-check for Today, two people and a heart for Family), and the active one sits in its own soft pill rather than only changing colour. `NavDrawer`'s domain rows carry the same tinted `IconTile` the desktop sidebar's now do (`SidebarLink`'s new `tone` prop), and it signs out through the shared `identity/session-actions.ts` action — a real form post, not a link, since a link cannot be trusted to only run when a person actually meant it |
| `ChoiceList` | One answer from a long, known list shown in full: a language, a region, a currency (story 22-003, rule 20). It is a search box above real radio buttons, so the form posts without script and arrow keys move through it. Each option carries its own `lang` and `dir`, so a language's native name is shaped by the right font and direction whatever the page's language. The selected option shows its check, and a search with no matches says so rather than showing an empty box. A short list stays `ChoiceChips`, and a list only an Admin may change is shown read-only instead |
| `AnswerChoices` (`ui/answer-choices`, story 14-053) | The answers to pick under HomeTalk's question (rule 20, the owner 2026-10-26: "give easy contextual answers to pick from"). One answer is a `radiogroup` of 44 px chips that answers the moment one is picked — arrows only move focus, Enter or Space picks — so a keyboard never sends by moving. Several answers are `ChoiceChips` checkboxes (all ticked to start) with one Primary Blue Send and any standalone answer ("Not now") beside it. A choice without words ("Another day…") hands the cursor to the composer. Shown under the latest assistant message only, greyed once anything follows it; the composer always stays, so a choice is never the only way to answer. Labels wrap, never clip (rules 11, 15) |
| `PreviewInfo` (`ui/preview-info`, story 14-054) | A settled HomeTalk turn's action preview behind a small "i" just left of the reply's time (the owner, 2026-10-26: "do not show separate card for action preview, rather show a small i icon left to time"). A 16 px icon with a 44 px tap target (`before:-inset-3.5`), named "Details of what WonderHome did"; it opens the same `ActionPreview` in a `Popover` from `sm` up and a bottom `Sheet` on a phone, Radix keeping Escape, a tap outside and focus, which returns to the "i". `ChatMessage` takes it as `timeLead`, and `ChatTimeRoom lead` keeps room for it on the last line. A preview still waiting for a decision (Confirm / Change / Cancel) stays an inline card: a decision is never behind an icon. "Can be undone" only on a done turn whose preview says so, never under a question |
| `DocumentLocale` (shell) | Sets `<html lang>` and `dir` from the viewer's language. The root layout stays static, because reading a cookie there would make every page dynamic. For the same reason the shell uses logical properties (`ms-`/`me-`, `start-`/`end-`, `text-start`) and mirrors directional icons with `rtl:rotate-180`. The brand's own English (the wordmark and tagline) keeps `dir="ltr"` inside a right-to-left page, and `ScriptAccent` takes `dir="auto"` so an English line keeps its punctuation in place (rule 2) |
| `CurrencyField` (`apps/web/app/_components`) | A money record's currency: the household's currencies to pick from, starting at the household default, plus "Another currency…" for one not listed (rule 20). The default applies only to a new record. A record's own currency is never changed by a later household change, and nothing is converted (rule 22) |
| `PersonalizeCard` (`apps/web/app/_components`) | Home's one invitation into the optional localization setup, shown to someone who has not finished or dismissed it. It has one action, which resumes the setup where it was left, and one dismiss, which is itself a form post. It never appears while family setup is still showing on Home, so the two never compete (rule 14) |
| `ReminderRow` (`apps/web/app/_components/reminder-row.tsx`, story 23-005) | One reminder in the notification center, built on `ExpandableRow` (rule 21): the category's `IconTile`, the title, a priority word (High in amber, never red — red stays for the critical, rule 3), an unread dot and the time. Opened, it shows the live record behind it as a small definition list — never a copy stored on the reminder — then one line of why it came when it did, then the one committing action (Mark as paid / Mark done, in Primary Blue, only when this person may actually do it), a link to the record, "Remind me later" (`ChoiceChips` presets, then a picked day and time — rule 20) and a quiet Dismiss. The actions post and then redirect with a closed code, so the confirmation survives the row itself disappearing |
| `QuietHoursCard`, `ReminderPreferencesCard` (`apps/web/app/_components/reminder-settings-form.tsx`, story 23-007) | Notification settings as choices, never typed times: quiet hours are two quarter-hour `Select`s worded in the viewer's own time format, with the household's time zone named underneath; each kind of reminder is a tile row with an On checkbox and the policy's own presets. Each card is keyed on its saved values so it redraws with what was actually stored |
| `ReminderDigest` (`apps/web/app/_components/reminder-row.tsx`, story 23-011) | "HomeBrain summary · Today": a short card above the notification list naming today's reminders in the order they come, each with its category tile (small) and time. Built from the very rows below it, so it can never say something the list does not (rule 9), shown only with more than one thing, and hidden for anyone who turned it off. A summary, never a second list to act from — the rows below keep the actions (rule 14) |
| `SmartRemindersCard` and "What comes to you" (`reminder-settings-form.tsx`, `settings/notifications/page.tsx`, stories 23-009, 23-011, 23-012) | Two plain checkboxes — the day's summary, and learning when the person usually acts — each saying what it does and what it never does ("a timing you chose above always wins"). Beside it, the responsibilities that route reminders to this person, first or as backup, as rows of name plus one line of why, with one link to change them on the Responsibilities screen rather than a second editor here (rule 14) |
| Grouped school day in `ReminderRow` (story 23-008) | "Aarav — 3 things for tomorrow" opens to each item with its due date, marked "(done)" once it is, and one committing action that says its count ("Mark all 3 done") — never a button that would only do part of what the row names |
| `InstallBanner` (shell, story 00-011) | The invitation to install, at the very top of the page above the header, in the flow so it pushes the page down and never covers it (rule 15), taking the top safe-area inset. The brand mark, the name, one line of what installing gives in words (home screen, full screen, one tap — never a claim the app cannot keep, rule 10), Install in Primary Blue because it commits (rule 3), or "How to" on iOS opening the two steps in place with the Share glyph inline, and a 44px close. Whether it shows at all is `pwa/install-eligibility.ts`, never the component. Rendered by `AppShell`, `AuthLayout`, the landing, Help signed out and the legal page; slides in once per page load (`wh-banner-in`), and not at all under reduced motion; carries the reader's `lang`/`dir` so Arabic mirrors |
| `PrivacyNote` (kit) | One small line under a form that asks for personal details — an address, a date of birth, a photo: a shield in the handled green, "You're trusting us with your family's private details…" in plain words, and one link to `/legal#your-information`, opening in a new tab so a half-filled form is never lost. Caption size and subtle colour so it reassures without competing with the form; once per screen (rule 2's restraint applies to it too). The words promise only what the code does; `docs/privacy/your-personal-information.md` maps each promise to where it is enforced |
| `PlaceSearchField` (`apps/web/app/_components/place-search-field.tsx`) | A real place, picked (rule 20): typing asks our server, suggestions list name, then the rest of the address, then the distance from home for a school; a pick becomes a card with its tile, the full name wrapped never cut (rule 11), "Picked from Google Maps", an Open in Google Maps link and Change. Without a key it is a plain field, never a dead search box (rule 10) |
| `PhotoPickField` (`apps/web/app/_components/photo-pick-field.tsx`) | A photo chosen on a person's or pet's setup card, previewed at once and saved with the form; Change and Remove beside it, and Keep photo to undo a removal before saving (rule 12). Shrunk in the browser first, so a phone photo never fails on size |
| `AddMenu` (kit; first used by Health & Fitness, `apps/web/app/_components/health-add-menu.tsx`) | One Add for a screen that can add many kinds of thing (rules 12, 14 and 17; the owner, 2026-10-21: "too many entry options"). A single Primary Blue pill opens a sheet of every kind, grouped by what the person is deciding, each row an `IconTile`, the kind's own name and one line of what it is for, so two close-sounding choices (a checkup that comes round versus an appointment on a set day) are told apart in words. Picking one closes this sheet and opens that kind's own form, the same one its old pill opened (`defaultOpen`/`hideTrigger` on each form button), so nothing that could be added before becomes unreachable. A screen with two or three kinds keeps its pills; this is for the screen where a row of pills had become a wall |
| `SidebarLink` `badge` | A count of what is new beside a secondary-nav entry (the drawer's and sidebar's Notifications), as a small primary pill with an `aria-label` ("3 new") so the number is never colour or position alone. The label gives way to it rather than being clipped (rule 11) |

### Tailwind has to be told about the shared package

Tailwind's automatic source detection never looks inside `node_modules`, and
the workspace links `@wonderhome/core` there. Without the explicit
`@source "../../../packages/core/src"` in `apps/web/app/globals.css`, a class
used **only** by a shared component is never generated.

**A conversation in progress shows on the one door (`TalkButtonDisc`, `components/shell/talk-activity.tsx`).** While the composer is listening or holding a live conversation, the raised HomeTalk button in the phone tab bar pulses, with a steady primary ring around it and a soft wave behind it. A screen reader hears "Conversation in progress". Under `prefers-reduced-motion` the ring stays and nothing moves, so the state is still shown without motion (rules 3 and 10). The composer is the only writer of that state, and nothing else may set it.

**An event row opens its plan (`CalendarItem`'s `href`).** A calendar row with an `href` becomes a link with a chevron, and its own action, such as the gift pill, stays a separate button. It opens `/family/events/[id]`, the event's full detail (rule 21). A plan needs more than an in-place panel can hold: who is asked, the invite link, guests' replies. So this is a page, not an `ExpandableRow`. Home's expanded event row links to the same page, so there is one way in (rule 14).

**A grocery row holds two amounts that never stand in for each other (`GroceryRow`, Groceries Phase 1).** Left to right: a slim status bar, the household's own photo or an illustrated tile (`groceryIcon`), the name with its category under it (wrapped, never cut — rule 11), IN STOCK, TO BUY and a chevron to the item's page. The bar says how much is at home: red when there is none, amber at or below the item's low level, green when there is enough, and grey when nobody has said. Each colour also has a word, read by screen readers and shown on hover, so colour is never the only signal (rule 3). The −/+ belong to the caller and only ever change the amount to buy. Stock changes only on the item's page, with **Update stock**, so a stray tap never changes what is at home. An item that is not on the list shows one `+ cart` button instead of an empty `− 0 kg +`. At 360px the two amounts sit on their own line under the name. On desktop the row is a wide list row, never a product card. "To buy" and "Use soon" are views of the same rows, never a second list (rule 14). The mockup's green buttons stay Primary indigo, because they commit (rule 3). Its retailer logos are left out: this is not a storefront.

**HomeTalk says hello once (`WelcomeVoice`, `conversation/welcome.ts`).** After setup, HomeTalk opens with a short welcome as ordinary messages in the conversation. It is never a modal or a tour, so it scrolls, is searchable and is kept like everything else said there. It is three messages, not a wall of text: who is home, how to talk, then one question. Each answer gets one line back and the next question, never a questionnaire (spec "one question at a time"). Sound plays only when the browser allows it. Otherwise one quiet "Hear the welcome" pill sits above the conversation, and the words are on screen either way (rule 10).

**Pets on Home sit with the family.** The Pets card comes directly after Family status and before Househelp, because pets are family. It shows the same rows and `PetDetail` panel as the Family screen, opening in place (rule 21) and read-only, with one "See all" back to Family, where pets are changed (rule 14).

**The Family Calendar's kit (`calendar-entry.tsx`, `calendar-month.tsx`, `calendar-day.tsx`, `calendar-year.tsx`, story 12-009).** Every calendar surface draws from these, never its own cell or block.
- `CATEGORY_LOOK` is the one map from a calendar category to its icon tile and dot colour. The colour is on the tile and the dot, never on text (rule 3); a category is always also said in words.
- `CalendarEntryRow` is rule 4's row for an entry: tile, the title in full (rule 11), when · who, then a place or a holiday's source. "Proposed" is a dashed edge and the word; "Repeats", "Just you" and "Protected" are words. A row with nowhere to go (a holiday) is not a link.
- `CalendarMonthGrid` keeps seven columns at 360px by putting only the date and up to three dots in a phone cell; titles appear from `sm` up, two at most, then "+N more". Every cell is a link to that day with a spoken label ("Tuesday 20 October, 2 things on").
- `CalendarDayGrid` places timed entries on an hour grid, overlapping ones side by side (`calendar/layout.ts`), each at least half an hour tall, growing to its full height on hover or focus so a title is never cut (rule 15). `compact` is a week column.
- `CalendarWeekStrip` is the day view's seven-day strip: the selected day filled in Primary, today ringed.
- `CalendarYear` is twelve small months, two to a row on a phone (rule 19). A day is tinted by a count of what is on it, never by a title, and the legend says so in words.
- Below `lg` the week is seven stacked days, never a squeezed seven-column grid (rules 15 and 19). The grid opts out of the primary-area swipe with `data-swipe="own"`, so a horizontal swipe there moves the month (rule 16), and pinch moves between Year, Month, Week and Day; the ‹ › buttons always exist.

**The phone's bars step aside while you read (`ScrollChrome`, `shell/scroll-chrome.tsx`).** On a phone, reading down a page slides the header up first, after a short scroll. Keep going and the tab bar follows, its raised assistant button with it, so the page gets the whole screen. Any scroll up, the top of the page and the very end of it bring both back. The tabs are always one small flick away (rule 6), and the last row or closing `QuoteCard` never ends behind a bar about to return (rule 15). The desktop's sidebar and header never move. A screen that scrolls inside its own panel, like HomeTalk's conversation, keeps its bars, so the composer is never left floating. Reduced motion hides the bars without the slide (rule 10). The bars carry `wh-chrome-top` and `wh-chrome-bottom`; the component only sets `data-wh-chrome` on `<html>`, so the shell stays server-rendered.

**HomeTalk floats over other apps (`LiveTalkProvider`'s `float`, `components/ui/live-float.ts`, story 04-020).** A live conversation can leave the app: Float, beside End in the composer and on the live bar, asks the phone for its picture-in-picture window, and HomeTalk goes on listening and answering from the page underneath while the person uses something else. The window is a painted view of the one session — the orb with its pulsing ring, listening/thinking/speaking/paused in the composer's own words, then "You" and the last thing heard, "HomeTalk" and the last thing said — on the theme's own cream and indigo, read from the tokens so it follows dark mode. Text shrinks a step before it is ever cut (rule 15). The button exists only where the browser can float a window (rule 10); where the window will not open, the composer says so on the hint line and nothing else changes. The phone's media controls pause, resume and end the same session, never a second one (rule 13: still the one door). Closing the window leaves the conversation running; ending the conversation closes the window.

**It floats on its own when you leave (story 04-022).** While a live conversation runs and isn't paused, the window's hidden video stays armed and playing with `autopictureinpicture`, so leaving the app floats HomeTalk where the phone allows it — Safari by itself, Chrome through the media session, and one quiet request when the page is hidden. Nobody has to remember Float, and a refusal on the way out says nothing: Float stays the manual way in.

**Ingredients are rows, not a text box (`IngredientRows`, `ui/ingredient-rows.tsx`, story 25-014).** Wherever a household writes what a dish needs, each raw item is its own row: the item takes the full width and is never cut (rule 11), and how much sits beside a picked unit as a pair beneath it (rules 19 and 20). The unit picker uses the grocery list's own units, has its own way to add a unit, and shows g, kg, ml and L by symbol so it fits at half width (rule 15). Remove is an icon with an accessible name, and Add another item stays reachable (rule 12). How much may be left empty, and the shopping list then says the amount isn't known instead of guessing one piece.

**A sheet opens before the keyboard does (`ui/sheet.tsx`, story 25-016).** On a phone a sheet takes focus itself when it opens, so the keyboard rises only when a field is tapped, never mid-animation (a desktop still focuses the first field). Android lifts it with the keyboard natively (the root `interactiveWidget: "resizes-content"`); iOS is measured once per frame with no transition of its own; and the field being typed in is scrolled to the middle of what is visible once the keyboard settles. A screen never autofocuses a field on a touch device to open a sheet with.

**A child's WonderHome is the same app, brighter (`data-audience="child"`, story 08-017).** `AppShell` sets it from the viewer, so only a child's screens change: soft washes of the brand's pink, amber, emerald and indigo over the cream page, rounder cards, and `wh-kid-stars` beside the bell. The child's Home leads with the game card (`wh-kid-hero`: level, a level bar, stars, streak, and in words where the stars came from — rule 9), then missions as `wh-kid-card` cards each ending in one `KidDoneButton` ("I did it!", a tick when done, a second tap takes it back; the "+n ⭐" burst is decoration and honours reduced motion). Badges sit two to a row (rule 19). Colour never carries meaning here either: every count says what it counts.

**A child has a cat (`CompanionCat`, `ui/companion-cat.tsx`, story 08-018).** Under the game card, the child's own cat — drawn once in the kit, ginger from the `--wh-cat-*` tokens, its tail swaying and its eyes blinking, both still under reduced motion (rule 10) — says one thing at a time: what is new under the bell, the missions left, a streak to keep, a goal one tick away, the next fun plan, then a saying and an idea of the day (`school/companion.ts`, worked out from the child's own records, never stored; rule 9). "Show me" goes where a line is about, "Tell me another" moves on. The child names the cat, and the pencil renames it, with an accessible name (rule 11). The cat is decoration (`aria-hidden`); the words carry everything. Below the missions, Ways to earn stars lists each of the child's own goals with its stars and one star for school work done, the same rules `childProgress` counts by. The child picks its colour in the naming form: six coats as a radio group, each a small cat beside its word (rule 20 — picked, not typed; colour never stands alone), the big cat trying each on before they save; the coats are `--wh-cat-*` overrides under `.wh-cat[data-coat]`, never a hex in the component. What it says is dealt in turn — a reminder, then a fact for the child's age, a saying or an idea, then a reminder again — and each visit starts one line further along, so opening the page always brings something new and the reminders keep coming back.

**Three cards in a row on Groceries, by the owner's call (`MetricCard stacked`, 2026-10-20).** Above the To buy list sit At home, Not counted yet and Mark as bought, three across on a phone as stacked tiles (icon, number, then a label that wraps, never cut — rules 15, 18). The third is the action itself (`MetricCard`'s `onClick`), which replaced the full-width Mark as bought button, so there is one control per job (rule 14). It is an exception to rule 19 like Kids & School's and Bills' Overview counts, not a pattern for other grids. The list beneath is one list with no category headings (the category pills still filter it). Each row carries two equal cells under the name, In stock and To buy, each its label over its own − amount + (`GroceryRow`'s `stockControl`, `StockStepper`), so the steppers line up row after row; an adult changes what is at home right there. The header carries Add item only — To buy is the shopping list itself, so there is no separate cart (the owner, 2026-10-20) — and the pills scroll without a visible scrollbar.

**Choosing a recipe is a picker, not a dropdown (`RecipePicker`, 2026-10-20).** A native select cannot show a picture or a second line, so Plan a meal's From a recipe is a button with its chevron that opens a list in the sheet (rule 21): each recipe's picture (or a meals tile), its name — wrapped, never cut — whose it is and whether it is ready to cook, calories and protein a serving or "not counted yet" (rule 9: never a guessed number), time and serves. The filters are one row of four small dropdowns — diet, calories, protein, order (the owner asked for them compact) — so every choice is picked (rule 20); a dish that does not suit someone's own diet says so in words beside it rather than vanishing. Diet itself sits under Meals → Preferences as one select per person and one for the family, "Not set" being the way to take it away (rule 12).

**A row you tick off as you go (`TickItem`, `ui/tick-item.tsx`, 2026-10-20).** A recipe's ingredients and steps tick off while someone cooks. The whole row is a `<label>` around a real checkbox, so it is one big tap target that works without script, by keyboard and with a screen reader. A ticked row fades and its main text (`TICK_STRIKE`) is struck through but stays readable (rule 15), and the tick is a shape, not only a colour (rule 3). A step's number turns into the tick. Nothing is saved; this is a screen aid, not a record.

**The bell shows where you are (`NotificationsBell`, `shell/notifications-bell.tsx`, 2026-10-21).** On the notifications screen the header bell is filled and tinted in the active-nav blue with `aria-current`, the way a tab shows it is open (rule 3: Primary marks the active nav state).

**Icon actions on a settings row (Manage Household's playbook and policies, 2026-10-21).** Edit, Pause/Resume and Stand down are icon buttons with their words as the accessible name, and the category badge sits under the name, so the name is never squeezed letter by letter (rules 11 and 15).

### FamilyChat's compact thread and `Popover` (rules 11, 12, 15, 20)

The owner (2026-10-21) asked for a WhatsApp-compact thread. One row per
message: the time sits inside the bubble's bottom corner (an invisible copy
keeps room for it on the last line, so it never covers a word), a person's
name shows only on the first of their run, runs sit 2px apart and 8px from
the next person, and a small Today / Yesterday / date chip marks a new day.
A message's options — react, and for your own change and take back (rule 12)
— open from a long-press, a right-click or the smiley icon on the same row,
in the kit's new `Popover` (`ui/popover.tsx`, Radix underneath: focus,
Escape and a tap outside handled). Reactions are a picked set of six (rule
20), shown as a pill under the bubble's corner with each emoji's count; the
pill opens who reacted. The composer is one row that grows, sticky above the
tab bar and its raised button (`.wh-chat-composer` in `ui-theme.css`, rule
15); while its box has focus on a phone the tab bar steps aside
(`data-wh-typing`) so the keyboard, the composer and the conversation have
the screen.

### `CategoryPicker`: what something is, picked and pre-chosen (rules 19, 20, 21)
`@wonderhome/core/ui/category-picker` is how a person says what a thing is
when there are more categories than fit a short select (HomeSend's "This is",
2026-10-24). Closed, it is one row: the category's `IconTile`, its name and a
**Suggested** badge when it is the AI's own reading, with a chevron that opens
every category in place. Open, the categories sit under the part of the home
they belong to (Children, Family calendar, Money, Health, Food and groceries),
each a tile with its icon, name and one line of what belongs there. Tiles are
stacked on a phone and two to a row from `sm`: at half of a 360 px card the
names wrapped word by word, which rule 19 says makes them full width. Every
tile is a real radio, so arrows move between them and the choice posts with
or without the panel open. Nothing chosen yet opens it straight away.

### `Sparkline`: a figure's shape, never its meaning (rules 3, 9)

`@wonderhome/core/ui/sparkline` draws one series as a server-rendered SVG: no axes, a baseline, the last day dotted, the primary token only. It sits beside a figure that already says the value and its change in words ("+2 on the 7 days before"); the line only shows the shape, and its `aria-label` says the range in words. A flat or empty series is drawn flat, never smoothed into a slope. First used by the platform-admin Overview's Growth & use cards (2026-11-07). No chart library reaches the browser.
