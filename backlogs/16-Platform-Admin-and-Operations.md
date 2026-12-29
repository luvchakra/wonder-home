# WonderHome — Platform Admin & Operations

## Live Module Tracking

| # | Priority | Story ID | Story | Status | Notes |
|---|---|---|---|---|---|
| 1 | P0 | 16-001 | Separate admin boundary | Done | Separate boundary; household roles confer nothing here |
| 2 | P0 | 16-002 | Admin roles | Done | Platform capabilities per role, tested |
| 3 | P0 | 16-003 | Operations dashboard | Done | Aggregate counts behind the boundary |
| 4 | P0 | 16-004 | Support access | Done | Grants bounded to 24h; household can read them |
| 5 | P0 | 16-005 | Subscription administration | Done | operator/owner only; reason-coded, audited, reuses 20-004's changePlan |
| 6 | P0 | 16-006 | AI operations | Done | Failed-run + tool-call monitoring; reuses module 14's prompt-free schema |
| 7 | P1 | 16-007 | Privacy requests | Done | `fulfillMaturedDeletions` (the real deletion job 15-007 never built — since 2026-12-24 `fulfill_member_deletion` removes everything that is the person's, files and sign-in included, and keeps an emptied member row so shared records stay readable); `privacy-requests.ts` gives staff list/refuse (operator/owner only), wired into `/platform/retention`'s existing sweep |
| 8 | P1 | 16-008 | Feature flags/audit | Done | `feature-flags.ts`: a reason-coded, audited `setHouseholdFeatureFlag` (operator/owner only, following 16-005's exact shape) turns a staged capability on or off for one household; a household reads its own flags via RLS, matching support-access grants' "the family this concerns can see it" precedent. `audit-log.ts`: `listPlatformAuditEvents` widens who may read the already-redacted `audit_events` rows fleet-wide, never what is safe to show |
| 9 | P1 | 16-009 | Platform admin landing and Performance | Done | `/platform-admin` landing with section nav (Overview, Performance, Careers); `/platform-admin/performance` shows database, advisor, budget and tip panels, aggregate only, read-only. Staff-only RPC `platform_performance_snapshot` (service role + in-function staff check); tips in `packages/core/src/platform/performance.ts` |
| 10 | P1 | 16-010 | Admin portal and settings out of Vercel | Done | Grouped sidebar (Run / Configure / Guard) after WonderWorks' admin; Overview, Households & people, Plans & billing, AI & providers, Integrations, Configuration, Secrets, Security. `platform_config` + Vault, registry in `platform/settings/registry.ts`, `runtimeEnv()` lays saved values over the environment (saved → env → default). PR "Admin portal" (2026-11-07). "Move all from Vercel" on Configuration (owner, password step-up): one transaction `platform_config_import`, never overwrites, read-back check, Copy list of Vercel variables to delete (2026-11-07) |
| 11 | P1 | 16-011 | Test connection for each provider key | Not Started | Follow-up of 16-010: a Test button per key (AI, SMTP, WhatsApp, Maps, TMDB, Resend, scanner), as Careers has |
| 12 | P1 | 16-012 | Editors in Plans & billing | Not Started | Follow-up of 16-010: plan feature policies and experiments are editable only through the API today; move the editors onto the page |
| 13 | P2 | 16-013 | Claude model choice without a deploy | Not Started | Follow-up of 16-010: `ai/model-client.ts` model constants become per-call reads so `WONDERHOME_AI_*_MODEL` can move into the registry |
| 14 | P1 | 16-014 | Actionable Overview | Done | Owner, 2026-11-07. `/platform-admin` opens with the state in a sentence, then Needs you (one action each, raised only from real signals: failing or stale background jobs, AI key alerts, HomeTalk/HomeSend/delivery failure spikes, billing differences, failed plan payments, advisor findings beyond baseline, open support grants, settings still from Vercel, Vercel variables to delete, quiet setups), Growth & use (7/30 days with deltas and sparklines, plans adding up to the total, HomeSend confirmed vs checking) and Health (jobs, HomeTalk p95, failures, advisor, migrations). One staff-only RPC `platform_overview`, kept per server for 60 s; `packages/core/src/platform/overview.ts`. Not watched yet: nightly E2E, deploy state (no GitHub/Vercel token in the portal), CSP reports (not stored) |
| 15 | P1 | 16-015 | Send feedback | Done | Owner, 2026-12-23. More → Send feedback (and the account menu, and Get help): every member picks a kind (a feature, an idea, a problem, a comment) and a part of the app, writes it, and sees where it stands with any reply; private to them, editable while Sent, removable any time, 20 a day. Staff read and answer in Platform admin → Feedback (`feedback.manage`), and unread ones raise a Needs you on Overview Since 2026-12-25 it also stands on Home and at the foot of the More menu on a phone, and in the side menu on a computer; Platform admin → Feedback has one switch that turns it off everywhere Since 2026-12-29 it reads "Feedback / complaints" everywhere and takes a complaint too |
| 16 | P2 | 16-016 | Tell the sender their feedback was answered | Not Started | Follow-up of 16-015: a reply shows on Send feedback only; a notification kind (module 23 source, policy entry and words in every language) would tell them |
| 17 | P1 | 16-017 | Crash alerts for the live app | Done | Owner, 2026-12-24. An unhandled failure on the live site (a screen, a save, an API request, a signed-in person's browser) emails the platform's owners and operators: at once for a new kind, then at most daily, a few a day in all, with nothing of a household in it. `site-watch.yml` asks from outside every 5 minutes whether the site is up and opens an issue that mentions the owner when it isn't. `docs/crash-alerts.md` |
| 18 | P1 | 16-018 | Branding | Done | Owner, 2026-12-25. Platform admin → Branding sets the name, the name under the icon, tagline, description, logo and four colours in one place; every screen, email, notification, WhatsApp, Alexa and spoken reply, icon and share card follows within a minute. Code keeps writing "WonderHome"; it becomes the saved name where words reach a person. What it cannot reach is listed on the page and in the note |
| 19 | P1 | 16-019 | Where new members come from | Done | Owner, 2026-12-27 (HOME-99). A new adult member's source is saved once at sign-up; the WonderApps portal reads totals only, through `wonderapps_dashboard.new_members_by_source`. |
| 20 | P1 | 16-020 | The owner's emails go where the portal says | In Progress | Owner, 2026-12-27. Crash, helper-jobs and AI-key alerts ask the WonderApps portal for their addresses just before sending; an empty list switches one off, and no answer means every platform owner and operator, as before. Open: try it against the portal once its side answers |
| 21 | P1 | 16-021 | Our own and test accounts are in no figure | Done | Owner, 2026-12-28. One rule in the database (`wonderapps_dashboard.left_out`) keeps staff, test and development accounts and their households out of the Overview, the totals, the plans and the new-member counts; the lists mark them "Not counted". Live 2026-12-28, the portal's own filter with it |
| 22 | P1 | 16-022 | The portal's list of people | In Progress | Owner, 2026-12-29. `wonderapps_dashboard.users_list` gives the WonderApps portal's Users page one row per adult account: account facts and counts, never a child, a test account, a secret or anything written in the app. Open: run on live once this pull request's checks are green, then merge with the next release |
| 23 | P1 | 16-023 | Customer tickets from Feedback / complaints | In Progress | Owner, 2026-12-29. Each message also becomes a ticket in the WonderApps portal: its id, kind, words, time and a link into Platform admin, never a name or a home. Built and off; turned on in Platform admin after the release that puts the agreed privacy wording on `/legal` |

**Status flow:** `Not Started` → `In Progress` → `Blocked` → `Done`

## Module Purpose
Implement Platform Admin & Operations as a first-class WonderHome domain. The module must expose API-backed capabilities to the web client and governed AI tools.

## Epic Map

- **Epic 16-E01 — Privileged Platform Operations:** stories 16-001 through 16-004.
- **Epic 16-E05 — Plans, AI Operations, Privacy & Feature Controls:** stories 16-005 through 16-009.

## Dependencies
- `CLAUDE.md`
- `TECH-STACK-AND-NFR.md`
- `architecture/API-ARCHITECTURE.md`
- `architecture/SECURITY-BASELINE.md`
- `database/SUPABASE-DATABASE.md`
- `tracking/PROGRESS.md`
- `tracking/IMPLEMENTATION-ORDER.md

## Stories

### Story 16-001 — Separate admin boundary
**Epic:** Privileged Platform Operations
**Priority:** P0
**Goal:** Build /platform-admin with server-side authorization.

**Acceptance criteria**
- Given the household state described by the story, build /platform-admin with server-side authorization .
- /platform-admin is a separate authorization boundary and every admin API verifies platform-admin role server-side.
- Administrative views default to privacy-minimized aggregate data; household content requires explicit, reason-coded and time-boxed support access.
- Admin actions such as plan changes, feature flags and support access are audited with actor, reason, target and timestamp.
- Platform roles are least-privilege and cannot be escalated through client-side parameters or hidden UI routes.
- Operational dashboards distinguish system health from household content and continue to work when individual integrations are unavailable.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 16-002 — Admin roles
**Epic:** Privileged Platform Operations
**Priority:** P0
**Goal:** Implement Super Admin, Support, Trust & Safety, Billing,
Operations, Auditor.

**Acceptance criteria**
- Given the household state described by the story, implement Super Admin, Support, Trust & Safety, Billing,
Operations, Auditor .
- A payment retry cannot create a second provider transaction for the same approved intent.
- /platform-admin is a separate authorization boundary and every admin API verifies platform-admin role server-side.
- Administrative views default to privacy-minimized aggregate data; household content requires explicit, reason-coded and time-boxed support access.
- Admin actions such as plan changes, feature flags and support access are audited with actor, reason, target and timestamp.
- Platform roles are least-privilege and cannot be escalated through client-side parameters or hidden UI routes.
- Operational dashboards distinguish system health from household content and continue to work when individual integrations are unavailable.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 16-003 — Operations dashboard
**Epic:** Privileged Platform Operations
**Priority:** P0
**Goal:** Show aggregate households, AI runs, jobs, integrations and
alerts.

**Acceptance criteria**
- Given the household state described by the story, show aggregate households, AI runs, jobs, integrations and
alerts .
- /platform-admin is a separate authorization boundary and every admin API verifies platform-admin role server-side.
- Administrative views default to privacy-minimized aggregate data; household content requires explicit, reason-coded and time-boxed support access.
- Admin actions such as plan changes, feature flags and support access are audited with actor, reason, target and timestamp.
- Platform roles are least-privilege and cannot be escalated through client-side parameters or hidden UI routes.
- Operational dashboards distinguish system health from household content and continue to work when individual integrations are unavailable.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 16-004 — Support access
**Epic:** Privileged Platform Operations
**Priority:** P0
**Goal:** Provide reason-coded, time-boxed household access.

**Acceptance criteria**
- Given the household state described by the story, provide reason-coded, time-boxed household access .
- /platform-admin is a separate authorization boundary and every admin API verifies platform-admin role server-side.
- Administrative views default to privacy-minimized aggregate data; household content requires explicit, reason-coded and time-boxed support access.
- Admin actions such as plan changes, feature flags and support access are audited with actor, reason, target and timestamp.
- Platform roles are least-privilege and cannot be escalated through client-side parameters or hidden UI routes.
- Operational dashboards distinguish system health from household content and continue to work when individual integrations are unavailable.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 16-005 — Subscription administration
**Epic:** Plans, AI Operations, Privacy & Feature Controls
**Priority:** P0
**Goal:** Manage plans and entitlements.

**Acceptance criteria**
- Given the household state described by the story, manage plans and entitlements .
- A direct API call cannot bypass the entitlement decision even when the UI does not render the feature.
- /platform-admin is a separate authorization boundary and every admin API verifies platform-admin role server-side.
- Administrative views default to privacy-minimized aggregate data; household content requires explicit, reason-coded and time-boxed support access.
- Admin actions such as plan changes, feature flags and support access are audited with actor, reason, target and timestamp.
- Platform roles are least-privilege and cannot be escalated through client-side parameters or hidden UI routes.
- Operational dashboards distinguish system health from household content and continue to work when individual integrations are unavailable.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 16-006 — AI operations
**Epic:** Plans, AI Operations, Privacy & Feature Controls
**Priority:** P0
**Goal:** Monitor agent failures without default raw prompts.

**Acceptance criteria**
- Given the household state described by the story, monitor agent failures without default raw prompts .
- The agent execution record identifies the tools used and final outcome without storing unnecessary raw model context.
- /platform-admin is a separate authorization boundary and every admin API verifies platform-admin role server-side.
- Administrative views default to privacy-minimized aggregate data; household content requires explicit, reason-coded and time-boxed support access.
- Admin actions such as plan changes, feature flags and support access are audited with actor, reason, target and timestamp.
- Platform roles are least-privilege and cannot be escalated through client-side parameters or hidden UI routes.
- Operational dashboards distinguish system health from household content and continue to work when individual integrations are unavailable.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 16-007 — Privacy requests
**Epic:** Plans, AI Operations, Privacy & Feature Controls
**Priority:** P1
**Goal:** Manage export/delete/consent workflows.

**Acceptance criteria**
- Given the household state described by the story, manage export/delete/consent workflows .
- /platform-admin is a separate authorization boundary and every admin API verifies platform-admin role server-side.
- Administrative views default to privacy-minimized aggregate data; household content requires explicit, reason-coded and time-boxed support access.
- Admin actions such as plan changes, feature flags and support access are audited with actor, reason, target and timestamp.
- Platform roles are least-privilege and cannot be escalated through client-side parameters or hidden UI routes.
- Operational dashboards distinguish system health from household content and continue to work when individual integrations are unavailable.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 16-008 — Feature flags/audit
**Epic:** Plans, AI Operations, Privacy & Feature Controls
**Priority:** P1
**Goal:** Manage flags and audit logs.

**Acceptance criteria**
- Given the household state described by the story, manage flags and audit logs .
- /platform-admin is a separate authorization boundary and every admin API verifies platform-admin role server-side.
- Administrative views default to privacy-minimized aggregate data; household content requires explicit, reason-coded and time-boxed support access.
- Admin actions such as plan changes, feature flags and support access are audited with actor, reason, target and timestamp.
- Platform roles are least-privilege and cannot be escalated through client-side parameters or hidden UI routes.
- Operational dashboards distinguish system health from household content and continue to work when individual integrations are unavailable.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 16-009 — Platform admin landing and Performance
**Epic:** Plans, AI Operations, Privacy & Feature Controls
**Priority:** P1
**Goal:** Give platform staff one landing page with a nav to its sections, and a read-only Performance section with plain-language statuses and tips (owner, 2026-10-29).

**Acceptance criteria**
- Staff only (404 for anyone else); aggregate numbers only, never household, member, email, SQL parameters or row contents.
- Every figure comes from a real source or the section says it is not measured and why.
- Tips are a deterministic rule table ordered by severity and impact, each linking a plan story.
- Action buttons on the tip cards (owner, 2026-10-29): a fixed allowlist of guarded database functions (refresh planner statistics; reset query statistics and end stuck connections, owner only with a password re-check), each audited and limited to one run per action and target per minute; schema fixes are copy-only SQL snippets, never run from the web.

**Evidence:** `packages/core/src/platform/performance.test.ts`, `scripts/test-platform-performance-rls.mjs`, `scripts/test-platform-performance-actions-rls.mjs`, `packages/core/src/platform/performance-actions.test.ts`, `apps/web/app/platform-admin/performance/actions.test.ts`, `docs/progress/2026-10-29-platform-admin-performance.md`, `docs/progress/2026-10-29-performance-actions.md`.

### Story 16-010 — Admin portal and settings out of Vercel
**Epic:** Plans, AI Operations, Privacy & Feature Controls
**Priority:** P1
**Goal:** One proper admin portal for running WonderHome, following WonderWorks' admin, with every setting that need not live in Vercel editable there (owner, 2026-11-07).

**Acceptance criteria**
- Sections grouped as WonderWorks groups its rail; phone drawer and desktop sidebar; every page checks its capability on the server (404 otherwise).
- A typed registry of every movable setting; a saved value wins over the variable, which wins over the reader's default; nothing saved means behaviour is unchanged.
- Secrets in Vault only, write-only in the UI (last four, when changed), owner only with a password step-up; never sent to a browser or logged.
- Every change audited (old → new for a setting, "changed" for a secret) and limited to 20 a minute per person.
- Bootstrap values (database keys, signing secrets, build-time values) stay in Vercel, each with its reason.

**Evidence:** `packages/core/src/platform/settings/{registry,runtime-env,store}.test.ts`, `apps/web/app/platform-admin/settings-actions.test.ts`, `apps/web/app/platform-admin/menu.test.ts`, `scripts/test-platform-settings-rls.mjs`, `scripts/check-client-bundle.mjs`, `docs/progress/2026-11-07-admin-portal.md`.

### Story 16-015 — Send feedback
**Epic:** Platform operations
**Priority:** P1
**Goal:** People using WonderHome can tell the team about features, functionality, ideas, issues and anything else (owner, 2026-12-23), and the team can read and answer it in one place.

**Acceptance criteria**
- Every member, a child or a helper included, sends from `/feedback`; the kind and the part of the app are picked, only the words are typed, and only parts they are offered are listed.
- Row-level security: the writer alone reads it; status and reply have no session grant; edits only while it is new; twenty a day per person, enforced in the database.
- Staff with `feedback.manage` list, set the status and reply; everyone else gets the platform boundary's 404.
- Words in all eight languages, with a Get help section and FAQ.
- Named "Feedback / complaints", with Complaint among the kinds (owner, 2026-12-29).
- Easy to notice (owner, 2026-12-25): on Home and pinned under the More menu on a phone, in the side menu on every screen on a computer.
- An owner or operator can turn it off in Platform admin → Feedback (on by default): every way in and its help disappear, new and reworded feedback is refused on the server, and what has arrived stays readable and answerable.

**Evidence:** `packages/core/src/feedback/feedback.test.ts`, `scripts/test-app-feedback-rls.mjs`, `apps/web/app/feedback/actions.test.ts`, `apps/web/app/platform-admin/feedback/actions.test.ts`, `docs/progress/2026-12-23-send-feedback.md`, `docs/progress/2026-12-25-feedback-prominent-and-switch.md`, `docs/progress/2026-12-29-feedback-complaints.md`

### Story 16-017 — Crash alerts for the live app
**Epic:** Platform operations
**Priority:** P1
**Goal:** The owner hears when the live app breaks, without a family having to say so.

**Acceptance criteria**
- A failure nobody handled emails active owners and operators once per kind, again at most daily while it goes on; two servers never both send.
- Only the live site sends; redirects, refusals and missing pages never do.
- No household, person, address with ids or typed words in an alert.
- The site or its database being down is told from outside the app, and GitHub stopping is told from inside it.

**Evidence:** `packages/core/src/observability/crash-alerts.test.ts`, `scripts/site-watch.test.mjs`, `docs/progress/2026-12-24-crash-alerts.md`

### Story 16-018 — Branding
**Epic:** Platform operations
**Priority:** P1
**Goal:** The whole app's name, logo and colours are managed from one place (owner, 2026-12-25).

**Acceptance criteria**
- An owner changes the name, tagline, description, logo and colours on `/platform-admin/branding`, sees a preview, and can go back to the original.
- Every screen, email, notification, message, spoken reply, export, icon, manifest and share card follows without a deployment.
- Colours that would make words hard to read are refused; colours that carry meaning (success, warning, danger, areas) never change.
- Someone who types or says the new name to HomeTalk is understood.
- What cannot follow is listed on the page.

**Evidence:** `packages/core/src/brand/{identity,palette}.test.ts`, `packages/core/src/branded/jsx.test.tsx`, `scripts/test-brand-files-rls.mjs`, `docs/progress/2026-12-25-branding-settings.md`

### Story 16-019 — Where new members come from
**Epic:** Platform operations
**Priority:** P1
**Goal:** The owner sees which posts, links and pages bring people to WonderHome, without following anybody around (owner, 2026-12-27).

**Acceptance criteria**
- The kind of place, the link's tags and the first public page are kept in the browser tab only, and saved once when the person joins. No cookie, no IP address, no full address.
- An email sign-up, a Google sign-in and an accepted invitation (always "share") each save it; a failure never stops a sign-up.
- Nothing is saved about a child, and a child's login is not counted.
- `/legal` says so, the data download holds it, and it goes with the account.
- The portal's role reads the totals and none of the tables behind them.

**Evidence:** `packages/core/src/marketing/member-source.test.ts`, `scripts/test-member-sources-rls.mjs`, `e2e/member-source.spec.ts`, `docs/progress/2026-12-27-member-sources.md`

### Story 16-020 — The owner's emails go where the portal says
**Epic:** Platform operations
**Priority:** P1
**Goal:** The owner changes, in one page of the WonderApps portal, where the emails WonderHome sends them go (owner, 2026-12-27).

**Acceptance criteria**
- Just before an alert to the platform's staff is sent, the portal is asked, and it goes to exactly the addresses answered. An empty list sends nothing.
- No key, an error or no answer in four seconds: every active platform owner and operator, as before.
- Members' emails never ask, and an address from the portal never decides who is an admin.
- The portal is told once a day which emails WonderHome sends.

**Evidence:** `packages/core/src/platform/owner-emails.test.ts`, `docs/progress/2026-12-27-owner-emails-from-portal.md`

### Story 16-021 — Our own and test accounts are in no figure
**Epic:** Platform operations
**Priority:** P1
**Goal:** No number or chart, here or in the WonderApps portal, includes a test account or one used for development (owner, 2026-12-28).

**Acceptance criteria**
- One rule (`wonderapps_dashboard.left_out`): platform staff, addresses reserved for testing, our own addresses, and accounts listed by id; their households, and any household with no real account left; their member rows.
- A household with one real member still counts, without our people's actions in it.
- The platform-admin Overview, the household and people totals, the plans and the new-member totals follow it. The account lists still show everyone, marked "Not counted".
- Our own addresses are kept in the live database only, never in this repository.
- Support grants, billing differences, AI key alerts and background jobs still show for every household: they are things to act on.

**Evidence:** `scripts/test-left-out-rls.mjs`, `docs/progress/2026-12-28-test-accounts-left-out.md`

### Story 16-022 — The portal's list of people
**Epic:** Platform operations
**Priority:** P1
**Goal:** The owner sees WonderHome's users, with what is known about each account, on the WonderApps portal's Users page (owner, 2026-12-29).

**Acceptance criteria**
- One view, `wonderapps_dashboard.users_list`, one row per account; what isn't stored is empty.
- Never in it: a password, token, code or IP address; anything written or kept in the app; a health entry, even as a count; our own and test accounts; an account that is or may be a child's.
- Only the portal's read-only role reads it, and it can't read the tables behind it.
- `/legal` says what the people who run WonderHome can see.

**Evidence:** `scripts/test-users-list-rls.mjs`, `docs/progress/2026-12-29-users-list-for-portal.md`

### Story 16-023 — Customer tickets from Feedback / complaints
**Epic:** Platform operations
**Priority:** P1
**Goal:** What people write becomes a ticket the owner can follow in the WonderApps portal, marked as from a customer (owner, 2026-12-29).

**Acceptance criteria**
- The message is saved and thanked for first; nobody waits for the portal or sees its errors. What it didn't take is tried again hourly, for a week, always under the same id.
- Only the id, kind, words, time and staff link go over. The test site sends nothing.
- Off until an owner or operator turns it on; only messages sent after that go over.
- A message removed by any path (its writer, a deleted account or home, the clean-up) is also forgotten by the portal.
- Staff see each message's ticket number, and are told of any that got none.

**Evidence:** `packages/core/src/feedback/tickets.test.ts`, `scripts/test-feedback-tickets-rls.mjs`, `docs/progress/2026-12-29-customer-tickets.md`

## Module Completion Rule
Complete dependency-ready P0 stories before P1/P2, but do not block unrelated work on unavailable external providers.