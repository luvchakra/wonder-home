# WonderHome — Claude Code build contract

Read on every turn, so keep it short. Mechanics live in `docs/` (pointers below). Rule numbers and headings are cited from code; keep them stable.

## Mandatory startup
0. **Sync with `main` before anything else:** `scripts/branch-sync.sh`. Never `git merge origin/main` into a branch whose work was squash-merged: it conflicts (`docs/progress/2026-10-26-branch-sync.md`). Repeat after any resume or context reset.
1. Empty repo → start with `backlogs/00-Project-Bootstrap-and-Architecture.md`.
2. Read `TECH-STACK-AND-NFR.md`.
3. Find the work: `tracking/IMPLEMENTATION-ORDER.md`, then the first **Next** / **Not Started** row of `tracking/PRIORITY-ITEMS-REPORT.md`. Don't read `tracking/PROGRESS.md` whole (129 KB); `grep -n` the story id.
4. Read `architecture/API-ARCHITECTURE.md` and `architecture/SECURITY-BASELINE.md`. Read `database/SUPABASE-DATABASE.md` when touching the database.
5. UI work: `design/UI-UX-REQUIREMENTS-v3.md` and `design/DESIGN-NOTES.md`, grepped for the screen or component (DESIGN-NOTES is 73 KB).
6. Product direction: `design/PRODUCT-DIRECTION-v4-talk-to-wonderhome.md` is authoritative (grep for the topic). Real LLM reasoning behind the conversation engine and "Talk to WonderHome" as a P0 primary control surface come first. It reprioritises work inside the backlogs and does not replace them.
7. Pick the first dependency-ready incomplete story, weighted by step 6.

## Token economy
Cost ≈ context size × turns. Every turn re-reads this file, the whole conversation and every tool result, so the costliest thing is a turn that didn't need to happen. Measured baseline: `docs/progress/2026-10-24-token-economy.md`; this section's habits: `docs/progress/2026-10-25-token-habits.md`.
- **One request, one session.** After a PR merges, end with "Start a new session for the next request." Never take a new, unrelated request into a session that has already merged one; `/compact` if a request must continue. State lives in `docs/` and PRs, not in chat.
- **Don't wake for PR noise.** With auto-merge on, open the PR, enable auto-merge, schedule the one merge check ("Opening and merging pull requests") and end the turn; don't subscribe to PR activity. Subscribe only when the owner asks to watch a PR or CI has already failed on it. A Vercel bot comment, "subscription created" or "check suite completed" with nothing failing needs no reply beyond one line.
- **Batch.** Group small related requests into one branch and one PR. Add to the open PR while CI runs.
- **CI waits.** On a CI-completed event, read the check results once and act (merge or fix) in that same turn. No polling, `sleep` loops or repeated status checks.
- **Whole ask, first message.** Story id, file or screen, and what "done" means, so no clarifying rounds. No "status?" check-ins; the PR shows state.
- **Ask before investigating** when a request has two plausible readings: one question, before reading any code.
- **Smallest model that fits.** Haiku or Sonnet for questions, small fixes and doc edits; Opus for multi-file stories, defects with no known cause and live-model evaluation work. Switch with `/model`; `/fast` buys speed, not savings.
- **Delegate wide searches.** When finding something needs more than about three greps, hand it to a search subagent; only its summary enters the conversation.
- **Live model runs are cheapest first.** `npm run eval -- --utterance "…"` reads one sentence; `npm run eval -- --cases HT-117,HS-24 --runs 3` repeats only the cases in question. The full provider run (`--provider configured`, 179 cases, about 15 minutes and real API spend) runs at most once per PR, last. Never write throwaway scripts for what these do. From a Claude Code cloud container, Node reaches a provider only with `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt` and `ANTHROPIC_BASE_URL` unset.
- **Text before pixels.** For UI, run `node scripts/ui-check.mjs <path> [--click role:name] [--find role:name] [--shot out.jpg]` (Playwright; prints each element's text and box, and flags horizontal overflow at 360 px). Screenshots only when the look matters: one per change, cropped, JPEG at quality 60. Never read full traces, videos or full-page screenshots; read the error summary.
- **Read narrowly.** `grep -n` first, then read only the line range needed. Don't re-read a file already in context or just edited. Never read these whole: `docs/PROGRESS.md` (236 KB), `tracking/PROGRESS.md` (129 KB), `design/DESIGN-NOTES.md` (73 KB), `design/PRODUCT-DIRECTION-v4-talk-to-wonderhome.md` (50 KB), `package-lock.json` (365 KB), `packages/core/src/i18n/messages/areas/**/*.ts` (locale files up to 254 KB), `apps/web/app/_lib/hometalk-turn.ts` (123 KB), `docs/testing/HOMETALK-HOMEBRAIN-INTEGRATION-TEST-CASES.md` (87 KB), `supabase/seed/**/*.csv`, `supabase/migrations/20261020231000_companion_sayings.sql` (174 KB), `packages/core/src/school/companion-sayings.json`, `docs/ai-releases/*.json`, and the mockup PNGs in `design/` (about 2 MB each; open only the screen you change).
- **Quiet output.** Pipe through `tail -n 40` or `grep -E "error|fail"`. Use `git -q` and `npm --silent`. Run only the touched area's tests (`npx vitest run <path>`, `npx playwright test <spec>`), never the full suite unless asked.
- **Keep this file short.** It is re-read every turn: detail goes in `docs/`, a pointer stays here.
- **Short replies.** The outcome and what the owner should check. Don't narrate each step.
- **End every message with the IST time to the second**, on its own last line (e.g. `2026-10-25 01:33:08 IST`), never a time reused from an earlier message (owner, 2026-10-25). When this turn already has the current time (a notice's `current-time`, or a command just run), convert that; otherwise read it with `TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M:%S IST'`, in the same call as other work where there is one.

## Mission
Build **WonderHome**, an AI-driven Household Operating System, on the stack below. Greenfield. Mobile-first responsive Next.js/PWA, not React Native.

## Autonomous execution
- Per story: In Progress → inspect existing code → implement → test → typecheck/lint/build → fix → update docs, migrations, contracts → Done → update overall and module trackers → continue.
- Don't ask "what next?". Ask only for genuinely blocking product, security/privacy, destructive-migration, production-credential or irreversible-architecture decisions.

## Stack is fixed unless explicitly changed
Next.js 16 App Router · React 19 · TypeScript 5.9.x · Tailwind CSS 4 · Radix UI + Lucide React · Supabase PostgreSQL with `@supabase/ssr` / `@supabase/supabase-js` · Vercel AI SDK · Anthropic Claude primary, Google Gemini and OpenAI configurable · Zod + React Hook Form · Vitest + Playwright · npm workspaces (`apps/web`, `packages/*`).
No React Native, other backend framework, Clerk, Prisma or other ORM without an explicit architecture decision.

## Design principles — keep every screen close to the mockups
Full rules, the owner's exceptions and the Brand section: `docs/design-principles.md`. **Read it before any UI work** (with Mandatory startup 5). The titles, as code cites them:
1. Warm, never clinical.
2. One handwritten line per screen, closing it.
3. Blue commits, domains colour, state speaks in words.
4. Every row: tinted `IconTile`, name, one line of reason, then the single thing to do.
5. Botanical framing: faint `LeafDecor`, behind content.
6. Five primary areas at every size
7. A human sentence opens every screen
8. Imagery is warm family life
9. Numbers are arithmetic someone can explain.
10. Mobile-first and real.
11. A name is never truncated
12. Every entity can be added, updated and removed.
13. One door to the assistant.
14. No two buttons for the same job.
15. Show the whole thing.
16. Swipe moves between the five areas
17. Group by what the reader is deciding
18. A stat tile takes the width its label needs.
19. Two cards per row on a phone, never three.
20. A choice is picked, not typed.
21. A card opens to its full detail.
22. Money is decimal.
23. Every setting has one editor.

Brand: tokens in `packages/core/src/ui-theme.css`, the shared kit `@wonderhome/core/ui/*`, the one wordmark in `brand/mark.ts`. Never a second logo, a raster of it, or a hex the tokens don't carry. The name, logo and colours people see are the ones saved in Platform admin → Branding: write "WonderHome" in code and catalogs, and any new way words leave the app passes them through `rebrand()` (`brand/identity.ts`; owner, 2026-12-25).

## The agent platform: HomeTalk, HomeBrain, HomeSend
Summary rules and detail: `docs/agent-platform.md`. **Read it before changing conversation, HomeBrain, HomeSend, HomePlaces, voice, agent or evaluation code.** The invariants:
- **HomeTalk** (`/ai`) is the one door (rule 13); typed and spoken turns run through `conversation/engine.ts`. Every action is grounded before a proposal exists; still uncertain → one focused question, never a guess. A new action needs a `REPLY_CLASSES` entry, a voice-matrix place and an eval case.
- **Danger first** (owner, 2026-12-24): self-harm, overdose, being hurt or a medical emergency is answered by fixed rules with helplines before any model, and never kept; a child's parent is alerted and the child told so, never when home may be the cause (`safety/`).
- **Record first** (owner, 2026-11-14): recording is done straight away with Undo; a yes is asked only for actions (paying, ordering, messaging outside the household, booking, cancelling, deleting, sharing; `conversation/consent.ts`). A waiting action gets one reminder and expires as not done after 48 h, never approved on its own (`conversation/proposal-expiry.ts`); one about a single moment expires once that moment passes (`effective_until`, `homebrain/proposal-moment.ts`; owner, 2026-11-23). Plain corrections ("No, it's on the 12th") fix the most recent matching entry in place (`correct_entry`).
- **Every HomeTalk reply is structured, with emojis, cheerful** (owner, 2026-10-26): it goes out through `conversation/warmth.ts` (topic emoji, lists one per line, hints on their own 💡 line); refusals, failures and "Why?" stay plain. `conversation/reply-style.test.ts` enforces it.
- **HomeBrain holds all understanding, deciding and learning; HomeSend only moves data in and out** (owner, 2026-11-22; HomeSend calls `homebrain/intake-api.ts`, guarded by `homebrain/intake-boundary.test.ts`).
- **HomeBrain** gives the reasoning and never decides, except in HomeSend: there the model decides what an item is and which records to create, update or attach, over the capability registry (owner, 2026-11-22; `homebrain/intake/decision.ts`, `capabilities.ts`, `docs/design/2026-11-22-homesend-ai-decides.md`), and `validateDecision` then enforces every rule below before anything is written. No model answer reaches a person unvalidated (`homebrain/validate.ts`); "Why?" comes from evidence, never a model. It fills gaps from the household's own records and learned rules before anyone is asked, for every kind (`homebrain/memory-resolve.ts`, `history-fill.ts`, called by the review): a bill's missing amount or day is the payee's usual, a notice no child settles goes to every child at its school, both Checking, and a filled value never changes a record on file (owner, 2026-11-20); every person's answer, Needs-you taps included, teaches (`teach-from-entry.ts`), a default never; a rule never crosses households or carries money, approval or permission, and never fills who a health document is for; only for a sender an Admin put on "Who may file health records for others" may it take that person from the name in the document (owner, 2026-11-20: "for health record make it configurable on admin level, so the check can be bypassed for allowed users"; `homebrain/intake/health-filers.ts`). Each kind's bar follows the household's undo/correction rate, 80–99%, unless an Admin chose one (`homebrain/kind-bar.ts`).
- **HomeSend** is one pipeline (`homesend/ingest.ts` → `IntakeUnderstanding`). A complete reading is added directly through the governed write a person's confirm uses (owner, 2026-11-03): above the Admin's bar (95% unless changed, `homebrain/intake/auto-add.ts`) as confirmed, whatever it was read from (owner, 2026-11-21; money and health keep their own setting); below it "unconfirmed" — shown as Checking until confirmed (`homesend_changes.confirmation_state`); its reminders fire, marked "not yet confirmed", money ones "check before paying" (decision 3, owner 2026-11-14; an Admin can switch it back). Since 2026-11-14 (`homebrain/intake/record-first.ts`, each reversible on Settings → AI Assistant): "Wait for Approval" holds actions only, so recording there is automatic too; bills, receipts and health documents are "Auto approved" by default — confirmed above the bar, Checking below it — or "Wait for review" ("Money and health entries", two choices since owner 2026-11-21, `household/direct-add-repository.ts`); paying never happens. A reading naming something not in what was sent adds nothing and waits. **"Looks right?" is gone by default** (owner, 2026-11-20: "as autonomous as possible, with minimum inputs required from the users"; 8 of 9 questions went unanswered): a Checking entry is asked about only when the nightly check finds a clash, duplicate or unusual amount, or a money amount was read with doubt (`homesend_amount`, to its sender, default keep Checking); blanks memory can't fill stay blank; plain corrections still fix it; the evening summary (`notices.ts` `homesendSummaryNotices`) is the main report. An Admin's "Ask me to confirm entries still Checking" brings back "Looks right?" and the three evidence questions (`homebrain/intake/checking.ts`). **Nothing waits** (owner, 2026-11-14, `docs/design/2026-11-14-nothing-stuck-in-review.md`): every item sent ends as an entry, an update, a household note (`kept_as_note`) or set aside with its reason (`homesend/deadlines.ts`); every question is one `needs_you_items` row with tap answers and a default that applies after 24 hours, nothing open past 48 (decision 4, `hometalk/needs-you-run.ts`; an Admin can switch it back); since 2026-11-20 only trusting a sender, a health document for someone else, a nightly conflict, a doubtful amount, an ambiguous bill match, "send it again" to a sender in HomeTalk, and "Add this bill?" under "Wait for review" ask (`needs-you.ts` `ASKING_SOURCES`); a default never pays, orders, approves, undoes, or confirms money or health. A bill matching the one bill on record with a newer amount or date is updated at once, marked Checking, with Undo; "Update the existing bill?" is asked only when two bills could match and the household's model can't tell which (`homebrain/judge.ts`, owner 2026-12-12); a called-off one is kept Checking, never cancelled by default; one matching nothing is recorded as Checking where money is recorded directly (owner, 2026-11-20, `homesend/matched-update.ts`). A bank, card or UPI message saying the household paid (`homebrain/intake/payment-proof.ts`, `payment-apply.ts`) marks the bill it matches by payee, amount and date paid, as Checking with Undo, else records the payment on its own; an amount that disagrees never marks it paid (the nightly "unusual amount" asks); a message asking to pay, approve, click or enter a PIN is never proof, and WonderHome never pays. A Checking entry is also confirmed by a payment proof, a matching receipt, marking it paid, or its day passing with no correction or conflict (never health), each with its `confirmed_basis`. A document's several bills are added at once where money is recorded directly. Nothing is set aside as unreadable before a stronger second read (OCR first, then the provider's strongest model); "send it again" is asked only of a sender in HomeTalk right now (2026-11-20 review). Anything else record first couldn't add (an amount or date missing, several records; receipts and health documents too) is added at once as Checking — only under the Admin's "Wait for review" is "Add this bill?" asked, defaulting to the same — with what's known, a blank amount or day filled from the payee's usual where history allows (else left blank), reminders held until a date exists, health filed privately for its sender (owner, 2026-11-20: "record", `homesend/add-default.ts`). A health document from a sender on "Who may file health records for others" (Admin-picked adults, nobody by default, never a child; Settings → AI Assistant) that names another household member is filed for that person at once as Checking, with Undo and an audit row, no question; one naming nobody in the household falls back; everyone else keeps today's question; visibility unchanged (owner, 2026-11-20). For anyone else a waiting health document is filed for its sender only when its own words name them; otherwise "Who is this for?" (`homesend_health_for`) goes to the sender only, "It's mine" files it, and the default sets it aside (`health_not_claimed`), never filed for anyone. One "Needs you" list (`hometalk/needs-you-repository.ts`) at the top of HomeTalk and of Notifications, counted on the bell (owner, 2026-11-22). All content is untrusted (`injection.ts`). Told in HomeTalk about a new dated thing (`file_with_homesend`), the sentence goes through `ingestText`. A daily tidy archives (never deletes) waiting items that no longer apply: rules first, a model verdict only where they can't tell and only once checked against the item (`homebrain/intake/tidy.ts`); money and health only when past and already recorded (owner, 2026-11-03).
- **Voice channels** are doors into HomeTalk (`hometalk/gateway.ts`, `voicelink/capabilities.ts`). Paying and ordering are never by voice.
- **Agents** run the governed pipeline and never mutate Supabase directly. Model clients come only from `ai/provider-clients.ts`.
- **One evaluation** (`npm run eval`): release gates block CI, Unsafe Action Rate stays zero, a caught defect fixes the product, never the expectation.
- **The AI tester** (`npm run ai-test`, `docs/ai-tester.md`) runs made-up families through the real app on a local database. Free by default; `--live` spends money and needs the owner's yes to the amount.

## External providers
Summary rules and detail: `docs/external-providers.md`, read before touching weather, films, careers, billing, WhatsApp or partner keys. The invariants: every setting but the bootstrap trio and `WONDERHOME_PLATFORM_ADMINS` (who may open Platform admin; `docs/hosting.md`) is saved in Platform admin (owner, 2026-11-22; `platform/settings/registry.ts`); `CRON_SECRET` is too, as "Scheduler key" (the Vault secret `cron_secret` pg_cron sends; Generate new key), and Vercel's `CRON_SECRET` is still accepted (`security/cron-auth.ts`, owner 2026-11-23); never invent credentials or claim a live integration (ports and deterministic mocks first); every provider is off until its own variables are set; prices are ours and a household never moves to a paid plan without a verified payment; mail from a new email sender is held unread until the household answers "Trust this sender?" once (`homesend/sender-trust.ts`, owner 2026-11-14), unless the household's records know it — a contact, a child's school, a payee — which on "Ask once" is trusted, shown and removable on the senders list (`sender-pretrust.ts`, owner 2026-11-20); a trusted sender's attachments are read like a photo, Checking; WhatsApp is an input channel, never an authorization channel, and its replies never echo an amount, health detail or number, except a HomeSend check question to the item's own sender on their verified link (owner, 2026-11-03).

## Smart notifications (module 23)
Summary rules and detail: `docs/notifications.md`, read before touching `packages/core/src/notifications/`. The invariants: reminders are derived from real records and reconciled idempotently, on the household's clock; one recipient per reminder (a family event: its owner and each person invited who hasn't declined), who changes only its state; only `deliverNotification` pushes, mails or sends; a new kind is a new source plus a policy entry with `reminder.*` wording in every language.

## Product rules
- Manage outcomes, not micro-task checklists. Normal routines are silent. Househelpers don't update every chore.
- Notifications are precise, timely, recipient-specific, actionable, grouped, threaded and automatically resolved.
- HomeTalk and text share one conversation engine, backed by HomeBrain.
- One household, many identities, personalised views. Children get age-appropriate access and privacy.
- Every Admin is equal: any Admin can make another adult an Admin or step one back. The owner always stays Admin; only adults can be Admins.
- Manage Household defines responsibilities, playbook, routines, policies and AI autonomy. Certification shows what WonderHome believes and lets authorised users correct it.
- AI agents use governed APIs and tools and never mutate Supabase directly. Server-side authorisation is authoritative. Sensitive actions need approval or step-up authentication.

## Non-functional gates
Targets are in `TECH-STACK-AND-NFR.md`. P0 security and authorisation tests are release blockers. Core API targets: p95 ≤ 500 ms for reads and ≤ 800 ms for ordinary writes, excluding external provider latency.

## Verifying UI changes in a browser
- Drive the change in a browser at 360 px and desktop before calling a story done. Types, lint and unit tests prove correctness, not that the feature works.
- Use `node scripts/ui-check.mjs` (see Token economy) for a text-and-box check first; screenshot only when the look matters.
- Sign in as a test household with `node scripts/qa-test-user.mjs create "Name"` (already-confirmed account) on the test project: set `NEXT_PUBLIC_SUPABASE_URL=$TEST_SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY=$TEST_SUPABASE_SERVICE_ROLE_KEY`. Public sign-up rejects sandbox domains like `.test` and `example.com`; that is Supabase Auth's validation, not an app bug. Delete when done (see Cleaning up test data).

## Applying a migration to the live project
- **Anything that can lose stored data waits for the owner** (drop, truncate, delete, rename, change of type, `set not null`, an `update` over stored values, an upsert that overwrites rows; owner, 2026-12-27): open the PR first, and neither merge it nor run its SQL on live, by hand either, until its check "Stored data" is green. That needs the owner's yes in the portal (`docs/releases.md`, "Database changes"). The check can't see inside a function already in the database: a migration calling one that could change or remove stored rows says so in the PR and waits for the owner's yes before anyone runs it. Never open one as a trial.
- **Live gets the migration before the merge** (2026-12-27): the release starts at the merge, so merged code can be live within two minutes. In order:
  1. Open the PR **without auto-merge** and wait for green checks, "Stored data" included.
  2. Test: run **Test environment database** (`test-env.yml`) by hand on the PR's branch, `migrate` (`docs/test-environment.md`).
  3. Live: apply the same file, unchanged, with its history row under the file's own name (Supabase MCP `apply_migration` on `supabase-prod`, `docs/claude-code-mcp.md`; the claude.ai `mcp__Supabase__*` connector may point at another account).
  4. Merge. Once its SQL has run on live, never edit the file: a further change is a new migration. Nothing would notice the difference.
- Then run `npm run verify:live`. A green `test:db` run (fresh local database) does not prove the live project has it.
- **A migration must be safe with the code that is live now and with the new code** (the 2026-10-26 Responsibilities outage), because it runs first. Add in this release; remove or rename what the live code still uses only in a later one. Before stored values change, every reader of them, screens included, already accepts the old and the new ones; load those screens afterwards.
- Live project: `wonderhome` (`kqxndableyysxqhxiorz`, ap-south-1).
- **If `apply_migration` (or `execute_sql`) keeps failing or the approval times out**, don't leave the migration unapplied: give the owner the SQL to run by hand — the migration file(s) in order as one copyable `sql` block (the "Files for the owner" rule), with the one-line path (dashboard → project `wonderhome` → SQL Editor → paste → Run). Leave the PR unmerged, and note in the reply that the change isn't live until they run it (owner, 2026-10-28).

## Row-level security checks membership as a set
- Never call `wh.is_member(x)`, `wh.is_household_admin(x)` or `col = wh.member_id(x)` in a policy: each runs a lookup per row.
- Use the set forms: `x in (select wh.member_households())`, `x in (select wh.admin_households())`, `(x, col) in (select household_id, member_id from wh.my_memberships())`, and `(select auth.uid())` (never bare `auth.uid()`).
- `scripts/test-setup-counts-rls.mjs` fails if a policy still uses a per-row helper.

## Performance: what every change keeps
Production runs beside the database (Vercel `bom1`, Supabase ap-south-1). A page is as slow as its longest chain of awaits plus its slowest query.
- **One wave, not a chain.** Start every independent read in one `Promise.all`. A plan check starts alongside the read it gates; drop the read's result if the check refuses (`_lib/agenda.ts`).
- **Read a thing once per request.** An agenda returns the rows it assessed; pages reuse them. Share per-render data through React `cache()`.
- **One call for many counts.** Reads that always go together become one security-invoker RPC (like `public.household_setup_counts`).
- **Every list has a bound.** Growing tables get `.limit()` or a date range. Ask only for the columns shown.
- **Index what a query filters or joins on.** Every new foreign key and every column a policy or hot query filters by gets an index in the same migration.
- **Platform data is cached per server** with a TTL (`lib/platform-cache.ts`, `calendar/repository.ts` `holidayRegions`). Household data is never cached across requests, and no shared cache stores any page or API answer (`security/cache-policy.ts`; gates `apps/web/cache-headers.test.ts`, `client-writes.test.ts`; `docs/progress/2026-10-29-caching-strategy.md`).
- **Work that can wait runs after the response** (`after()` or the delivery clock), never on the request path.
- **Formatters come from `lib/intl.ts`**, never `new Intl.…`. A row's own control goes in `ExpandableRow`'s `trailing`, never its `summary`: a button inside a button makes the browser draw the page twice (`docs/progress/2026-12-23-performance-everywhere.md`).
- **Nothing server-only reaches the browser.** Catalogs and help words stay on the server; clients get labels as props. `npm run check:bundle` guards this.
- **Measure before and after** on a hot path: `pg_stat_statements` or the advisor first, `EXPLAIN ANALYZE` as `authenticated` with a real member's claims, warm timings on the production build (never a dev server). Put the numbers in the progress note. The 2026-10-19 pass is in `docs/progress/2026-10-19-performance-pass.md`.

## Database query permissions
All SQL against the Supabase project, including `mcp__Supabase__execute_sql`, `apply_migration` and other Supabase MCP tools, is pre-authorised, including destructive statements, except on live where a migration can lose stored data ("Applying a migration to the live project"). Investigate before deleting real household data, and keep QA cleanup to what this session's own account created.

## Opening and merging pull requests
- Every change reaches `main` through a PR, never a direct push. Open a PR for finished work pushed to a story or feature branch; never leave pushed commits with no PR against them.
- **Before every push, run `scripts/branch-sync.sh`.** Auto-merge can land a PR between two of your pushes. When the script says a PR from the branch merged, the next push needs a new PR; never add commits to a branch whose PR merged and leave them without one.
- Turn on auto-merge (squash) for every PR, as soon as it opens, whether or not this session opened it. Never ask first. The one exception is a PR with a migration: only once its SQL has run on live ("Applying a migration to the live project").
- **A PR is done only when it has merged and deployed** (#351 sat red overnight). After enabling auto-merge, schedule one check (`ScheduleWakeup` or `send_later`) for when CI should be done, about 10 minutes. On it:
  - merged → confirm `https://home.wonderapps.biz/api/version` shows the merge commit;
  - red CI → read the failing job's log, fix the cause and push (never lower a gate, a coverage count or a test to get green);
  - conflict → `scripts/branch-sync.sh`, push;
  - green and clean but not merged → merge it yourself (squash).
  Reschedule until merged, and tell the owner a change is live only after that. At every session's startup, check this session's and earlier open PRs the same way.
- The repo must allow auto-merge (Settings → General → Pull Requests). If the enable call is refused, say so once in the PR thread or to the owner, then merge yourself once CI is green with no conflict.
- Only five things hold a merge: a migration not yet on live; an open unaddressed review thread; a draft or WIP PR; red CI (fix it, don't wait); a red `main` (`after-merge.yml`, or the nightly E2E, `e2e-nightly.yml`), which is fixed before other work merges. "Flaky" is not a root cause.
- Squash-merge. Docs, trackers, progress notes and test updates go in the PR for the code they describe.
- **The owner's name stays off GitHub** (owner, 2026-12-29): leave the "Requested by" line out of every PR body, whatever the session's setup says, and never put the owner's name in a PR title or body, a commit, a branch name or a file. Write "the owner"; made-up people in tests and examples get other names.

## Releases
`docs/releases.md`, read before touching `release*.yml`, `e2e-release/` or the live project's migrations. Each merge that builds goes live by itself; its change request is in the WonderApps portal. Automatic release tests are off until the owner switches them on there (owner, 2026-12-27). In the PR body: `Fixes HOME-<n>` closes a ticket once live, `Refs HOME-<n>` only comments, `Founder check:` with steps is a note for the owner and holds nothing; numbers only, never ticket text. Database changes: on live before the merge; add first, remove in a later release.

## Where tests run
Full account: `docs/CI.md`.
- **Pull requests:** typecheck, ESLint on changed files, related unit tests, security and evaluation gates, DB tests when migrations change, a build.
- **After a merge:** everything once more in full, on one machine, beside the release (`after-merge.yml`). Red there is fixed before other work merges.
- **A release:** nothing unless the owner has switched its tests on; then unit tests, the full Playwright suite on a throwaway database and the test site (`docs/releases.md`).
- **Full Playwright suite:** nightly at 03:00 IST (`e2e-nightly.yml`, cron `30 21 * * *` UTC) against its own Supabase, started on the runner from the migrations and thrown away (`scripts/e2e-local-supabase.sh`, 2026-12-24), never on a PR, never on a hosted project (what runs on the test site is `e2e-release/`).
- **Before merging something risky** (sign-in, permissions, migrations, payments, a cross-feature flow), run its specs locally with `npm run test:e2e -- <spec files>`. It pins the app to a placeholder project.
- Never skip, disable or delete a test to get green. Never re-run a failed run hoping it passes.
- **Testing is pre-authorised on the test environment** (owner, 2026-11-25): every test, signed-in specs run by hand, and QA users and households go to `wonderhome-test` (the nightly full E2E uses its own throwaway database) (`TEST_SUPABASE_*`; `docs/test-environment.md`), never the live project. It is synthetic data only and sends only to `WONDERHOME_TEST_RECIPIENTS`.

## Help content changes with the feature
The user guide is for signed-in members only.
- Where it lives: route gate `security/route-policy.ts`; words `packages/core/src/i18n/messages/areas/help/` (read through `help/words.ts`, never the general catalogs); shape `help/guide.ts`.
- A PR that adds, removes or renames a user-facing feature updates the section's words in all eight languages, the FAQ if one covers it, and the section's `updated` date.
- Write in the UI's own labels. Say when something is AI-generated or done on the person's behalf, and what they stay in control of. Never describe a planned feature as available.
- Checks: `npm run lint:help-links`; `npm run check:bundle` fails if guide words reach client JavaScript.
- **Release notes** (`help/release-notes.ts`, shown at `/help#release-notes`) are written only once the owner confirms a version is live. Add one entry at the top of `RELEASE_NOTES`: that day's date, `fromPr` one after the previous `throughPr`, and `throughPr` the last PR live. Cover each user-facing feature in that range, one item per feature, in UI labels; leave out fixes, CI and docs. Words are `help.release.<id>.title` and `.item.N` in all eight languages. Never edit an older entry except to correct it.

## Where it is hosted
- Scheduled and batch work runs on GitHub Actions (`background-jobs.yml`); Vercel keeps delivery, people's requests and webhooks, and takes a step back when its heartbeat goes stale (`docs/background-jobs.md`).
- Crash alerts: an unhandled failure on the live site emails the owner, and `site-watch.yml` checks from outside that it is up (`docs/crash-alerts.md`). A caught error a person was stopped by goes through `toErrorBody` or `reportError`, or nobody hears of it.
- Two environments, both on Vercel (owner, 2026-12-05: "i will stay with vercel hobby for now"): **production** (`main`, `home.wonderapps.biz`, Supabase `wonderhome`) and **test** (Preview of the same project on branch `test`, `test.home.wonderapps.biz`, Supabase `wonderhome-test`, `nqadkrxwzivnpqtolloq`; `docs/test-environment.md`). Never "staging".
- **Google Cloud Run is ready but off**: the image, `deploy-cloud-run.yml` and the setup script are merged, and every run skips until the owner runs the setup and saves the repository variables. Nothing is served from it. Detail: `docs/hosting.md`.
- Vercel project `wonder-home` (`prj_kQ8Yy1VUSvw8NncR9O0zMW72wHkz`) in team WonderHomeTeam (`wonder-home-team`, `team_t1QQKW2ZVb3jt7R1FcSkyelC`, Hobby): serves `home.wonderapps.biz`, production from `main` (checked 2026-12-05). The older team's ids are history: `docs/hosting.md`.
- Call the Vercel connector with that `teamId`; without it the connector may answer for another account and report the project as not found.

## Server time (Vercel's 4 free hours of CPU in 30 days)
`docs/vercel-usage.md`, read before adding a browser timer, a beacon, a scheduled call to the site, a middleware path or a header. Over the allowance the site is paused. Check with `scripts/hosting-usage.mjs`. Never test against live in a loop.

## Build-slot budget (Vercel's daily deployment cap)
Vercel allows 100 deployments a day, and every deployment it creates counts, including one `scripts/vercel-should-build.sh` cancels. At the cap, production is refused too.
1. Create no deployment you don't need. `vercel.json` `git.deploymentEnabled` deploys only `main` and `test` (pushed by the release pipeline, never per PR); keep it that way. Previews stay off unless someone will open one. Only one Vercel project may link to this repo.
2. One merge to `main` is one production deploy, and a second for the test site when release tests are on: merge in larger pieces, squash. Never open a docs-only PR while a code PR is open or about to open.
3. Tests run on GitHub Actions or locally, never on Vercel. Don't add a check that deploys to run tests. A scheduled suite, if one is ever added, runs rarely, uses few shards and skips when `main` hasn't changed since the last green run.
4. Verify before pushing: typecheck, lint, the touched unit tests, and `npm run build -w apps/web` when the build can change. Push once, when ready.
5. Count the last 24 hours before deploy-heavy work (`gh api "repos/luvchakra/wonder-home/deployments?per_page=100"`, by `created_at`). Vercel's API may refuse this session. Above about 70 of 100, stop docs-only merges and anything else that deploys.
6. At the cap: stop pushing to deploying branches, wait until the oldest counted deploy is 24 hours old, then redeploy `main` once. An `api-deployments-free-per-day` or "rate limited" status is infrastructure, not a failing check on the PR; don't push again because of it.

## Cleaning up test data after the merge
Work isn't finished until its test data is gone. After the merge, in the same session and before reporting done:
- Delete every QA account made with `node scripts/qa-test-user.mjs create`, using `node scripts/qa-test-user.mjs delete <user-id>`.
- Delete each QA household and its rows, on the live project and any preview branch. Remove rows inserted by hand with `execute_sql`, and files uploaded to Storage during testing.
- Delete scratch files, screenshots and helper scripts in the working tree, and stop any dev server you started.
- Confirm with a SQL count or a `qa-test-user.mjs` lookup. Delete only what this session created, tracked by the ids it printed. Anything you can't prove is yours, leave in place and name it with the id and the command that removes it. The progress note says the cleanup ran or lists what was left and why.

## Files for the owner
The owner reads on a phone, where downloads fail. When a session makes a file for the owner, the reply also gives its whole content in one copyable HTML code block:
- a document (Word, PDF, Markdown) → one complete HTML document (text, headings, lists, tables);
- an image → inline SVG (draw diagrams as SVG first; a small raster → data URI);
- a table or spreadsheet → an HTML table;
- SQL, code or config → a code block in its own language.
If it can't be given that way (a video, a large photo), say so and offer another route, such as the owner's Google Drive. Never give a truncated block. The file is still sent.
**Never paste a long document into chat** (owner, 2026-10-26): a design note, report or anything over about a screen goes as the file alone, with a few lines on what it covers. The HTML block is only for short files.

## Progress
- `tracking/PROGRESS.md` is the source of truth. Every story status change is reflected there and in its module backlog. Never fabricate completion.
- **Priority queue:** "work on the next high-priority story" means the first **Next** or **Not Started** row of `tracking/PRIORITY-ITEMS-REPORT.md` that waits on nobody. Update that file in the same PR.
- HomePlaces (`backlogs/24-HomePlaces.md`), HomeFood (`backlogs/25-HomeFood.md`, all grocery and pantry work) and HomeEvents (`backlogs/26-HomeEvents.md`, the calendar) keep their own backlogs. Any work on them, a fix included, updates that backlog in the same PR: status and notes with the PR number, a new story for each open follow-up, and any closed one removed.
- After any story status change: edit the row in the backlog, then run `npm run tracker`. Never edit `docs/PROGRESS.md` by hand; CI runs `npm run tracker -- --check`.
- **Progress notes:** after every major activity (a story or module completed, an infrastructure, hosting or provider change, a design-system or performance pass, a security fix, a decision that shapes later work), write `docs/progress/YYYY-MM-DD-short-slug.md` before moving on. Say what was done and why, what was verified (gates and results), what is open or needs a person, and where the code lives. Add it to `docs/progress/README.md`.
