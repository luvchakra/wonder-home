# WonderHome — Identity & Family Accounts

## Live Module Tracking

| # | Priority | Story ID | Story | Status | Notes |
|---|---|---|---|---|---|
| 1 | P0 | 01-001 | Create household and owner | Done | Tenant model + creation path; auth/onboarding UI added (spec gap). Since 2026-12-26 a failure alerts, and sign-in messages and emails are in the reader's language (HOME-78, HOME-79, `docs/progress/2026-12-26-account-emails.md`) |
| 2 | P0 | 01-002 | Invite adult members | Done | Token digests only; expiry, revocation, single use, supersession. An invitation is kept through Create account and email confirmation (HOME-29) |
| 3 | P0 | 01-003 | Roles and permissions | Done | Permission catalogue; deny by default for child and helper |
| 4 | P0 | 01-004 | Child profiles | Done | No account needed; guardianship links; age bands derived on read |
| 5 | P0 | 01-005 | Personalized views | Done | Permission-filtered on the server, not hidden in the client |
| 6 | P1 | 01-006 | Availability | Done | Pattern plus exceptions; an absence never rewrites a schedule |
| 7 | P1 | 01-007 | Preferences | Done | Already built as 04-007/04-008: `memories` (scope, source_type, confidence, status), captured via conversation, corrected via Certification |
| 8 | P2 | 01-008 | Helper/service identity | Done | Limited helper accounts already existed end-to-end (invitations, `ROLE_DEFAULTS.helper: []`, `/househelper` UI); the real gap was no RLS-level proof of the limits. New `scripts/test-helper-identity-rls.mjs` asserts a `member_type='helper'` row is refused `obligations` (finance) and another member's private conversation, cannot grant a role or create an invitation, but can read/write its own `member_availability` and read (not write) `household_roles` |
| 9 | P1 | 01-009 | Settings & Profile consolidation | Done | One editor per setting: `/settings` holds the profile and opens each setting's own page, grouped Personal / AI & privacy / Connected services / Plan & usage / Account. The AI key and data-use policy moved to `/settings/ai`, and the plan and usage to `/settings/plan` (the payment return lands there). Your own profile on Family/Househelper links to Settings; an Admin still edits other people there. The unbuilt 2FA row, the Export/Delete rows (Privacy has them) and Help (avatar menu and More) are gone from Settings |
| 10 | P0 | 01-010 | Every member signs in as themselves | Done | An Admin records a member's sign-in email in their details (`household_member_emails`, Admin write, Admin/self read). A verified sign-in with that email, by password, Google or any provider, links the account to the member with the role they already have (`wh.claim_members_by_email`, run at sign-in, in the OAuth callback and whenever a signed-in person has no household). Invite on a member without an account makes a single-use, 7-day link (child invitations allowed only for the child on record; never creates a child), passed on by Send email (the Admin's own mail app), Share (the phone's share sheet) or Copy. Since 2026-10-18 (owner's decision), when the member has a sign-in email on record and the deployment has SMTP set (`email/mailer.ts`, `WONDERHOME_SMTP_*`; production sends from the GoDaddy mailbox connect@wonderapps.biz, its password only in Vercel), the first choice is **Email the invite to {email}** (`emailMemberInviteAction`): WonderHome emails the link to the address on record, read on the server, never one the browser names; the link is made either way, a failed send says so (amber) and keeps Share/Copy and the Admin's own mail app, and a sent one drops the second Send email. Migration applied live; DB-tested (`scripts/test-member-sign-in-rls.mjs`). Browser-checked 2026-10-18 against the live project at 360px and 1280px with QA accounts (cleaned up afterwards): an Admin set a child's sign-in email in Family; that child then signed in by password and landed straight in the household on the child Home, with Bills refused and Members and Plan read-only; Invite made a link (Send email opened a filled-in mail, Copy worked; Share appears only where the browser has a share sheet); a helper opened her link signed out, signed in, accepted and became the helper already on record, with no second member |
| 11 | P0 | 01-011 | A phone number for every member, and sign-in by phone | Done | The owner, 2026-10-18: a helper may have no email and will mostly use a phone. `household_member_phones` (migration `20261018210000`, live): one E.164 number per member, unique in the household; Admins write it, Admins, adults and the member read it (a child or helper sees only their own). Set in a member's details (pencil) and when adding a helper (`member-phone.ts`: `normalPhone` takes an Indian number as written, any other with its country code). A verified phone sign-in becomes the member recorded with that number, keeping their role (`wh.claim_members_by_phone`, run after every sign-in alongside email: `claimMembers`). **Sign in by phone** (`/sign-in/phone`: number, then texted code; `sendPhoneCode`/`verifyPhoneCode`) appears only when `NEXT_PUBLIC_PHONE_AUTH_ENABLED=true`, which waits on a person connecting an SMS provider (Twilio, MessageBird, Vonage or Textlocal) in Supabase Auth; until then the live project answers `phone_provider_disabled` and the page says sign-in by phone isn't available. DB-tested (`scripts/test-member-phone-rls.mjs`); browser-checked at 360px and desktop (a helper added with a number, shown as +91 98765 43210, edited to a UK number; the phone page and its refusal) |
| 12 | P1 | 01-012 | A person's details read in order, and nothing runs off the card | Done | The owner's report, 2026-10-18 (PR #234): a long sign-in email ran off a child's details. Facts are grouped by what they are about (who they are, how to reach them, their day, family), email and phone take a whole row, and every value wraps rather than overflowing (rule 15). Checked at 360px with a 60-character email: no overflow |
| 13 | P1 | 01-013 | How the family is related | Done | The owner, 2026-10-19 (screenshot of Members & roles). Relationships on Members & roles: rows "Kunal is father of Asmi", each a person, a relation and a person, all picked (32 kinds, or the household's own words, rule 20), one row per pair. `member_relationships` (migration `20261019140000`, live, set-based RLS: members read, Admins write; a trigger keeps both people this household's active family). The other way round is said, never stored, from gender where recorded (`identity/relationships.ts` `inverseOf`); a row is refused when it relates someone to themselves, repeats a pair, or makes a parent younger than the child (`checkRelationship`, named reasons in eight languages). Suggestions from guardians and children, added with one tap, never automatically. Each person's details in Family show their line. HomeTalk answers "Who is Asmi's father?", "How is Upasana related to Manan?", "How is the family related?" by rules from the rows (`conversation/relations.ts`, goldens HT-114 to HT-116), and HomeBrain gets one fact per row. Help: Members, roles ¶6 in 8 languages |
| 14 | P1 | 01-014 | Where each member is, by consent | Done | The owner, 2026-10-20 ("show current location of each member … consent based, located in setting of that user, for child, adult controls it"). Off until turned on: an adult or helper turns their own on in Settings → Location sharing (`/settings/location`); a child's is set by their guardian or an Admin under the child in Family, and the child sees it. The device reports only while WonderHome is open (`LocationReporter`, every 5 min while visible), rounded to ~11 m, latest only; turning it off deletes it (trigger). Adults read positions, children and helpers only their own; never given to a model. Family shows At Home / At school / Out · how long ago with Open in Maps (`location/sharing.ts`: `placeAt` within 150 m of home, schools, offices, the place book). RLS test 4/4, unit 5. Waits on migration `20261020233000_member_locations.sql` reaching the live project. Live 2026-10-21: migration on the live project; checked end to end there (an adult and a guardian turned sharing on, both phones reported, Family read Out · this minute, the child had no Stop, Stop deleted the position). That run found the Permissions-Policy header denying geolocation; it is now `geolocation=(self)`. |
| 15 | P1 | 01-015 | A member's contact email and phone | In Progress | The owner, 2026-11-20: "add email, phone as attributes in profile". `household_member_contacts` (migration `20261121003000`): an optional contact email and phone (E.164, with what was typed kept beside it), how the family reaches a person — never the sign-in identity (`household_member_emails`/`household_member_phones` stay the only sign-in records), never a WhatsApp link or sender trust, never given to a model (knowledge registry: excluded). Edited in the details sheet after the name fields, saved by "Save details" (`member-contact.ts`, Zod at the boundary); the member and Admins write; Admins and the member read, adults read adults' and helpers', a child's are read by guardians and Admins. Shown on the Family card and Profile with tap-to-call/mail. The Admin's sign-in fields are now labelled "Sign-in email" / "Sign-in phone". Unit-tested (`member-contact.test.ts`) and DB-tested (`scripts/test-member-contacts-rls.mjs`). Until the migration runs the two fields are hidden and nothing breaks. **Done once the migration is applied to the live project** (SQL given to the owner) |

**Status flow:** `Not Started` → `In Progress` → `Blocked` → `Done`

## Module Purpose
Implement Identity & Family Accounts as a first-class WonderHome domain. The module must expose API-backed capabilities to the web client and governed AI tools.

## Epic Map

- **Epic 01-E01 — Family Identity & Membership:** stories 01-001 through 01-004.
- **Epic 01-E05 — Personalization, Availability & Delegated Access:** stories 01-005 through 01-009.

## Dependencies
- `CLAUDE.md`
- `TECH-STACK-AND-NFR.md`
- `architecture/API-ARCHITECTURE.md`
- `architecture/SECURITY-BASELINE.md`
- `database/SUPABASE-DATABASE.md`
- `tracking/PROGRESS.md`
- `tracking/IMPLEMENTATION-ORDER.md

## Stories

### Story 01-001 — Create household and owner
**Epic:** Family Identity & Membership
**Priority:** P0
**Goal:** Create tenant and authenticated Head of Family.

**Acceptance criteria**
- Given the household state described by the story, create tenant and authenticated Head of Family .
- Creating a household establishes the authenticated creator as Head of Family and returns the new household context.
- A second ownership record cannot be created for the same household.
- Household ownership is unique: exactly one Head of Family is authoritative for a household, and ownership changes are audited.
- Every member record is linked to exactly one household and, when applicable, one authenticated profile; cross-household references are rejected.
- Role changes take effect server-side immediately and are covered by positive and negative authorization tests.
- Child and helper identities cannot inherit adult financial, private-conversation or privileged administration access by default.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 01-002 — Invite adult members
**Epic:** Family Identity & Membership
**Priority:** P0
**Goal:** Invite adults through expiring links.

**Acceptance criteria**
- Given the household state described by the story, invite adults through expiring links .
- Invitations expire and can be revoked; accepting an expired/revoked invitation does not create membership.
- Re-sending an invitation invalidates the previous acceptance token.
- Household ownership is unique: exactly one Head of Family is authoritative for a household, and ownership changes are audited.
- Every member record is linked to exactly one household and, when applicable, one authenticated profile; cross-household references are rejected.
- Role changes take effect server-side immediately and are covered by positive and negative authorization tests.
- Child and helper identities cannot inherit adult financial, private-conversation or privileged administration access by default.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 01-003 — Roles and permissions
**Epic:** Family Identity & Membership
**Priority:** P0
**Goal:** Implement Head, Administrator, Adult and Child roles.

**Acceptance criteria**
- Given the household state described by the story, implement Head, Administrator, Adult and Child roles .
- Household ownership is unique: exactly one Head of Family is authoritative for a household, and ownership changes are audited.
- Every member record is linked to exactly one household and, when applicable, one authenticated profile; cross-household references are rejected.
- Role changes take effect server-side immediately and are covered by positive and negative authorization tests.
- Child and helper identities cannot inherit adult financial, private-conversation or privileged administration access by default.
- Invitation, membership and permission changes create safe audit events and never expose invitation secrets in logs.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 01-004 — Child profiles
**Epic:** Family Identity & Membership
**Priority:** P0
**Goal:** Create guardian-controlled child profiles.

**Acceptance criteria**
- Given the household state described by the story, create guardian-controlled child profiles .
- A child can be linked to authorized guardians without requiring the child to become an adult account holder.
- Age changes trigger re-evaluation of age-based permissions.
- Household ownership is unique: exactly one Head of Family is authoritative for a household, and ownership changes are audited.
- Every member record is linked to exactly one household and, when applicable, one authenticated profile; cross-household references are rejected.
- Role changes take effect server-side immediately and are covered by positive and negative authorization tests.
- Child and helper identities cannot inherit adult financial, private-conversation or privileged administration access by default.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 01-005 — Personalized views
**Epic:** Personalization, Availability & Delegated Access
**Priority:** P0
**Goal:** Show each member only relevant authorized information/actions.

**Acceptance criteria**
- Given the household state described by the story, show each member only relevant authorized information/actions .
- The same household record set produces different views according to member role, responsibility and privacy scope.
- Household ownership is unique: exactly one Head of Family is authoritative for a household, and ownership changes are audited.
- Every member record is linked to exactly one household and, when applicable, one authenticated profile; cross-household references are rejected.
- Role changes take effect server-side immediately and are covered by positive and negative authorization tests.
- Child and helper identities cannot inherit adult financial, private-conversation or privileged administration access by default.
- Invitation, membership and permission changes create safe audit events and never expose invitation secrets in logs.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 01-006 — Availability
**Epic:** Personalization, Availability & Delegated Access
**Priority:** P1
**Goal:** Capture work, school, home and exception availability.

**Acceptance criteria**
- Given the household state described by the story, capture work, school, home and exception availability .
- Availability supports recurring windows plus date-specific exceptions and is queryable by the planner.
- Household ownership is unique: exactly one Head of Family is authoritative for a household, and ownership changes are audited.
- Every member record is linked to exactly one household and, when applicable, one authenticated profile; cross-household references are rejected.
- Role changes take effect server-side immediately and are covered by positive and negative authorization tests.
- Child and helper identities cannot inherit adult financial, private-conversation or privileged administration access by default.
- Invitation, membership and permission changes create safe audit events and never expose invitation secrets in logs.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 01-007 — Preferences
**Epic:** Personalization, Availability & Delegated Access
**Priority:** P1
**Goal:** Capture member and household preferences.

**Where this actually lives.** Module 04 built the mechanism this story asks
for, under its own story numbers: `memories` (`packages/core/src/conversation/memory.ts`,
`conversation/repository.ts`) holds every preference with a `scope`
(`household` | `member`), a `source_type` (`setup` | `conversation` |
`integration` | `observed`) and a `status` that keeps an inference from
overwriting something a person confirmed — exactly the "source and scope"
distinction below. A member states a preference to the assistant (the
product's one conversation engine, not a form); Certification (module 05)
is where the household reads and corrects what was captured. Tested at both
the pure-function level (`memory.test.ts`, 14 cases covering scope and
reconciliation) and against real Postgres (`scripts/test-conversation-rls.mjs`).
This row was closed to reflect that, not to duplicate it.

**Acceptance criteria**
- Given the household state described by the story, capture member and household preferences .
- Preferences retain source and scope so household preferences are not confused with an individual member preference.
- Household ownership is unique: exactly one Head of Family is authoritative for a household, and ownership changes are audited.
- Every member record is linked to exactly one household and, when applicable, one authenticated profile; cross-household references are rejected.
- Role changes take effect server-side immediately and are covered by positive and negative authorization tests.
- Child and helper identities cannot inherit adult financial, private-conversation or privileged administration access by default.
- Invitation, membership and permission changes create safe audit events and never expose invitation secrets in logs.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 01-008 — Helper/service identity
**Epic:** Personalization, Availability & Delegated Access
**Priority:** P2
**Goal:** Support limited helper accounts.

**Acceptance criteria**
- Given the household state described by the story, support limited helper accounts .
- Normal work does not create a completion notification or require app interaction from the helper.
- Household ownership is unique: exactly one Head of Family is authoritative for a household, and ownership changes are audited.
- Every member record is linked to exactly one household and, when applicable, one authenticated profile; cross-household references are rejected.
- Role changes take effect server-side immediately and are covered by positive and negative authorization tests.
- Child and helper identities cannot inherit adult financial, private-conversation or privileged administration access by default.
- Invitation, membership and permission changes create safe audit events and never expose invitation secrets in logs.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 01-009 — Settings & Profile consolidation
**Epic:** 01-E05
**Priority:** P1
**Goal:** Every setting has exactly one canonical editor and one source of truth, reached from one Settings & Profile page.

**Acceptance criteria**
- `/settings` shows the profile (editable, with the photo) and groups every other setting into Personal, AI & privacy, Connected services, Plan & usage and Account, each row a chevron that opens the setting's own page, direction-aware for right-to-left.
- Only rows this person can use appear; nothing unbuilt is presented as available.
- The household AI key and the AI data-use policy are edited only on `/settings/ai`; the plan only on `/settings/plan`. Privacy links to the AI page rather than keeping a second editor.
- A person's own profile is edited only in Settings; other screens show it and link there. An Admin editing someone else stays in Family/Househelper.
- Existing server-side authorization is unchanged.

### Story 01-010 — Every member signs in as themselves
**Epic:** 01-E05
**Priority:** P0
**Goal:** Each family member — adult, child or househelper — signs in with their own account and lands in the household with the role the family gave them.

**Acceptance criteria**
- An Admin records a member's sign-in email in their details; only Admins and that member can read it.
- A sign-in whose verified email matches — password, Google or any provider — links the account to that member, keeping their role; an unverified email links nothing, a removed member is not brought back.
- An Admin can Invite a member without an account: a single-use link that expires, shared by email, the share sheet or a copy. It links to that member with their own role and never creates a child.
- What a member sees and may do is decided by their role, as for every other member.

## Module Completion Rule
Complete dependency-ready P0 stories before P1/P2, but do not block unrelated work on unavailable external providers.

### Story 01-011 — A phone number for every member, and sign-in by phone
**Epic:** Identity
**Priority:** P0
**Goal:** Any member, a helper with no email included, has a phone number on record and can sign in with it, landing as the member they already are.

### Story 01-013 — How the family is related
**Epic:** Identity and Family Accounts
**Priority:** P1
**Goal:** An Admin defines how the family is related in simple, picked lines ("Kunal is father of Asmi", "Upasana is wife of Kunal"), and every part of WonderHome knows it.

**Acceptance criteria**
- Members & roles has a Relationships section: each line is a person, a relation and a person, all from dropdowns, with "is" and "of" fixed between them; a relation not listed can be typed.
- Lines can be added, changed and removed by an Admin; every member reads them; a househelper or someone from another household can never be in one.
- A pair is related once; the other way round is shown for it, worded from gender where recorded; impossible lines (the same person twice, a parent younger than the child) are refused with the reason.
- Lines suggested from guardians and children are offered for one-tap adding, never added on their own.
- A person's details in Family show what they are to the others, and HomeTalk answers who is whose relation from the lines, saying so when one is missing.

### Story 01-015 — A member's contact email and phone
**Epic:** Identity and Family Accounts
**Priority:** P1
**Goal:** Each person's details can hold an email and a phone the family reaches them on, edited in the same sheet as the rest, without ever touching how anyone signs in.

**Acceptance criteria**
- The details sheet has optional Email and Phone fields after the name fields, saved by "Save details"; blank stays blank; a sign-in email is offered as a one-tap fill, never filled in on its own.
- An email must look like one; a phone is taken in common forms and stored as E.164 (an Indian number without its code is +91), with what was typed kept.
- The member and Admins edit them; Admins and the member see them, adults see adults' and helpers', a child's are seen by guardians and Admins.
- They never change sign-in, link a WhatsApp number, make a sender trusted or reach a model.
- The person's card shows them with tap-to-call and tap-to-mail.

**Definition of Done**
- Migration applied to the live project and confirmed by `npm run verify:live`; RLS covered by a database test.
- Tests, typecheck, lint, eval and build pass; help updated in all eight languages.

