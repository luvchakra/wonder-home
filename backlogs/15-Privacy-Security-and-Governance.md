# WonderHome — Privacy, Security & Governance

## Live Module Tracking

| # | Priority | Story ID | Story | Status | Notes |
|---|---|---|---|---|---|
| 1 | P0 | 15-001 | Threat model | Done | security/THREAT-MODEL.md; revised as surfaces are added |
| 2 | P0 | 15-002 | Tenant isolation | Done | Catalogue-driven coverage test; proven to detect violations |
| 3 | P0 | 15-003 | RBAC/privacy scopes | Done | Permission catalogue plus server-side view filtering |
| 4 | P0 | 15-004 | Encryption/secrets | Done | Secret lint; redaction; HSTS and secure cookies |
| 5 | P0 | 15-005 | AI privacy | Done | Consent gate before assembly; context minimised and pseudonymised; retry is idempotent |
| 6 | P0 | 15-006 | Audit | Done | Catalogue with a coverage test; nine unrecorded actions closed; household-facing trail |
| 7 | P0 | 15-007 | Privacy Center | Done | Step-up that actually verifies; export, deletion with a grace window, retention applied by a nightly sweep; since 2026-12-24 deletion removes everything that is the person's and the owner can hand over ownership; an owner nobody can take over from closes the home with their data (HOME-22, `docs/progress/2026-12-25-close-home-with-sole-owner.md`); asked for, called off and done are each told by email (`docs/progress/2026-12-26-account-emails.md`) |
| 8 | P0 | 15-008 | Security testing | Done | Nine-area suite with a deterministic signal; SSRF guard, prompt-injection and session-abuse coverage |
| 9 | P0 | 15-009 | Hardening against AI-assisted reverse engineering | Done | The owner, 2026-10-21 (a hardening prompt). Audit and fixes in `docs/progress/2026-10-21-reverse-engineering-hardening.md`. Fixed: an open redirect after sign-in (`/\evil.com` passed the `?next=` check; one `security/same-site-path.ts` check now backs all five places); the full API description (`/api/v1/openapi`) is for signed-in members in production; the sign-in gate is deny-by-default (`/health`, `/home-send` and `/onboarding` were reachable to their pages signed out); `robots.txt` refuses AI crawlers and lets search engines read only the landing and legal pages; signed-in pages carry noindex and every page `X-Robots-Tag: noai, noimageai`; sign-in, sign-up, password reset and phone codes are throttled per hashed address (`auth.attempt`); a 429 carries `Retry-After`; every rate-limit refusal is logged; HomeBrain's answer prompt treats facts as data and never reveals its instructions, and a fact can no longer start a line of its own; `check:bundle` fails if a prompt reaches client JavaScript; a proprietary `LICENSE`; a canary record in the partner sandbox; draft terms for legal review (`docs/legal/TERMS-DRAFT.md`). Owner actions listed in the note. |
| 10 | P1 | 15-010 | Data retention: periodic cleanup framework (phase 1) | Done | The owner, 2026-10-28. Soft-delete→grace→purge framework; Admin retention window (default 90d, Privacy Centre, 8 languages); nightly cleanup engine on `/platform/retention`; counts-only audit (`retention_cleanup_runs`); soft-delete enabled for `availability_exceptions` and `family_event_changes`; hard purge gated off (G7). Design + open questions in `docs/data-retention.md`; `docs/progress/2026-10-28-data-retention-cleanup.md`. |
| 11 | P1 | 15-011 | Data retention phase 2a: passed calendar events + purge dry-run | Done | The owner, 2026-10-28 (Q1, Q4). `family_events` soft-delete on the household window (kept: `protected`, `birthday`, `appointment`, recurring), with `soft_deleted_at` reader filters across calendar/event-detail/list/chat and a resurrection-safe design (reminder readers are future/recent-only); the purge runs **dry-run only** (reports counts, deletes nothing). Reader code reads the new column, so the migration applies live before merge. `docs/data-retention.md`; `docs/progress/2026-10-28-data-retention-phase-2a.md`. |
| 13 | P1 | 15-013 | Data retention phase 2b: old data is really deleted, on a window staff can set | Done | The owner, 2026-12-24: "Keep default retention period as 2 months and make this time period configurable in the admin portal." Default 60 days (`WONDERHOME_RETENTION_DAYS`, Platform admin → Configuration → Old data; a household's own choice wins). Hidden entries are deleted for good 30 days later; settled notifications and what HomeSend set aside (with files) are deleted on the same window. Bills, receipts, health documents, household notes, school work and HomeSend items that added something are kept. No migration. `docs/data-retention.md` §11; `docs/progress/2026-12-24-old-data-deleted.md`. |
| 12 | P2 | 15-012 | Data retention phase 3: school items (household window) + "recently cleaned" view | Not Started | Owner Q3: handled/terminal `school_items` (`done`, `submitted`, `missed`, `cancelled`) on the household window, child-conservative (never a pending item); a member-facing "recently cleaned / restore" view; per-category windows if wanted. Decide first: done and submitted work counts toward a child's points (`school/goal-repository.ts`), so deleting it would lower them. `docs/data-retention.md` §10–11. |
| 14 | P0 | 15-014 | Reset home and Download full data (Settings → Danger zone) | Done | The owner, 2026-11-20: "in settings give option to reset home … mark it as danger zone, give option to download full data before reset". Owner only (`household/reset-policy.ts`; never another Admin, a child, voice, HomeTalk, WhatsApp or an agent), home's name typed, step-up (password, or a Google sign-in in the last ten minutes). One transaction (`public.reset_household`, service role only, re-checks the owner): every member but the owner and every household table's rows go, except plan/billing history, metering, step-up attempts and the audit trail (one `household.reset` entry); Storage after the commit, retried, leftovers audited; onboarding restarts. "Download full data": one streamed ZIP (a JSON per table by area, uploaded files, README), read as the owner (`public.household_export_rows`, security invoker) so others' private health records and HomeTalk chats stay out. Table list from the schema (`household/reset-tables.json`, held to the catalog by `scripts/test-household-reset-rls.mjs`). Migration `20261121010000_household_reset.sql` is applied by the owner. `docs/progress/2026-11-20-reset-home.md`. Follow-up (owner, 2026-11-20, "for health record ask for password and encrypt with that password"): the health tables and files the owner can see go into `health-records-protected.zip` inside the download, each entry WinZip AES-256 with a password of at least 12 characters typed at download time and never kept; `docs/progress/2026-11-20-reset-home-health-password.md`. And (owner, 2026-11-20, "everyone should have similar option to download the data"): every adult and helper gets "Download my data" in Settings → Privacy & security (never a child), the same component and route, holding exactly what that person can see (proved table by table in the DB test), 5 an hour. |
| 15 | P1 | 15-015 | Privacy wording in Settings and Help says only what is true | Done | HOME-31 (2026-12-25). Names, provider retention, AI training, saved keys and voice are described as the app works; the "provider may keep what is sent" tick box, which did nothing, is gone. `docs/progress/2026-12-25-privacy-wording.md` |
| 16 | P1 | 15-016 | Legal name and address set in Platform admin | Done | The owner, 2026-12-25 (HOME-03): "Give the option to set these values in platform admin console … For now, keep the legal name as Wonder Apps." Configuration → Legal pages; the address shows only once saved. `docs/progress/2026-12-25-legal-name-and-address.md` |
| 17 | P1 | 15-017 | WhatsApp messages and feedback are deleted, on times staff set | Done | HOME-33. The owner, 2026-12-25, to 2 months for messages and 1 year for feedback: "agreed. also make these values configurable in platform admin page". Platform admin → Configuration → Old data (`WONDERHOME_WHATSAPP_RETENTION_DAYS` 60, `WONDERHOME_FEEDBACK_RETENTION_DAYS` 365), the same for every household; what a message added stays; the Privacy Centre shows the times in force. No migration. `docs/data-retention.md` §11; `docs/progress/2026-12-25-whatsapp-and-feedback-retention.md`. |
| 18 | P1 | 15-018 | WhatsApp messages are their sender's alone, and expired copies of replies are deleted | Done | HOME-81, HOME-82. The owner, 2026-12-27, on two cards: "No, only the sender" and "Delete them, now and daily". Migration `20261227090000`: an Admin no longer reads others' messages, in the table or the full download. The nightly sweep deletes `idempotency_keys` past their 24 hours (`pruneExpiredReplies`). |

**Status flow:** `Not Started` → `In Progress` → `Blocked` → `Done`

## Module Purpose
Implement Privacy, Security & Governance as a first-class WonderHome domain. The module must expose API-backed capabilities to the web client and governed AI tools.

## Epic Map

- **Epic 15-E01 — Security Foundation & Data Protection:** stories 15-001 through 15-004.
- **Epic 15-E05 — AI Privacy, Audit, Privacy Center & Security Testing:** stories 15-005 through 15-008.

## Dependencies
- `CLAUDE.md`
- `TECH-STACK-AND-NFR.md`
- `architecture/API-ARCHITECTURE.md`
- `architecture/SECURITY-BASELINE.md`
- `database/SUPABASE-DATABASE.md`
- `tracking/PROGRESS.md`
- `tracking/IMPLEMENTATION-ORDER.md

## Stories

### Story 15-001 — Threat model
**Epic:** Security Foundation & Data Protection
**Priority:** P0
**Goal:** Model web, API, mobile, integration and AI threats.

**Acceptance criteria**
- Given the household state described by the story, model web, API, mobile, integration and AI threats .
- Contract tests validate the documented request/response behavior against the running route.
- All household data access is protected by tenant isolation plus application authorization; RLS policies are treated as defense-in-depth.
- Authentication/session, MFA and step-up controls protect privileged, financial, export and deletion actions.
- AI context is minimized and provider routing checks the configured data-use/consent policy before sensitive information is transmitted.
- Security logs and telemetry exclude secrets, raw tokens and unnecessary private household content while preserving forensic usefulness.
- P0 security tests cover horizontal privilege escalation, child/helper boundaries, injection, SSRF, session abuse and prompt-injection tool misuse.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 15-002 — Tenant isolation
**Epic:** Security Foundation & Data Protection
**Priority:** P0
**Goal:** Enforce strict household data isolation.

**Acceptance criteria**
- Given the household state described by the story, enforce strict household data isolation .
- All household data access is protected by tenant isolation plus application authorization; RLS policies are treated as defense-in-depth.
- Authentication/session, MFA and step-up controls protect privileged, financial, export and deletion actions.
- AI context is minimized and provider routing checks the configured data-use/consent policy before sensitive information is transmitted.
- Security logs and telemetry exclude secrets, raw tokens and unnecessary private household content while preserving forensic usefulness.
- P0 security tests cover horizontal privilege escalation, child/helper boundaries, injection, SSRF, session abuse and prompt-injection tool misuse.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 15-003 — RBAC/privacy scopes
**Epic:** Security Foundation & Data Protection
**Priority:** P0
**Goal:** Protect adult-private, child and helper data.

**Acceptance criteria**
- Given the household state described by the story, protect adult-private, child and helper data .
- Normal work does not create a completion notification or require app interaction from the helper.
- All household data access is protected by tenant isolation plus application authorization; RLS policies are treated as defense-in-depth.
- Authentication/session, MFA and step-up controls protect privileged, financial, export and deletion actions.
- AI context is minimized and provider routing checks the configured data-use/consent policy before sensitive information is transmitted.
- Security logs and telemetry exclude secrets, raw tokens and unnecessary private household content while preserving forensic usefulness.
- P0 security tests cover horizontal privilege escalation, child/helper boundaries, injection, SSRF, session abuse and prompt-injection tool misuse.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 15-004 — Encryption/secrets
**Epic:** Security Foundation & Data Protection
**Priority:** P0
**Goal:** Use secure transport, encryption and managed secrets.

**Acceptance criteria**
- Given the household state described by the story, use secure transport, encryption and managed secrets .
- All household data access is protected by tenant isolation plus application authorization; RLS policies are treated as defense-in-depth.
- Authentication/session, MFA and step-up controls protect privileged, financial, export and deletion actions.
- AI context is minimized and provider routing checks the configured data-use/consent policy before sensitive information is transmitted.
- Security logs and telemetry exclude secrets, raw tokens and unnecessary private household content while preserving forensic usefulness.
- P0 security tests cover horizontal privilege escalation, child/helper boundaries, injection, SSRF, session abuse and prompt-injection tool misuse.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 15-005 — AI privacy
**Epic:** AI Privacy, Audit, Privacy Center & Security Testing
**Priority:** P0
**Goal:** Minimize AI context and control provider data use.

**Acceptance criteria**
- Given the household state described by the story, minimize AI context and control provider data use .
- The composer supports retry without duplicating the underlying action.
- All household data access is protected by tenant isolation plus application authorization; RLS policies are treated as defense-in-depth.
- Authentication/session, MFA and step-up controls protect privileged, financial, export and deletion actions.
- AI context is minimized and provider routing checks the configured data-use/consent policy before sensitive information is transmitted.
- Security logs and telemetry exclude secrets, raw tokens and unnecessary private household content while preserving forensic usefulness.
- P0 security tests cover horizontal privilege escalation, child/helper boundaries, injection, SSRF, session abuse and prompt-injection tool misuse.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 15-006 — Audit
**Epic:** AI Privacy, Audit, Privacy Center & Security Testing
**Priority:** P0
**Goal:** Record sensitive actions without secrets/raw private content.

**Acceptance criteria**
- Given the household state described by the story, record sensitive actions without secrets/raw private content .
- All household data access is protected by tenant isolation plus application authorization; RLS policies are treated as defense-in-depth.
- Authentication/session, MFA and step-up controls protect privileged, financial, export and deletion actions.
- AI context is minimized and provider routing checks the configured data-use/consent policy before sensitive information is transmitted.
- Security logs and telemetry exclude secrets, raw tokens and unnecessary private household content while preserving forensic usefulness.
- P0 security tests cover horizontal privilege escalation, child/helper boundaries, injection, SSRF, session abuse and prompt-injection tool misuse.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 15-007 — Privacy Center
**Epic:** AI Privacy, Audit, Privacy Center & Security Testing
**Priority:** P0
**Goal:** Support export, deletion, consent and retention.

**Acceptance criteria**
- Given the household state described by the story, support export, deletion, consent and retention .
- All household data access is protected by tenant isolation plus application authorization; RLS policies are treated as defense-in-depth.
- Authentication/session, MFA and step-up controls protect privileged, financial, export and deletion actions.
- AI context is minimized and provider routing checks the configured data-use/consent policy before sensitive information is transmitted.
- Security logs and telemetry exclude secrets, raw tokens and unnecessary private household content while preserving forensic usefulness.
- P0 security tests cover horizontal privilege escalation, child/helper boundaries, injection, SSRF, session abuse and prompt-injection tool misuse.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 15-008 — Security testing
**Epic:** AI Privacy, Audit, Privacy Center & Security Testing
**Priority:** P0
**Goal:** Test auth, injection, SSRF, sessions, uploads and prompt
injection.

**Acceptance criteria**
- Given the household state described by the story, test auth, injection, SSRF, sessions, uploads and prompt
injection .
- The test/health result is suitable for CI or operational automation and has a deterministic pass/fail signal.
- All household data access is protected by tenant isolation plus application authorization; RLS policies are treated as defense-in-depth.
- Authentication/session, MFA and step-up controls protect privileged, financial, export and deletion actions.
- AI context is minimized and provider routing checks the configured data-use/consent policy before sensitive information is transmitted.
- Security logs and telemetry exclude secrets, raw tokens and unnecessary private household content while preserving forensic usefulness.
- P0 security tests cover horizontal privilege escalation, child/helper boundaries, injection, SSRF, session abuse and prompt-injection tool misuse.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 15-010 — Data retention: periodic cleanup framework (phase 1)
**Epic:** AI Privacy, Audit, Privacy Center & Security Testing
**Priority:** P1 — the owner, 2026-10-28
**Goal:** Clean up passed household ephemera periodically, reducing stored
personal information, under a soft-delete → grace → purge lifecycle that is
reversible before any irreversible step and never touches health, money,
safety or a child's records. Full design and the open questions for the owner
are in `docs/data-retention.md`.

**Acceptance criteria**
- An Admin sets the household's retention window (default 90 days, or off) in the Privacy Centre, stored as a versioned `policies` row; the words exist in all eight languages.
- A nightly job (on `/platform/retention`) soft-deletes passed, handled rows older than the window, bounded and idempotent, failing to the safe side (keep) when the setting cannot be read.
- Phase 1 enables `availability_exceptions` and `family_event_changes` only; health, financial and child records are exempt by omission.
- A counts-only audit row (`retention_cleanup_runs`) records each run without re-storing any removed content; it is admin-read and server-write only.
- The irreversible hard purge is gated off and does not run against live data (guardrail G7).

**Definition of Done**
- Implemented, typechecked, linted; unit tests (cleanup engine, window repository) and the new RLS test pass; build and `check:bundle` pass.
- Migration is additive and safe in either order; applied live after deploy is READY.
- Marked `Done` here and in `tracking/PROGRESS.md` only after evidence exists (`docs/progress/2026-10-28-data-retention-cleanup.md`).

### Story 15-011 — Data retention phase 2a: passed calendar events + purge dry-run
**Epic:** AI Privacy, Audit, Privacy Center & Security Testing
**Priority:** P1 — the owner, 2026-10-28 (Q1, Q4)
**Goal:** Soft-delete passed one-off `family_events` on the household window —
keeping `protected`, `birthday`, `appointment` and recurring events — with
`soft_deleted_at` reader filters across the calendar, event detail, the family
list and chat links, so a cleaned event disappears from view without
orphaning or resurrecting anything (the reminder/notice readers only look at
future/recent events, so a cleaned one is never re-derived). Enable the hard
purge in **dry-run** mode: it reports what it would delete and deletes nothing,
so the owner sees a real report before deletion is ever switched on.
**Note:** the reader filters read the new column, so the migration is applied
to live before the code merges (`docs/data-retention.md` §10).

### Story 15-013 — Data retention phase 2b: notifications + HomeSend + enable real purge
**Epic:** AI Privacy, Audit, Privacy Center & Security Testing
**Priority:** P1 — the owner, 2026-10-28 (Q5, Q4)
**Goal:** Clean terminal `notifications` on the household window (keeping the
existing 180-day platform schedule as a backstop) and handled `home_send_items`
(with their Storage objects), each with `soft_deleted_at` reader filters.
Then flip the purge from dry-run to real deletion. Built 2026-12-24 without
new columns: notifications and set-aside HomeSend items are deleted directly
rather than hidden first, so no reader changed.
**Note (2026-11-03, story 14-059):** HomeSend now archives a waiting or failed item untouched
for 30 days (`status = 'archived'`, `archived_at`, `archived_from`; restorable). Nothing is
deleted there; this story deletes archived items later, with their files.

### Story 15-014 — Reset home and Download full data
**Epic:** AI Privacy, Audit, Privacy Center & Security Testing
**Priority:** P0 — the owner, 2026-11-20
**Goal:** The household's owner can download everything the home holds and
reset the home to its just-created state from Settings → Danger zone, with
the safeguards in `docs/progress/2026-11-20-reset-home.md`.
**Open question for the owner:** whether other Admins may reset. Health in the
download (answered 2026-11-20): what the owner can see, locked with a password
they type (AES-256 ZIP).

### Story 15-015 — Privacy wording in Settings and Help says only what is true
**Epic:** AI Privacy, Audit, Privacy Center & Security Testing
**Priority:** P1 — HOME-31, 2026-12-25
**Goal:** Every line in Settings → AI Assistant and the guide about what goes to
an AI company matches the code, in all eight languages. The landing page,
sign-up line and `/legal` are not part of this; they go with HOME-03.

### Story 15-016 — Legal name and address set in Platform admin
**Epic:** AI Privacy, Audit, Privacy Center & Security Testing
**Priority:** P1 — the owner, 2026-12-25 (HOME-03)
**Goal:** The platform owner sets the legal name and postal address in Platform
admin → Configuration → Legal pages, and the public pages read them. The full
Terms and Privacy Policy are still not published.

### Story 15-012 — Data retention phase 3: school items + "recently cleaned" view
**Epic:** AI Privacy, Audit, Privacy Center & Security Testing
**Priority:** P2 — the owner, 2026-10-28 (Q3)
**Goal:** Clean handled/terminal `school_items` (`done`, `submitted`, `missed`,
`cancelled`) on the household window, child-conservative (never a pending
item), with reader filters; and give members a "recently cleaned / restore"
view over soft-deleted rows in the grace window; add per-category windows if
the household wants them.

## Module Completion Rule
Complete dependency-ready P0 stories before P1/P2, but do not block unrelated work on unavailable external providers.

### Story 15-017 — WhatsApp messages and feedback are deleted, on times staff set
**Status: Done** (2026-12-25, HOME-33). Every night `cleanPlatformRetention`
deletes WhatsApp messages 60 days after they were sent and feedback a year
after, unless staff set other times in Platform admin → Configuration → Old
data. If the saved times can't be read, nothing is deleted.
