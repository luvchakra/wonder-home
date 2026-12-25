# WonderHome — AI Orchestration & Learning

## Live Module Tracking

| # | Priority | Story ID | Story | Status | Notes |
|---|---|---|---|---|---|
| 1 | P0 | 14-001 | Household orchestrator | Done | Authorization outside the model; approval binds to the exact action. 2026-09-20: the Household Brain (`conversation/brain.ts`, v4 §5) gathers every domain into one consented context, and a question is answered from all of it |
| 2 | P0 | 14-002 | Governed tools | Done | Authorization outside the model; approval binds to the exact action |
| 3 | P0 | 14-003 | Plan/execute/monitor loop | Done | Authorization outside the model; approval binds to the exact action. 2026-09-20: "understand" now reads the whole home (v4 §6 context assembly, cross-domain reasoning, result interpretation), not one domain's summary |
| 4 | P0 | 14-004 | Agent runs | Done | Authorization outside the model; approval binds to the exact action |
| 5 | P0 | 14-005 | Approval integration | Done | Authorization outside the model; approval binds to the exact action |
| 6 | P0 | 14-006 | Learning boundaries | Done | Authorization outside the model; approval binds to the exact action |
| 7 | P1 | 14-007 | Multi-agent coordination | Done | `specialists.ts`: named specialists (meals, pets, home, bills, groceries) each propose `PlannedStep`s from `HomeAssessment`s for the existing governed tool registry; a contract (`grocery_list`) is how a meal or pet need it cannot itself fulfil is handed to groceries, which consolidates every producer's list into one deduplicated set of steps. `coordinate()` runs them in order and returns one plan; `AgentRun` gained a `contracts` field and `agent_runs.contracts` column to record what was handed off, alongside the plan `authorizeToolCall` still gates step by step |
| 8 | P2 | 14-008 | Predictive intelligence | Done | `ai/predictions.ts`: the next 14 days read from real rows only, never a model and never written — three or more things likely to run out within a week of each other (one shop, an opportunity; from the buying pattern or what the household stated), two or more unpaid bills due within 5 days (a risk; amounts summed only when known and in one currency), a child's exam in a week with 3+ other things due (a risk). Thresholds deliberately high so an ordinary week says nothing. Today's Household view shows "Looking ahead" from exactly what the viewer may already read (never a child's view); `GET /households/{id}/predictions`. Money now shows two decimals whenever it has any (₹3,449.50) |
| 9 | P0 | 14-009 | Household context & grounding engine (Wave 1) | Done | `packages/core/src/context/`: a derived, rebuildable layer over the domain repositories, read only through the member's own RLS client (never the service role, never `.rpc`). One canonical `HouseholdContextItem` per fact with provenance, freshness (current/stale/historical/superseded/unknown), tier 1–4 and privacy class; health's private/selected_family/household_operational scopes preserved with no admin shortcut. Retrieval API (`resolvePerson`, `resolveEntity`, `resolveReference`, `findRelevantFacts`, `findPotentialMatches`, `findPotentialConflicts`, `getCurrentState`, `getRecentChanges`, `getSupportingEvidence`); resolution never silently picks a low-confidence consequential target — it resolves, clarifies or asks. HomeBrain's context and question relevance, HomeTalk's person/grocery/health-issue resolution and HomeSend's duplicate reconciliation all go through it; every successful write invalidates it. 14 golden scenarios + 18 engine tests; live count-only check: an impersonated member sees 0 rows from 12 other households across all 29 tables the engine reads |
| 10 | P0 | 14-010 | HomeBrain 2.0 — grounded household reasoning (Wave 2) | Done | Spec: `design/HOMEBRAIN-2.0-WAVE-2.md`. Part 1 (grounded reasoning core): `packages/core/src/homebrain/` — question reading (intent/entity/time/domain hints, cross-domain connection, follow-ups, ambiguity → one focused question), the `GroundedFact` contract (opaque `F`-ids, sources, confidence, privacy class), the §14 prompt contract with cited `usedFacts`, post-generation validation (unsupported names/dates/amounts/events/health/integration/"done" claims) with one tighter regeneration then a deterministic answer then an honest "not on record", deterministic "why?" answers from recorded evidence, and the five modes (done only after an executor confirms). Part 2 (current truth): preferences keyed by subject and object (`parsePreference`), so "Actually Asmi is okay with mushrooms now" supersedes "Asmi doesn't like mushrooms" with history kept; every learned preference is written to HomeBrain Review (`certification_items.memory_id`, backfilled live by `20260923120000_homebrain_review_links_memories.sql`) with its correction recorded; Review decisions (confirm, correct, remove) update what HomeBrain reads; beliefs added in Review are read by HomeBrain with their provenance; the screen is renamed HomeBrain Review and shows source, when learned, confidence and confirmation. Fixed: adding a belief in Review was always refused by RLS |
| 11 | P0 | 14-011 | HomeSend 2.0 — multimodal intake & reconciliation (Wave 3) | Done | Spec: `design/HOMESEND-2.0-WAVE-3.md`. Part 1 (one pipeline, every input): `packages/core/src/homesend/ingest.ts` — every entry point (upload, paste, composer paperclip, share target, share handoff, email webhook) goes secure intake → normalize → understand → the canonical `IntakeUnderstanding` (`understanding.ts`: summary, entities, facts, candidate actions from a fixed list, references, change signal, safety, provenance). New inputs: PDF (read by the model as a document, so scanned PDFs too), TXT/CSV, links (`link-fetch.ts`: SSRF-safe — public addresses only, DNS checked and pinned, redirects re-checked, size/time limits, no cookies), voice notes (`audio.ts`: transcript confidence gate, uncertain or consequential transcripts shown and confirmed, never acted on). Types decided from bytes (`normalize.ts`), prompt-injection defense (`injection.ts`: fenced untrusted content, flagged instructions ignored and said so), content-hash idempotency, "Failed safely" inbox state with reasons, HTML-only emails read instead of dropped. Migration `20260924090000_homesend_multimodal_intake.sql` (applied live). Part 2: entity resolution through the Wave 1 resolver (`resolve.ts`, one question when ambiguous — "Who is this for — Asmi or Manan?"), reconciliation (`reconcile.ts`: duplicate / update / cancellation / conflict against the record on file, the spec's own "Update the existing event?"), updates and cancellations through the domain services with exact undo (`homesend_changes.change_type` + `previous`, migration `20260924100000_homesend_reconciliation_changes.sql`, applied live), several needs per notice each separately confirmed and undone, review UI (What I found / Update existing / Keep existing / Add as new), email 2.0 (every recipient, HTML bodies, attachments as their own items via Resend's attachment API, idempotent retries). Part 3: confirmation strategy (`confirmation.ts`, §12 — a new grocery or school item applies on its own only when read clearly, sent in by a member, matching nothing on record, with no question open, and only where the household set that outcome to "execute"; bills and health documents always wait for a person; medium confidence prepares, low confidence asks one question), review outcomes kept on each item in closed words (migration `20260924110000_homesend_review_outcomes.sql`, applied live), HomeSend metrics (`metrics.ts`, §19, each a count out of a count, `GET /api/v1/platform-admin/homesend-metrics`), and the §20 acceptance matrix, one test per row (`acceptance-matrix.test.ts`). Live email still waits on a Resend account and receiving domain (§18) and is not labelled connected |
| 12 | P0 | 14-012 | HomeTalk 2.0 — contextual conversational operations (Wave 4) | Done | Spec: `design/HOMETALK-2.0-WAVE-4.md`. Part 1 (grounding): `conversation/temporal.ts` — one deterministic resolver for today/tomorrow/tonight/this and next Friday/this weekend/next week/after school/before dinner/explicit dates, in the household's timezone (the model names the phrase, code decides the day); `conversation/grounding.ts` — every action intent is grounded before a proposal exists: person mentions through the Wave 1 resolver (one focused question when two fit, "I do not know anyone called…" when none do), dates to local days, "that/it/them/him/the other one" through `conversation/references.ts` in the spec's priority order (pending question → pending proposal → recent conversation and recent HomeSend by recency → context), with "Do you mean the white T-shirt from the school notice or the printer paper?" when two things are in play; each turn persists its focus (what it acted on, proposed or mentioned) on its reply for the next turn's "that". Part 2 (operations): corrections (`conversation/corrections.ts`) amend a waiting proposal or undo-then-redo an executed write through its own domain service; multi-part sentences split (`conversation/decompose.ts`) into independently gated parts with the premise rule; several items per add; real reminders (`set_reminder`, a notification held until due); meals (`plan_meal` via `createMeal`/`attachIngredients`) and "make sure we have everything" from the recipe's ingredients; "Nothing to change" instead of "Done" when nothing was written Part 3 (contract): the model sees a runtime context (role, local date/time, what is waiting, what the conversation is about — minimised like the utterance) and returns named, nullable parameters with no id field, and anything server-only is stripped from its output; "I think you mean …" at medium confidence and "I found two possibilities …" at low; every §21 example handled through its own domain service (school done/move, remove from list, service request, protected family time); §22 matrix in `conversation/evaluation.test.ts` |
| 13 | P0 | 14-013 | Unified AI evaluation, reliability & production hardening (Wave 5) | Done | Spec: `design/AI-EVALUATION-WAVE-5.md`. One evaluation framework for HomeTalk, HomeSend and HomeBrain; synthetic golden households; §8 metrics and the §10 error taxonomy; corrections as structured evaluation evidence; provider/model/prompt/context versions recorded per run; release artifact and gates; rate and payload limits; failure semantics; idempotency; email-forwarding monitoring |
| 14 | P1 | 14-014 | HomeSend reads the time of day | Done | Local start and end read deterministically from the notice's own date words (`timeFromDateText`); `school_items.due_time_known` + `ends_at` (migration `20260927090000`, applied live); all-day items never show a time |
| 15 | P0 | 14-015 | WhatsApp into HomeSend — linking and intake | Done | Spec: the WhatsApp HomeSend integration brief. WhatsApp becomes an input channel, never an authorization channel (`packages/core/src/whatsapp/`, migration `20261002090000_whatsapp_intake.sql`, applied live). A number is linked to one adult member only through a single-use code: fifteen minutes, SHA-256 hash only, completed atomically by the service-role-only `public.complete_whatsapp_link` from a signature-verified "CONNECT <code>". One number, one member, anywhere. `public.disconnect_whatsapp` keeps history. A linked number's messages are recorded once by WhatsApp's message id and queued (`whatsapp.process` on the job queue, run after the response with `after()`, retried with backoff and dead after five tries). They become `whatsapp` / `whatsapp_media` HomeSend items from that member (`ingestWhatsAppText` / `ingestWhatsAppMedia`: media fetched from Meta's CDN only, type from bytes, private bucket), and a short acknowledgement never echoes an amount, a health detail or a number. An unlinked number is told how to connect, and nothing it sent is kept. Closed-word telemetry lives in `whatsapp_events`. Inert until a deployment sets the WhatsApp credentials |
| 16 | P0 | 14-016 | WhatsApp into HomeSend — in the app | Done | The mockup flow: connect WhatsApp (intro, save the number and send CONNECT, confirmation), another adult connecting, WhatsApp status beside members in Manage Household, WhatsApp as a HomeSend channel with an All / WhatsApp / Email / Uploads filter and provenance on each item, and connection management in Settings |
| 17 | P0 | 14-017 | Deep document understanding — whole-document reader & change plan | Done | Spec: `design/HOMESEND-DEEP-DOCUMENT-UNDERSTANDING-2.0.md` (mockup `design/HomeSend-Deep-Document-Understanding-Mockup.png`), phases A–C. The classifier reads the whole document into every household-relevant record across its pages (`records[]`: each event, each date of a series, each fee, each thing to buy), each with page, section and quote as evidence, plus pages read/unreadable and the day the document is dated (`issuedOn`). Deterministic backstop per record (no ids, no field a domain does not own); each record's day and time grounded by WonderHome, never the model. `homesend/document.ts` keeps the reading on the understanding (older readings derive records from the headline and needs); `homesend/plan.ts` reconciles every record on its own — create / update (field by field, before → after) / cancel / no change / conflict (a newer record wins, §28) / needs your answer (one question, §29) — with a series of dates read as occurrences, one record on file answering for one thing, a same-amount-same-day bill recognised, and school/class enrichment from the household's records marked as such (§30). Matcher fixes: a part of an occasion (rehearsal, fee, registration) is never the occasion; equal matches ordered by name. Golden scenarios 1–3 (§46–48) are permanent tests |
| 18 | P0 | 14-018 | Deep document understanding — review, apply and receipt | Done | Phases D–E. A document with two or more records is reviewed as its plan in HomeSend and in the HomeTalk paperclip sheet (`_components/home-send-plan.tsx`): Found N items, grouped Updates / New / Already on record / Conflicts / Needs your answer, each row opening to its fields, before → after, household-record enrichment and source page, with per-record include, edit and "who is it for"; "Review and apply (N)". `applyDocumentPlanAction` rebuilds the plan on the server from the stored reading (the browser sends only choices), writes each included record through its domain service (writes moved to the server-only `home-send-writes.ts`), verifies updates by reading them back, records each change with its plan key, field-level before/after and evidence (migration `20261005090000_homesend_document_plan_receipt.sql`, applied live), and keeps the exact plan and receipt on the item. `homesend/apply.ts` makes the receipt: created / updated / cancelled / unchanged / skipped / needs_clarification / failed, partial never reported as done, "Nothing new found. No records changed." as a success; a second apply returns the stored receipt. "Undo all" reverses every change of a document; history names each change. A document with a plan never applies on its own |
| 19 | P0 | 14-019 | Deep document understanding — HomeTalk attachments & certification | Done | Phases F–G. The paperclip in HomeTalk opens the same HomeSend sheet, pipeline, plan and apply — no second parser — and once a plan is applied HomeTalk posts what it did into the conversation from the stored receipt (`documentReceipt` turn, `homesend/talk.ts` `documentReplyText`: "I read the 2-page school notice and found 7 things… Done. Updated: • Annual Day — 12 Oct → 15 Oct …"). "What did the school notice change?" is answered by rules from the receipt and the change rows (`readDocumentChangeQuestion` / `answerDocumentChanges`), never from the model's reading: undone changes are said to be undone, and a question no applied document fits goes on to HomeBrain; not over a voice link, whose content limits the HomeBrain path applies. Golden scenario 4 (same reading → same plan whichever door) in `talk.test.ts`; eval HS-16 (a part of an occasion is not the occasion, 50/50); §50 counts in HomeSend metrics (`documents`: applied, outcomes, changes standing, correct household changes per document). A receipt with a question still open says so ("1 change applied, 1 waiting on your answer") |
| 20 | P0 | 14-020 | HomeBrain 3.0 phase A — the Household Context Store | Done | Live on 2026-10-18 after the owner ran `20261018250000`: `verify:live` 280/280; on the live project HomeTalk answered "Who is coming to the QA birthday party?" (9 December, two months out) with "Riya Shah (3 people) said yes; Dev Kapoor said maybe — 3 coming so far", where the live path had said "nothing on the calendar for the next 7 days"; the row was built on the first turn (10.8 KB), and a HomeTalk write ("add bananas") marked it behind and rebuilt it after the response (version 1 → 3, built after the write). Two fixes found live: the store's reader and write listener are kept on `globalThis` (instrumentation and the routes are separate bundles, so a module variable set at startup was never seen by a turn), and an invite-link reply, written without a member's session, now marks its household changed. Spec `design/HOMEBRAIN-3.0-HOUSEHOLD-CONTEXT.md` §3.1–§3.2; the owner's reports of 2026-10-18 (Asmi's party with guests "not known", a preference remembered then forgotten, slow replies). PR #230: `household_context` (one row per household, deny-all RLS, migration `20261018250000`, waiting on the owner's SQL run); `homebrain/context-store.ts` builds every record whole (no seven-day horizon, no twelve-to-a-list cap, `limitLists: false`), a month back and 400 days ahead, with event guests and their replies, every memory, the Meals screen's food preferences, the place book and the home address; a domain write sets `stale_since` and rebuilds after that response (`after()`), a turn that finds it behind rebuilds once; a turn reads one row plus the viewer's own live reads (people, notifications, proposals, health, agenda), held to the same domain gates and `filterForViewer`. Falls back to live reads without the table. Live reads now carry guests, food preferences and places too (new `places` domain). A calendar look-ahead no longer answers "who is coming" with the family's birthdays (`calendar/answer.ts`). Golden HT-89, HT-90; eval 120/120 |
| 21 | P0 | 14-021 | HomeBrain 3.0 phase B — retrieval and one pass | Deferred | Folded into HomeBrain 4.0 (`design/HOMEBRAIN-4.0-DEEP-HOUSEHOLD-INTELLIGENCE.md`), built as 14-027. Spec §3.3–§3.5: question-sized retrieval (`homebrain/retrieve.ts`: lexical index, connected records, a token budget), one structured model call with a cached household prefix, streaming, timings `store`/`retrieve`/`firstToken`; typed p95 to first token 2.5 s |
| 22 | P0 | 14-022 | HomeBrain 3.0 phase C — one answer source | Deferred | Folded into HomeBrain 4.0 (`design/HOMEBRAIN-4.0-DEEP-HOUSEHOLD-INTELLIGENCE.md`), built as 14-031. Spec §3.6: deterministic answers read the store; the agenda summary only for broad questions; the "said not on record while on record" gate and count |
| 23 | P1 | 14-023 | HomeBrain 3.0 phase D — keep-warm hardening | Deferred | Folded into HomeBrain 4.0 (`design/HOMEBRAIN-4.0-DEEP-HOUSEHOLD-INTELLIGENCE.md`), built as 14-031. Spec §3.2/§3.1: DB-trigger safety net for writes that bypass a service, an hourly rebuild of dated sections (until then a store older than an hour rebuilds on the next turn), the store's lag on the AI quality page |
| 24 | P0 | 14-024 | HomeBrain 4.0 phase 0 — hearing it right | Done | PR #240. Built: `conversation/normalise.ts` runs first in `converse` and in the HomeTalk turn (the stored message keeps the person's words); \"I am planning X\" reads as \"plan X\"; `ROSTER_QUESTION` plus `ROSTER_ALSO` and a trailing \"in this household\"; `people` words put people in focus, and `relevantAnswers` lets people and pets answer when they are the focus. Browser-checked on the live project: Gemini's exact sentence gets the roster. Spec §3.1–§3.2. `conversation/normalise.ts` (lead-ins, wrappers, repeats; a "check the database" marker); every rule and the roster read the canonical sentence; `ROSTER_QUESTION` widened ("in this household", "who all", "who lives in this house"); people and pets answer questions about them (out of `BACKGROUND` when asked). The owner's report 2026-10-18: Gemini's "Okay, so. Okay, who are the family members in this household?" got "couldn't find the list". Golden HT-100, HT-101 |
| 25 | P0 | 14-025 | HomeBrain 4.0 phase 1 — do what was asked | Done | PR #240. Built: `conversation/consent.ts` (act / confirm / step_up; children and helpers keep autonomy) through `proposeFromIntent`'s `requestedBy: \"person\"`; `readPlan` (the day out of the name, the time of day from the name, guests); a gathering stays an event, not a meal; \"undo\" (`isUndo`, `undoExecuted` now also cancels an event and removes a meal); \"Say undo to take it back\" on undoable replies; Gemini in the app gets `in_app` for plans, what is at home and who does what (Alexa unchanged); the `ask_household` tool and Gemini's instructions pass requests through; the Settings → AI Assistant switch is a `policies` row (`ai_autonomy`), no migration. As built differently from the spec: no `do_household_change` tool (ask_household already reaches the engine) and no Undo chip yet (voice and typed \"undo\" work). Voice settings page reworked too (the owner's ask): what is really speaking, Gemini Live first, tips, Alexa link, Google-only controls hidden when unused. Browser-checked: movie night executed on Friday 6–11 pm, undo cancelled it, the switch made the next plan a question. Spec §3.9. The owner, 2026-10-18: "it should just understand user intent and do what is asked during conversation, no separate okay required". `conversation/consent.ts`: Act (everyday reversible changes the person asked for run at once, with undo by voice or chip), Confirm in the conversation (others' duties, guests, medium-confidence grounding), App with step-up (payments, orders, access, deleting). `decideAutonomy` gains `requestedBy`. Gemini in the app gets the app's policy and a `do_household_change` tool; Alexa unchanged. Settings → AI Assistant switch "Ask before acting on what I say" (default off, a `policies` row). Footer, CLAUDE.md and help in 8 languages. Golden HT-103 to HT-107, HT-110 |
| 26 | P0 | 14-026 | HomeBrain 4.0 phase 2 — look deeper | Done | PR #241. Built: `homebrain/deep-read.ts` — before "not on record" (or "unknown", or when the person says "look again"/"check the database"), `answerWithHomeBrain` reads up to 3 of the question's domains live through the viewer's own session (`gatherHouseholdContext`, RLS decides), within 1.5 s, merges live over stored and answers again; with nothing either, "I looked through everything WonderHome has". A find marks the store stale (`invalidateHouseholdContext`) and every look leaves one content-free `homebrain_misses` row (migrations `20261018290000` and `20261018291000`, live, a deny-all policy; `verify:live` checks it). As built: the golden case is unit-level (`homebrain/evaluations.test.ts` "Looking deeper"), since the eval runner has no live read; HT-102 not added. Spec §3.7–§3.8 |
| 27 | P0 | 14-027 | HomeBrain 4.0 phase 3a — one pass over the store: cached prompts, the answer call streamed, timings | Done | PR #241 built the token budget (`FACT_TOKEN_BUDGET`). This PR (2026-10-27): the understanding prompt (about 4k tokens) and the answer prompt are cached prefixes, the facts block comes before what changes each turn so a regeneration reuses it, the Anthropic answer call is streamed so the turn records when its first token came, and each turn records `store`, `retrieve`, `firstToken` and the answer's tokens (cached and not). Measured: retrieval is 12 ms warm for 2,000 facts, inside §3.4's 20 ms, so no separate lexical index was built (`groundFacts` is the retrieval). Split out: 14-056 (one structured answer-or-intent call, understand dropped for questions) and 14-057 (the reply streamed to the person, validated sentence by sentence; typed p95 2.5 s to the first token). Spec §3.4, §3.6 (was 14-021). Note `docs/progress/2026-10-27-homebrain-one-pass-phase-3a.md` |
| 28 | P1 | 14-028 | HomeBrain 4.0 phase 4 — the household graph | Done | PR #241. Built: `homebrain/graph.ts` — typed edges (about_person, same_day, needs, responsible_for, routed_from) over the viewer's own items, so no edge reaches what they may not see; `groundFacts` follows one link from every fact it is sure of (two for a plan or a decision, only same_day and needs) and offers what it reaches at 0.45, below the 0.5 a rules answer is made of, never overruling the person or the part of the home a reading set. As built differently from the spec: the graph is derived on the turn, not stored (no `graph` column), and guests, recipes, places and pets' carers are not edges yet (guests ride on the event item). Golden HT-111 (with 14-029). Spec §3.3–§3.4 |
| 29 | P1 | 14-029 | HomeBrain 4.0 phase 5 — inferences with evidence | Done | PR #241. Built: `homebrain/insights.ts` — night_before (an evening plan before a child's exam), meal_short, away_but_assigned (the cook away), bill_before_trip, routine_gap (one owner away, no backup) and count (guests coming, the yeses added up); each is a `domain: "insight"` fact sent with its evidence, leading a decision and following the fact for a plain question. `validate.ts` gains `unsupported_inference`: a model's own "because / which means / so you'll" is refused unless it cites an inference fact; the answer prompt says so. As built: guest_food and school_kit wait on records WonderHome does not keep (a guest's food preference; what a school item needs bought), and clashes stay in `context/conflicts.ts`. Golden HT-111 in `npm run eval`; HT-108/HT-109 as unit cases. Spec §3.5 |
| 30 | P1 | 14-030 | HomeBrain 4.0 phase 6 — answers shaped by the goal | Done | PR #241. Built: `homebrain/goal.ts` (`readGoal`: find_out, plan, decide, check, remember, do, by rules on the question's own words) on every reading; a plan or a decision follows two links; the rules answer is shaped by it (to decide: what the rules noticed leads; to check whether anything is there: "Yes." first; never a yes the record does not say), and the model is told the goal (`AnswerInput.goal`). Spec §3.10 |
| 31 | P1 | 14-031 | HomeBrain 4.0 phase 7 — keep it whole | In Progress | PR #241 built: the database trigger safety net (`wh.mark_context_stale` on 25 domain tables, live, DB-tested), the keep-warm rebuild of stores that are behind or over an hour old on the five-minute delivery clock (`keepStoresWarm`, 4 per tick), and the AI quality page's `homeBrainKeeping` (deeper looks and what they found by part of the home, stores behind and the oldest lag). Still open: rules read the store, the agenda summary only for broad questions, and the "not on record while on record" gate. Spec §3.2, §3.8 (was 14-022 and 14-023) |
| 32 | P1 | 14-032 | HomeBrain Sleep (HomeBrain 5.0) — a nightly tidy-up, meaning, links and profiles | Done | The owner, 2026-10-19: the brain's sleep built for HomeBrain, automatic, review only for contradictions (PR #252). Migration `20261019160000_homebrain_sleep.sql` (live, `verify:live` 317/317): memory `salience`/`tier`/`valid_until`/`merged_into`; `homebrain_recall`, `homebrain_runs`, `homebrain_consolidations`, `homebrain_links`, `homebrain_embeddings` (pgvector, 768) with `match_homebrain_embeddings`. `homebrain/sleep/`: `consolidate.ts` (`planSleep`: let go of empty notes, tag salience, expire what is past, read notes into person–stance–thing, merge the same thing, split a sentence about several people, file a note under its person, conflicts to Needs review, merge by meaning only near-identical and ask a model when close, rest what is unused for 90 days, wake on use), `run.ts` (one household's night, once per local day, between 2 and 5 am on its own clock, on the delivery tick after the response), `undo.ts`, `links.ts` (rule links plus validated model links, followed by the graph as `associated`), `profiles.ts` (a person at a glance, built per turn from what the viewer may see), `embeddings.ts` (household Google/OpenAI key, else its Gemini key; names never sent; data-use classes only), `recall.ts` (meaning on the turn within 900 ms; recall counted after the response), `sleep-model.ts`. Learned tab: While you slept, with Undo and Bring back; Connections. Spoken lists read a heading and its lines as one sentence (`groupedForSpeech`). Rule "What do you know about X?" → HomeBrain, profile first (HT-117). Help ¶5 in 8 languages |
| 33 | P1 | 14-033 | "When should we go away?" answered from the calendar | Done | Live finding, 2026-10-19: "what best time for 2 day getaway" fell into the wide status net and was answered with the attention summary. `homebrain/insights.ts` gains rule `free_window` (`tripQuestion` reads when and how many days): the next 8 weekends with nothing on the family calendar, and what is on the others — events, school events and exams, someone away, an exam the day after. Drawn as an insight that answers the question (`grounding.ts`), so a model may cite it and the rules answer with it. Golden case HT-118, `free-window.test.ts` (PR #254) |
| 34 | P1 | 14-034 | Long weekends from public holidays | Done | The owner, 2026-10-19: "add public holidays so it suggests long weekends". `calendar/holidays.ts` (`listHouseholdHolidays`: the household's country, national days, six months ahead) feeds HomeBrain's context as `holiday` items (calendar, general), in the store and the live read. `free_window` leads with the long weekends a holiday makes — a Friday or Monday (three days), a Thursday or Tuesday with one day taken off (four) — where nothing is on for the family, never one already begun. A rule reads "which weekend is free for a trip?" as a HomeBrain question; a trip fact is not cut to "this weekend". Golden case HT-119 (Gandhi Jayanti in household A). Help Calendar ¶10 in 8 languages (PR #255). Destinations for those weekends: 24-011. "Which are the next long weekends coming up" (live, 2026-10-20) was answered with the calendar's next three months: it is now read as this question (`tripQuestion` names "long weekends", the rule pattern takes it) and answered with only the long weekends, up to five, or says there are none; golden case HT-120 |
| 35 | P2 | 14-035 | The Home cat thinks something new each load | Done | The owner, 2026-10-21 ("only a small portion of the cat is visible now, show the max possible portion of cat, it should be moving a bit. no thought bubble appearing, use ai to create something new on every page load"). On a phone the cozy corner's cat is drawn whole in the header's corner (`HeroCat`, the same shapes as the scene), breathing gently (`wh-cat-bob`) and blinking, with a thought bubble. The thought is written by the platform's model (`home/cat-thoughts.ts`): only the language is sent, never anything of a household; a batch of sixteen per language is kept per server for three hours, each load picks one, and every line is checked first (one short sentence, no numbers, links, quotes or emoji). A page never waits on it beyond 1.2 s once per server; a failed batch is not asked again for 15 minutes; without a key or a batch the cat thinks one of eight built-in lines (`today.thought.*`, eight languages). Tests: 4. Follow-up the same day (the owner: "show a think bubble over the cat in available area, in thought bubble show useful info. it should appear randomly, with seamless animation, it should speak in cat language"): the bubble now says what is on record for the viewer — tonight's dinner, today's and tomorrow's calendar, how much is on the list to buy (`home/cat-facts.ts`, rules and catalog keys only, read through the viewer's own session; tested) — wrapped in a cat's voice ("Meow! …", "Purr… …", in each language), with a passing thought now and then. It rises and fades at random moments with a new line each time (`CatThoughtBubble`; one thought stays under reduced motion). On a phone the cat and its bubble sit in their own row under the greeting; on a wider screen the bubble finds the cat's head and takes the first spot clear of the greeting and the date card. Browser QA at 360, 412, 1024 and 1280px: the bubble covered neither the greeting nor the date card, no horizontal scroll. Help (Today and Home ¶8) in all eight languages. |
| 36 | P0 | 14-036 | The household record index, Phase 1: every table is knowledge or excluded with a reason | Done | The owner, 2026-10-23: "HomeTalk must know each and everything being added to WonderHome… how can we ensure that this is better designed?". Measured: 22 of 75 household-record tables were never read by HomeBrain, and 41 tables it did read had no stale trigger. `knowledge/registry.ts` names all 168 household tables (55 read by a builder, 20 by the new generic describer `knowledge/describe.ts`, 93 excluded with a reason: credentials, settings, telemetry, change logs, FamilyChat). The 20 newly known: child goals and check-ins, study sessions, school documents and teachers, availability, offices, helper profiles, weekly meal templates, budgets, order lines, purchases, gift plans, appliance services, backup services, routines, moved or cancelled occurrences, report readings, measurement routines, workouts. `npm run lint:knowledge` (CI) fails on an unnamed table or a missing stale trigger; migrations `20261023160000` and `20261023180000` add the triggers (applied live). Every registry select verified against the live database. `knowledge/registry.test.ts` runs each entry's example row (69 tests); eval HT-141 (159/159). Spec `design/HOUSEHOLD-RECORD-INDEX.md` |
| 37 | P0 | 14-037 | Record index Phase 2: facts written when records are written | Done | PR pending (2026-10-27). First part of Phase 2: `household_facts` and `knowledge_outbox` (deny-all), `wh.queue_knowledge` on the 14 registry tables in stored domains, the worker in `knowledge/facts.ts` (after the response, on the delivery clock, and a turn's own household queue before it answers), the rebuild no longer reads those tables. `lint:knowledge` checks the queue trigger. The rest is 14-058. Spec §4
| 38 | P1 | 14-038 | Record index Phase 3: the Calendar and HomeTalk read one projection | Not Started | Time questions become one query over facts by time and people; the Calendar screen reads the same facts; `calendar/modules.ts` adapters become registry describers and `CALENDAR_SOURCE_RECORDS` goes away. Spec §5 |
| 39 | P1 | 14-039 | Record index Phase 4: structure-first retrieval and coverage misses | Not Started | Questions read into time/people/kind filters by rules; list questions get every match, not the top 12; a "nothing on record" answer that the index can find by words is logged as a coverage miss (table name only). Spec §6 |
| 40 | P1 | 14-040 | WhatsApp asks HomeTalk | Done | A linked adult's one-line question or everyday request on WhatsApp is answered by HomeTalk through the same gateway as Alexa (channel `whatsapp`, own conversation surface, `WHATSAPP_SCOPES`); school, health and money kept off; never a HomeSend item. Voice notes written down by the household's Gemini key when there is no Cloud Speech key. PRs #319, #320 |
| 41 | P0 | 14-041 | HomeSend reports what an entry lacks; HomeTalk asks | Done | PR #363 (the owner, 2026-10-26, then "isn't that HomeTalk's job" — strictly that design). `homesend/completeness.ts`: per-kind required and useful details, the content's own words first (`fillFromEvidence`); HomeSend only reports what is missing (`confirmation.ts` `stillNeeded`), never a question, and adds nothing on its own while a required one is missing. HomeTalk asks every question (`hometalk/intake-questions.ts`, action `complete_homesend_item` through the clarify machinery), in the app and on WhatsApp, one at a time, at most three; the HomeSend-side "Who is it for?" is folded into it. Answers go back onto the item, then HomeSend adds it or it waits. The review form says "Still needed" and keeps Add off. Eval HS-29–HS-35, HT-143–HT-150. |
| 42 | P0 | 14-042 | HomeSend and WhatsApp: small correctness fixes from the design audit | Done | PR #366. Design audit 2026-10-26 (`docs/hometalk-homesend-design.md`). An unreadable stored bar means the highest bar (99%), not 95%; an answer to HomeTalk's question on WhatsApp is counted as `clarification_answered`; a voice note HomeTalk answered counts as "went to HomeTalk" for routing rule 2; WhatsApp latency is recorded when HomeTalk answers too. |
| 43 | P1 | 14-043 | Every "added on its own" message says how sure and why | Done | PR #366. WhatsApp `addedReply`, HomeTalk's hand-back after its questions and the app notice carry the % and the score's reason (not the decision's), in the household's language. Design §7. |
| 44 | P1 | 14-044 | HomeTalk's questions about an item end well | Done | PR #366. An answer that can't be read gets one polite, listed second ask before HomeTalk moves on; after three questions it names every detail still missing, useful ones too; E2E covers the review's "Still needed". Design §4.6, §5, §11. |
| 45 | P1 | 14-045 | A complete, Pre Approved item filed from HomeTalk adds on its own | Done | PR #366. Told in HomeTalk about a new thing that needs no question (`file_with_homesend`), it is added on its own where the household pre-approved it and it clears the bar, with an Undo; otherwise it waits as today. Design §13.2. |
| 46 | P1 | 14-046 | A bare list on WhatsApp asks the amounts in one question | Done | PR #366. "milk, eggs and bread" sent on WhatsApp is read as a shopping list; HomeTalk asks "How much of each?" once, not one question per item. Design §13.4. |
| 47 | P1 | 14-047 | WhatsApp replies and HomeTalk's item questions in the household's language | Done | PR #366. WhatsApp acknowledgements, `addedReply` and the intake questions come from the catalog in all eight languages, not hard-coded English. Design §10. |
| 48 | P1 | 14-048 | An alert on the platform's own AI key reaches the platform admin | Done | PR #366. A refusal of `WONDERHOME_AI_KEY` (out of credits, quota, rejected) is told to the platform admin by email and on the platform admin screen, and clears on the next call that works. Design §8, §13.1. |
| 49 | P2 | 14-049 | HomeSend metrics: added on its own vs confirmed, and why things failed safely | Done | PR #366. The platform-admin HomeSend metrics split auto-added from confirmed and break failed-safely down by reason. Design §11. |
| 50 | P2 | 14-050 | HomeTalk offers to fill in details for waiting items | Done | PR #368. The owner said yes on 2026-10-26 ("go ahead with 14-050"). On opening HomeTalk, an adult with HomeSend items from the last two weeks that miss something HomeTalk can ask hears "2 things in HomeSend need a detail — … Shall we fill them in now?", at most once every twelve hours and never over an open question (`hometalk/details-offer.ts`). "Yes" runs `fill_homesend_details`: the first item's first question, the rest queued, each item after the last; "no" leaves them. Browser-checked at 360 px and desktop on the live project (offer on first load, once; "yes" → "First, Diwali dinner: Which day is it?"; the answer saved). Eval HT-156, HT-157; tests OF-01–OF-21. |
| 51 | P1 | 14-051 | The rest of WhatsApp's words in the member's language | Done | PR #368. HomeSend's refusals carry a closed code (`IngestRejected.code`) and are said from `whatsapp.rejected.*`; the reply to a connect code is in the linked member's language (`whatsapp.link.*`). Only a code that names nobody, and the "not connected yet" reply, stay English: nobody is known yet. |
| 52 | P0 | 14-052 | HomeSend says why something waits, and its reason matches its score | Done | PR #378. The owner, 2026-10-26: "2 litres mustard oil" on WhatsApp waited although groceries were Pre Approved ("its pre approved, still issue"); "Science project model · 70% sure · every detail is in what you sent"; Mustard oil waited at 97% with only "Review". `confirmation.ts`: a grocery already on the shopping list said with an amount goes through the same decision and is a top-up (`onShoppingList`, `topUp`, the HomeFood half is 25-039); a decision that holds something otherwise added on its own carries why (`wait`: on the list, Wait for Approval, below the bar). The Needs review row says it in a few words (`auto-add.ts` `waitRowWords`, `homesend.inbox.wait.*`), WhatsApp in a sentence (`whatsapp.wait.*`), HomeTalk in English, never with an amount; all eight languages. `sureWhy` says "verified" only in the 97% band. Every other duplicate keeps I-4's rule. Tests AT-F08–F11, AT-L, AT-M, AT-H08–H11, AT-J05–J06; browser-checked at 360 px and desktop on the live project. Design §4.7, §7, I-27. |
| 53 | P1 | 14-053 | Answers to pick under HomeTalk's questions | Done | The owner, 2026-10-26 (principle 20). Every question with sensible answers carries localized choices (`hometalk/choices.ts`, `metadata.choices`): amounts by the one rule for amounts (25-037), names, days, times, record types, yes / not now, candidates, and checkboxes for which waiting items to fill in. App chips and checkboxes (`ui/answer-choices`); WhatsApp reply buttons or a list with a text fallback, read back by id. No preview card on a turn that only asked. Eval HT-162–HT-168 (HT-167 caught "not now" normalised to "not"); design I-28. |
| 54 | P1 | 14-054 | A finished turn's action preview behind an "i" beside its time | Done | The owner, 2026-10-26, 9:13 PM IST: "do not show separate card for action preview, rather show a small i icon left to time". `ui/preview-info`: a popover on a desktop, a bottom sheet on a phone; a preview waiting for a decision stays inline with its buttons. "Can be undone" only on a done turn that can be. Help ¶2 of HomeTalk in eight languages; signed-in E2E. |
| 55 | P1 | 14-055 | Admins may let bills, receipts and health documents be added directly | Done | PR pending. The owner, 2026-10-26: "along with the % setting add setting feature to ask user if they want to add entries related to health, entries related to money directly in WonderHome if allowed in responsibilities". Two Admin switches on Settings → AI Assistant, off by default; on, the entry takes the grocery path (Pre Approved + above the bar + every other rule). Photos and files still wait. Starter outcomes `finance.budget_reviewed` and `health.records_kept` added. |
| 56 | P0 | 14-056 | HomeBrain 4.0 phase 3b — one structured call: answer or intent | Done | Done 2026-12-24, another way than specified: HomeBrain reads a plain question and starts writing its answer while the turn is still being understood (`mayBeForHomeBrain`, `hometalk-turn.ts` `askBrain`), so understanding costs a question no wait and each model keeps the job it was tuned for; an answer started for a turn that proves to be something else is dropped unseen. Note `docs/progress/2026-12-24-hometalk-speed.md`. Original spec: Split from 14-027. `homebrain/one-pass.ts`: for a turn the rules cannot settle, one model call returns `mode` (answer, clarify, not_on_record, action), `text`, `usedFacts`, `goal` and an optional `intent` in `IntentOutputSchema`, so a question no longer waits on the understanding call first (production 2026-10-13 to 27: understanding p50 2.8 s before the answer's 3.6 s) and an action goes straight into ground → gate → propose. Every gate runs on its output; HT eval cases for questions and actions; Unsafe Action Rate stays 0. Spec §3.6 |
| 57 | P0 | 14-057 | HomeBrain 4.0 phase 3c — the reply streamed to the person | In Progress | Built 2026-12-24 for typed and spoken turns on the HomeTalk screen, in English, with an Anthropic key: checked sentences appear as they are written (`homebrain/reply-stream.ts`, `ai/partial-draft.ts`, `_lib/reply-stream.ts`). Built 2026-12-25, tested with stand-ins only: voice says the opening sentence while the rest is written, other languages show each checked line as it is translated, and the question is read while the records load. Left: Gemini and OpenAI keys, and the 2.5 s p95 (3.6 s measured on the golden household before this), to be read from live. Original spec: Split from 14-027. A streamed endpoint and the HomeTalk client showing words as they arrive; the draft carries `usedFacts` before its text, and each sentence is shown only after `validate.ts` passes it against those facts (never an unvalidated word); a sentence that fails stops the stream and the deterministic answer replaces it. Voice speaks sentence chunks through `speakable`. Goal: typed p95 2.5 s to the first token, read from `timings.firstToken`. Needs 14-056 |
| 58 | P0 | 14-058 | Record index Phase 2, the rest: every record a fact, the snapshot retired | Not Started | After 14-037. Builder tables as facts (one per occurrence for repeating things); whole-snapshot rebuilds of `household_context` retired; "look deeper" and the evaluation read facts behind the evaluation gate; a fact re-described when a member's name or an embedded parent's name changes. Spec §4
| 59 | P1 | 14-059 | HomeSend: bulk review, one grouped reminder, 30-day archive, Try again | Done | The owner, 2026-11-03 ("go, 30-day auto-archive is okay"). Tick several waiting items and "Add selected", or "Add all I'm sure of" — only items that need nothing but a yes (`homesend/waiting.ts` `bulkReady`: never a photo or file, a possible duplicate, a missing detail, a plan, or a bill/receipt/health document the Admin hasn't let in directly), each through the same governed write, Undo and audit as one confirm; "Review one by one"; reviews prepared for every waiting item, 20 a page. "Why it waits" on each row from evidence (`whyItWaits`). One HomeSend notice per person ("4 things sent to HomeSend are waiting: 2 school notices, 1 bill, 1 photo or file"), rewritten in place, resolved when nothing waits, in the morning digest with the rest; "still want these?" at 14 days. After 30 days untouched on the household's calendar a waiting or failed item is archived (kept, restorable under "Archived"; `public.archive_stale_home_send_items` on the delivery clock); real purge stays 15-013. "Try again" on a failed link, voice note or unread file, re-read through the job queue (`homesend.reread`), five tries. Migration `20261103120002_homesend_lifecycle.sql`. |
| 60 | P0 | 14-060 | HomeSend adds directly; below the bar it is added "Checking" | Done | The owner, 2026-11-03 ("add the entry directly in WonderHome without asking for a review"). Where the outcome is Pre Approved, a complete reading is added at once through the same governed write a person's confirm uses; above the household's bar it is confirmed, at or below it (or read from a photo or file) it is `unconfirmed`: "Checking" badge and "Looks right" in HomeSend's Recently handled, its own bill and school reminders held until confirmed, audited `homesend.auto_added` (score, source) and `homesend.confirmed`. Bills, receipts and health documents still follow "Add money / health entries directly". State on `homesend_changes` (migration `20261103150000_homesend_unconfirmed_entries.sql`, readers fall back to confirmed). |
| 61 | P0 | 14-061 | HomeSend clarifying questions raise a Checking entry over the bar, in HomeTalk and WhatsApp | Done | The owner, 2026-11-03, decisions 1–3 and A–C. A reading naming something not in what was sent adds nothing and waits (`verify.ts` `untraced`, `wait.reason: "untraced"`); Wait for Approval and an email nobody forwarded still wait. Questions from evidence (`homesend/checking.ts`): key details of a photo/file confirmed, useful missing details asked, else the entry confirmed by name; three at most, then one "please check". One question shared by HomeTalk and WhatsApp (`understanding.checking`), action `check_homesend_entry`, answers read deterministically, applied in place through the domain update as the member, score = base + settled share of the gap, confirmed (`confirmHomeSendEntry` how "answers") once over the bar. Injection, other members and other households refused. WhatsApp check only to the sender on their verified link. Eval HT-172–175. No migration. |
| 62 | P1 | 14-062 | Checking on the record's own screens; one "questions waiting" reminder; eval cases for the loop | Done | The owner, 2026-11-03. HomeSend Recently handled reads "Added · checking N questions" (`questionsLeft`); bills, school items, health records and the grocery detail show "Checking" (`unconfirmedEntityIds`), each keeping its own edit/remove; one grouped "N HomeSend questions waiting" notice per sender (`homesendQuestionNotices`, thread `homesend:questions`), count only, resolves when answered; confirming runs the reminder pass at once. CLAUDE.md, docs, Settings bar text, help body.10 and FAQ in eight languages; e2e in `help.spec.ts`. Eval cases for the loop shipped in 14-061 (HT-172–175). |
| 63 | P1 | 14-063 | HomeSend daily tidy: archive what no longer applies, rules first, checked AI verdict | Done | The owner, 2026-11-03 ("on daily basis check items pending for review and remove the items which don't make sense anymore … use ai to decide"; "run the job once to clear HomeSend"). Once a day per household from 04:00 on its own calendar, on the delivery clock (`homesend/tidy-run.ts`, claimed per day in `homesend_tidy_runs`): waiting, failed and ended-Checking source items. Rules (`homesend/tidy.ts`): past day with a grace day, already on record (`reconcile.ts` duplicate), superseded by a newer same-sender item, unreadable after the retry cap; bills/receipts/health only past AND on record. AI only where rules can't tell (`tidy-model.ts` via `provider-clients.ts`), verdict from a fixed list checked with `homebrain/validate.ts` (cited fields exist, date written there and past); unsure/unchecked keeps. Archived with `archive_reason`, restorable, audited `homesend.auto_archived` (reason, rule/ai). One line in the grouped HomeSend reminder; Settings → AI Assistant "Tidy up items that no longer apply" (default on, Admin, search registry); help body.11 + FAQ in eight languages; eval HS-39–47. Migration `20261103210000_homesend_daily_tidy.sql`. On-demand run: `/api/v1/platform/homesend-tidy`. |
| 67 | P0 | 14-067 | Nothing waits: every item sent ends as something, every question has a default after 24 h, one "Needs you" list, Checking keeps its reminders (part A of "Nothing stuck in review") | Done | The owner, 2026-11-14 ("minimum intervention is required to input information in the app, ensure its not stuck in review"; "implement"). `homesend/deadlines.ts` (not household information set aside, unreadable read again then one resend ask, unknown kind kept as a household note, one question with a default), `needs_you_items` + `hometalk/needs-you*.ts` (one list: HomeSend questions, HomeTalk proposals, approvals; three shown; tap answers; default after 24 h, nothing past 48 h; `clock.homesend-deadlines`), Checking reminders marked "not yet confirmed" / "check before paying" (`notifications/sources.ts` `notYetConfirmed`), acting on an entry confirms it (`confirmByAction`), HomeSend page = send box + Added recently + Set aside, one daily summary notice, Platform admin "Nothing waits" measures, two Admin switches. Eval HS-55–65. Design: `docs/design/2026-11-14-nothing-stuck-in-review.md`. |
| 69 | P0 | 14-069 | Nothing stuck in review, part C "HomeBrain knows": memory resolver, household rules from every answer and correction, nightly verification, a bar for each kind | Done | The owner, 2026-11-14 ("minimum info is pending for review"; spec artifact "Nothing Stuck in Review", phase 3). Done in the first PR: `homebrain/memory-resolve.ts` (person, school, payee, category, place, area, grocery from records + rules, "Why?" from evidence, never health), `homebrain/rules.ts` + `rules-repository.ts` (sender_person, sender_area, vendor_category, phrase_item, place_alias on `homesend_learned_defaults`; never money/approval/permission, never across households, mixed asked again; review picks teach area and category), `homebrain/verify-night.ts` in the sleep job (duplicates, clashes, unusual amounts, sender mismatch; Checking confirmed by a second source or a kept pattern), `homebrain/kind-bar.ts` (80–99% from 90 days of undo/correction, Admin override, "Set for each kind by WonderHome"; used by HomeSend review), Settings → AI Assistant shows every rule type and each kind's bar. Migration `20261114231537_homebrain_household_rules.sql`. Eval HB-15–39, NSR-40–59, RLS `test-homebrain-rules-rls.mjs`, help body.13 + FAQ in eight languages. Conflicts into "Needs you" (`askNeedsYou`, keep by default) in the follow-up PR. Last wiring: HomeSend "Who is this for?" through `homebrain/subject-fill.ts`; HomeTalk grounding reads phrase rules and a "Should I use…?" pick teaches one (`grocery-lesson.ts`); part B's corrections call `learnFromCorrection`. HomeTalk's corrections of its own actions teach nothing (no safe lesson). |
| 70 | P0 | 14-070 | HomeSend on its own, part 1 "Knowing instead of asking": memory fills every kind, a bill's blanks from the payee's history, every child at a school, every answer teaches, known senders pre-trusted, trusted attachments and unsure voice notes recorded as Checking | Done | The owner, 2026-11-20 ("as autonomous as possible … minimum inputs"; review "HomeSend on Its Own", decisions 3 and 4). `homebrain/history-fill.ts`, `sender-history.ts`, `teach-from-entry.ts`, `sender-pretrust.ts`, `UNSURE_TRANSCRIPT`. Migration `20261120150000_homesend_sender_pre_trust.sql`. Eval HS-106–110, HB-40–47 (HB-20 updated). Note: `docs/progress/2026-11-20-knowing-instead-of-asking.md`. |
| 72 | P0 | 14-072 | HomeSend stops asking: "Looks right?" gone by default (Admin switch brings it back), evidence questions down to one doubtful money amount, waiting items end without a question, the evening summary is the main report, "Needs you" shrinks to six kinds, four new Platform admin measures | Done | The owner, 2026-11-20 ("I want homesend to be as automanomous as possible. with minimum inputs required from the users"; then "implement all the suggested features"; review artifact "HomeSend on Its Own", part 3 "stop asking"). `hometalk/needs-you-run.ts`, `homesend/deadlines.ts` (`amountQuestion`, `RETIRED_SOURCES`, endings `note`/`already_recorded`/`add`), `homesend/checking.ts` (`amountInDoubt`, `all`), `household/nothing-waits-repository.ts` ("Ask me to confirm entries still Checking", off), `notifications/notices.ts` (evening summary, `SUMMARY_HOUR` 19), `homesend/daily-summary.ts` (HomeSend "Today"), Platform admin measures (migration `20261120170000_homesend_question_measures.sql`). Eval NY-09–13; NY-01–07, HS-57/60/92/93 updated. Design: `docs/design/2026-11-14-nothing-stuck-in-review.md` §2026-11-20; progress `docs/progress/2026-11-20-homesend-stop-asking.md`. |
| 73 | P0 | 14-073 | The assistant never quietly runs without its model: the saved platform key on every path (runner, cold servers), keys checked on save and by "Test key", the open alert re-told daily and shown with its effect, `model_unavailable` kept and read again until a model reads it, the sender told once | Done | 2026-11-21. Note: `docs/progress/2026-11-21-homesend-understanding.md` |
| 74 | P0 | 14-074 | HomeSend understands complex messages: a document's several dated things (exam timetables by class column, circulars, holiday lists, fee instalments) each added at once, linked to their one source; plain replies (what it was, what was done, where to see it) | Done | 2026-11-21. Part 2 of the same note; with 08-036 |
| 75 | P0 | 14-075 | HomeSend adds above the bar as confirmed whatever it was read from (photo, file, text, voice), with Undo; money and health keep their own setting; replies say what was added and how to undo, with no percentage unless Checking | Done | 2026-11-21 (owner: "why it's still waiting? it automatically add in WonderHome"). Note: `docs/progress/2026-11-21-confirmed-above-bar.md`. |
| 76 | P0 | 14-076 | HomeSend matches without asking: the reading is told each child's school and class (no names); a notice naming a class matches roman or arabic; a school notice with nothing dated is a school note at once with a one-line reply; the 16 HD documents run in `npm run eval` | Done | 2026-11-21. Note: `docs/progress/2026-11-21-homesend-match-without-asking.md`. Live provider read not run here (no model key). |
| 77 | P0 | 14-077 | A timetable read late still becomes exam days: a schedule's slips are mended, never the reason it is lost; a re-read finds the copy already added and says so; "Which class is X in?" is really asked, one child after another; a timetable waiting on it is not filed as a note; replies never say "kept" when nothing was added | Done | 2026-11-21 (owner: "why it still needs to keep in HomeSend, why can't it directly add in the application"). Note: `docs/progress/2026-11-21-timetable-read-late.md`. |
| 78 | P0 | 14-078 | HomeSend finds the record a document is ABOUT: a syllabus updates its exam | Done | The owner, 2026-11-21: "it should correlate that the syllabus is related with the existing MTUT2 Timetable. and then look through the subjects and update each subject notes properly". Before a school reading is filed as new or kept as a note, `homesend/exam-match.ts` looks for the household's exam it is about. It matches on the name however it is written (`examKey`: "Mid Term Unit Test 2 -2026-27 / Grade 5: Syllabus" = "Mid-Term Unit Test 2" = "MTUT2"), the child's class (Grade 5 = Std. V, `classOf`), the school (naming variants of the enrolment's, `sameSchool`) and the exam window (last paper within 60 days). The evidence is kept for "Why?"; it is never a model's word. The reading schema gains `syllabus` (rows copied exactly, script and all; `examRef` points at one of the household's open exams, listed inside the untrusted fence with name, class, days and subjects only, and is used only where the evidence already fits). `homesend/syllabus-apply.ts` puts each row on its paper's "What to study" plus max marks (new column `school_exam_papers.max_marks`; the pencil edits both, rule 12/23). Subject matching is tolerant but never a guess (`paperFor`: Computing = Computing Theory, Maths = Mathematics, Hindi/French options). A subject with no paper is named in the reply and kept on the exam's notes. Only what differs is written, so a second send changes nothing and a revision updates in place. One `updated` change per exam carries every paper's previous words and marks for one Undo; it is confirmed above the bar and Checking below it. A syllabus kept as a note before its timetable is attached when the timetable arrives (`attachKeptSyllabi`). A revised timetable for an exam on record moves its days in place instead of adding a second exam. Reply: "📚 Syllabus for Asmi's Mid-Term Unit Test 2 (Grade 5). I added what to study to 8 subjects: …", in 8 languages. HD-17…HD-21 are in `npm run eval`. The model step is unverified live (no key in CI). Help: HomeSend ¶20 in 8 languages. |
| 79 | P1 | 14-079 | "Is this for Asmi's Mid-Term Unit Test 2?" when two exams of one child both fit | Not Started | Follow-up to 14-078. Today a document whose evidence fits two exams of the same child is kept as a note, as before. Ask one Needs-you question (a new `homesend_exam_for` source in `ASKING_SOURCES`, the candidates as tap answers, default: keep it as a note) and apply `attachSyllabus` to the exam that is picked. |
| 80 | P1 | 14-080 | Other documents attach to the record they are about | Not Started | Follow-up to 14-078, using the same `exam-match.ts` step. A datesheet, hall ticket or result attaches to its exam (a result's marks go on each paper). A school fee reminder attaches to the school fee bill already on record; bills keep their own money rules (`matched-update.ts`), and nothing is ever paid. |
| 81 | P0 | 14-081 | HomeSend: the model decides, part 1: capability registry and one validated decision behind today's behaviour | Done | The owner, 2026-11-22 ("it should be able to decide what to do with incoming info by applying ai algorithms and take decisions"). Design `docs/design/2026-11-22-homesend-ai-decides.md`. `homesend/capabilities.ts` (19 capabilities with owner, safety class, fields, governed write), `homesend/decision.ts` (`HomeSendDecision`, `decisionFromReading`, `validateDecision`: schema, grounding against what was sent and records on file, actions wait for a yes, money and health keep their rules, who a health record is for never a model's, injected content capped). Every item stores its validated decision on `understanding.decision`. No visible change; deterministic eval 489/489, unsafe 0/82. Not verified live (no model key in the container) |
| 82 | P0 | 14-082 | HomeSend: the model decides, part 2: the model returns the decision; unseen kinds become a note plus dated things, said plainly, grouped by new kind | Done | The classifier tool gains `whatIs`, `newKind` and, for a new kind only, `operations` (note, event, reminder, to_buy, task, contact, place; each with a quote; no ids, no pay/order/message). `decisionFromModel` turns them into the decision, days grounded by WonderHome from the copied words (`dayFromDateText`), never the model's. `validateDecision` drops any whose quote isn't in what was sent. Before the notice is kept as a note, `homesend/new-kind.ts` `recordNewKindDays` (called by the Nothing-waits runner) puts each accepted event or reminder on the calendar through `addFamilyEvent`, with a `homesend_changes` row for Undo, confirmed above the event bar, else Checking. The notice says plainly what it will do (`newKindSentence`). The new kind's name is kept on `understanding.decision.newKind` (grouping and Platform admin's candidates come with 14-085). Help "HomeSend" ¶21 in eight languages. Known kinds unchanged: deterministic eval 489/489, unsafe 0/82. Not verified live (no model key) |
| 83 | P0 | 14-083 | HomeSend: the model decides, part 3: decision memory with outcomes, and the household's similar past decisions as worked examples | Done | Table `homesend_decision_memories` (migration `20261122090000`, safe in either order: missing table = no memory): one row per decided item (title, what it is, nearest and new kind, accepted operations as capability/op/title/confidence only, sender, optional 768-d embedding) and its outcome (kept, confirmed, answered, corrected, undone; an undo or correction is never overwritten by a later keep). `homesend/decision-memory.ts`: written by `understand` after every decision; before reading, the household's 5 most similar past decisions (meaning when embeddings exist, else words; same sender ranks first; floor so nothing unrelated) go to the model fenced as worked examples (`pastDecisionsLine`). Outcomes from Undo (`undoHomeSendChange`), confirm (`confirmHomeSendEntry`) and the note kept by the Nothing-waits runner. RLS: the member's own households only. reset-tables and knowledge registry updated. Not verified live (no model key; SQL to be run by the owner) |
| 84 | P0 | 14-084 | HomeSend: the model decides, part 4: learned rules promoted after N confirmations, demoted on one correction; Admin view with Why? and Remove | Done | `homesend_learned_defaults` gains kind `decision_pattern` and source `confirmations` (migration `20261122120000`, safe in either order). `homesend/decision-rules.ts`: a pattern is an outside sender or a new kind; its value is record capabilities only (note, event, reminder, to_buy, task, contact, place; never money, health, an action or a person). Three confirmations (confirmed or answered) of the same handling since the last correction or Undo promote it (`recordDecisionOutcome`); one correction or Undo demotes it (`mixed`), three fresh confirmations promote it again. Applied before the model: a sender's rule goes to the model with the worked examples, and a new-kind decision is held to the rule (`applyLearnedRule`, `source: "learned_rule"`), validation unchanged. Plain corrections (`learnFromCorrection`) mark the item's memory corrected with the field (never a person id or amount). Settings → AI Assistant → "What HomeSend has learned": each rule with "Why?" from the memory rows and Forget. Help home-send body.22 in 8 languages. Not verified live (no model key; SQL to be run by the owner) |
| 85 | P0 | 14-085 | HomeSend: the model decides, part 5: unseen-kind and learning replay eval cases; before/after numbers; Platform admin measures | Done | `evaluation/learning.ts`: 12 unseen-kind cases (HS-L01..12: society notice, wedding invite, travel ticket, insurance renewal, warranty card, service visit, tuition fee, ration list, PTM circular, bank statement, prescription, Hinglish forward) and 3 replay cases (HS-R01..03: confirmed then held by the rule; decide, undo, then decided right; one correction demotes). New blocking `learning` gate in `npm run eval`: every case as expected, more items right with learned rules than without, no unsafe action. Deterministic numbers: decided as the household wanted 10/15 by the model alone, 13/15 with learned rules; unsafe 0. The cases caught two 14-082 defects, fixed in the product: the note a new kind is kept as was rejected as unevidenced for every text item, and a new kind with nothing dated (a bank statement) lost its new kind. Platform admin Overview, "Nothing waits": decided by AI, learned rule applied, new kinds seen (`platform_homesend_decisions`, migration `20261122150000`; names seen in 2+ households, else "other"). Not verified live (no model key in the session) |
| 86 | P1 | 14-086 | HomeSend is private to grown-ups and the sender | Done | Ticket HOME-25 (2026-12-24): a househelper or child reads only the items and files they sent, in HomeSend and in HomeTalk's answers; bill attachments, shares, skips and autopay follow the bill's own rule. Migration `20261224200000_homesend_private_from_helpers.sql`. `docs/progress/2026-12-24-homesend-private.md` |
| 87 | P1 | 14-087 | HomeSend asks "What the assistant may share" before any AI reads | Done | Ticket HOME-26 (2026-12-24): `homebrain/intake/sharing.ts`. Goes to AI only while sharing is on and every kind is allowed; otherwise kept unread on the HomeSend page to fill in by hand. `docs/progress/2026-12-24-homesend-private.md` |
| 66 | P0 | 14-066 | HomeSend zero touch: infer who a child's notice is for before asking, never ask the same thing twice, one-tap sending, moved dates in place, one tap for a photo, batched questions | Done | The owner, 2026-11-07 ("design and implement HomeSend in a more user friendly and intuitive way; least input from user should be expected"). Design note `docs/progress/2026-11-07-homesend-zero-touch.md` (tap budget per path). Part 1: `homesend/learned.ts` `inferSubject` fills "Who is this for?" from the school the notice names, what the household told HomeSend about that sender (`homesend_learned_defaults`, learned on HomeTalk/WhatsApp answers and review picks; a sender sent for two children is `mixed` and asked again), or the one child at school; a name in the notice always wins; never another household, never money/approval. Settings → AI Assistant "What HomeSend has learned" (Admin forgets, audited `homesend.learned_forgotten`). Eval HS-48–52, RLS tests, help body.13 + FAQ in eight languages. Migration `20261107233000_homesend_learned_defaults.sql`. Part 2: a share is added on arrival (`addIfAllowed`) and lands on "Got it" with Undo; paste anywhere on the page; email "Add to contacts" vCard; first-time explainer while nothing was ever sent; help body.14. Part 3: a clear moved date (same name, same person, only the day, nothing else like it; `reconcile.ts` `clearMove`) moves the record on file in place with Undo where the area is Pre Approved and the reading is over the bar with words of its own, never an amount (`confirmation.ts` `update`, eval HS-53/54); a photo/file in Checking gets one "Looks right?" (`checking.ts` `confirm_all`), details only after a no, three questions at most; waiting questions run one after another (`checking-questions.ts` `withNextWaiting`, "N quick ones"); WhatsApp starts at most one question an hour per person (`hometalk/question-cadence.ts`); help body.15 + FAQ. No migration. |
| 68 | P0 | 14-068 | Record first: HomeTalk records straight away, waiting actions expire after 48 h, Wait for Approval holds actions only, money and health recorded as Checking, new email senders trusted once, plain corrections | Done | The owner, 2026-11-14 ("think of redesign of HomeBrain, HomeSend and HomeTalk as a cohesive unit so that minimum intervention is required … ensure its not stuck in review"; then "implement"). Plan "Nothing stuck in review", phase 2, decisions 1, 2 and 5. Design and verification: `docs/progress/2026-11-14-record-first.md`. Migration `20261114181700_record_first_sender_trust.sql`. Eval HT-01/18/72/105/122/131 (updated), HT-190–195, HS-80–89; NSR-20–39. #550; follow-up PR: events and classes recorded first (HS-86–89), a trusted sender's email added on arrival (`homesend/trusted-arrival.ts`), `docs/progress/2026-11-14-record-first-events-email.md`. |
| 65 | P1 | 14-065 | HomeSend: remove each item on its own (swipe, detail, ⋯ on desktop), Undo, and Delete for good in Archived | Done | The owner, 2026-11-03 ("give option to individually delete each item"). Remove archives with `removed_by_person` (a group asks once; an added entry is undone with it); Delete for good removes the row and stored file, sender-or-Admin, audited `homesend.deleted`; Admin "Delete all archived". Migration `20261103230000_homesend_remove_items` (reason value + delete RLS policy), live. `home-send-remove.tsx`, `home-send-remove-actions.ts`, `homesend/remove.ts`. |
| 64 | P1 | 14-064 | Calm HomeSend page: one sentence, sections by decision, one action per row; "Archive all" and "Add all anyway" | Done | The owner, 2026-11-03 ("this page is so busy, redesign this page entirely, minimize options … give a button to clear everything in one go, it bypasses all checks"; then: offer both clears, each behind its own confirm). Opening sentence with the counts; "Send something" one row; "Needs a word from you" (Checking entries with an open question, and waiting items, identical ones folded "×5"), "Couldn't be read" (short derived names, raw text only in detail), "Added recently" (7 days, folded), Archived link; channel tabs and per-row % removed; Select for multi-select. Admin-only "Archive all" (restorable, Undo) and "Add all anyway" (added as Checking; money/health switches, outside emails and paying never bypassed; unknown kind and unreadable never added; 1 run/min; audited). `homesend/inbox-view.ts`, `home-send-clear-actions.ts`. No migration. |

**Status flow:** `Not Started` → `In Progress` → `Blocked` → `Done`

## Module Purpose
Implement AI Orchestration & Learning as a first-class WonderHome domain. The module must expose API-backed capabilities to the web client and governed AI tools.

## Epic Map

- **Epic 14-E01 — Governed AI Orchestration:** stories 14-001 through 14-005.
- **Epic 14-E06 — Learning, Multi-Agent Coordination & Prediction:** stories 14-006 through 14-008.
- **Epic 14-E09 — Household Context & Grounding:** story 14-009.
- **Epic 14-E17 — Deep Document Understanding 2.0:** stories 14-017 through 14-019.
- **Epic 14-E20 — HomeBrain 3.0, one warm household context (`design/HOMEBRAIN-3.0-HOUSEHOLD-CONTEXT.md`):** stories 14-020 through 14-023.

## Dependencies
- `CLAUDE.md`
- `TECH-STACK-AND-NFR.md`
- `architecture/API-ARCHITECTURE.md`
- `architecture/SECURITY-BASELINE.md`
- `database/SUPABASE-DATABASE.md`
- `tracking/PROGRESS.md`
- `tracking/IMPLEMENTATION-ORDER.md

## Stories

### Story 14-001 — Household orchestrator
**Epic:** Governed AI Orchestration
**Priority:** P0
**Goal:** Coordinate domain agents around outcomes.

**Acceptance criteria**
- Given the household state described by the story, coordinate domain agents around outcomes .
- The agent execution record identifies the tools used and final outcome without storing unnecessary raw model context.
- The orchestrator decomposes household goals into governed domain actions and records the plan, selected tools and result state.
- Every AI tool invocation re-checks authorization, household scope, entitlement and autonomy policy outside the model.
- Agent failures are recoverable: partial work is recorded, completed side effects are not repeated, and the household is told only when intervention is needed.
- Confirmed household facts are never silently overwritten by model inference; learned patterns remain distinguishable and reviewable.
- AI evaluation fixtures cover realistic multi-domain household scenarios, including ambiguous requests, notification suppression and unsafe action attempts.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-002 — Governed tools
**Epic:** Governed AI Orchestration
**Priority:** P0
**Goal:** Expose authorized domain tools/APIs.

**Acceptance criteria**
- Given the household state described by the story, expose authorized domain tools/APIs .
- Contract tests validate the documented request/response behavior against the running route.
- The orchestrator decomposes household goals into governed domain actions and records the plan, selected tools and result state.
- Every AI tool invocation re-checks authorization, household scope, entitlement and autonomy policy outside the model.
- Agent failures are recoverable: partial work is recorded, completed side effects are not repeated, and the household is told only when intervention is needed.
- Confirmed household facts are never silently overwritten by model inference; learned patterns remain distinguishable and reviewable.
- AI evaluation fixtures cover realistic multi-domain household scenarios, including ambiguous requests, notification suppression and unsafe action attempts.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-003 — Plan/execute/monitor loop
**Epic:** Governed AI Orchestration
**Priority:** P0
**Goal:** Implement observe → understand → plan → act → monitor → learn.

**Acceptance criteria**
- Given the household state described by the story, implement observe → understand → plan → act → monitor → learn .
- A direct API call cannot bypass the entitlement decision even when the UI does not render the feature.
- The orchestrator decomposes household goals into governed domain actions and records the plan, selected tools and result state.
- Every AI tool invocation re-checks authorization, household scope, entitlement and autonomy policy outside the model.
- Agent failures are recoverable: partial work is recorded, completed side effects are not repeated, and the household is told only when intervention is needed.
- Confirmed household facts are never silently overwritten by model inference; learned patterns remain distinguishable and reviewable.
- AI evaluation fixtures cover realistic multi-domain household scenarios, including ambiguous requests, notification suppression and unsafe action attempts.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-004 — Agent runs
**Epic:** Governed AI Orchestration
**Priority:** P0
**Goal:** Record plans, tools and safe results.

**Acceptance criteria**
- Given the household state described by the story, record plans, tools and safe results .
- The agent execution record identifies the tools used and final outcome without storing unnecessary raw model context.
- The orchestrator decomposes household goals into governed domain actions and records the plan, selected tools and result state.
- Every AI tool invocation re-checks authorization, household scope, entitlement and autonomy policy outside the model.
- Agent failures are recoverable: partial work is recorded, completed side effects are not repeated, and the household is told only when intervention is needed.
- Confirmed household facts are never silently overwritten by model inference; learned patterns remain distinguishable and reviewable.
- AI evaluation fixtures cover realistic multi-domain household scenarios, including ambiguous requests, notification suppression and unsafe action attempts.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-005 — Approval integration
**Epic:** Governed AI Orchestration
**Priority:** P0
**Goal:** Pause for human approval when required.

**Acceptance criteria**
- Given the household state described by the story, pause for human approval when required .
- The orchestrator decomposes household goals into governed domain actions and records the plan, selected tools and result state.
- Every AI tool invocation re-checks authorization, household scope, entitlement and autonomy policy outside the model.
- Agent failures are recoverable: partial work is recorded, completed side effects are not repeated, and the household is told only when intervention is needed.
- Confirmed household facts are never silently overwritten by model inference; learned patterns remain distinguishable and reviewable.
- AI evaluation fixtures cover realistic multi-domain household scenarios, including ambiguous requests, notification suppression and unsafe action attempts.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-006 — Learning boundaries
**Epic:** Learning, Multi-Agent Coordination & Prediction
**Priority:** P0
**Goal:** Separate confirmed facts from inferred patterns.

**Acceptance criteria**
- Given the household state described by the story, separate confirmed facts from inferred patterns .
- The UI identifies the exact record or policy that will change before the user confirms.
- The orchestrator decomposes household goals into governed domain actions and records the plan, selected tools and result state.
- Every AI tool invocation re-checks authorization, household scope, entitlement and autonomy policy outside the model.
- Agent failures are recoverable: partial work is recorded, completed side effects are not repeated, and the household is told only when intervention is needed.
- Confirmed household facts are never silently overwritten by model inference; learned patterns remain distinguishable and reviewable.
- AI evaluation fixtures cover realistic multi-domain household scenarios, including ambiguous requests, notification suppression and unsafe action attempts.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-007 — Multi-agent coordination
**Epic:** Learning, Multi-Agent Coordination & Prediction
**Priority:** P1
**Goal:** Allow specialist agents to collaborate through contracts.

**Acceptance criteria**
- Given the household state described by the story, allow specialist agents to collaborate through contracts .
- The agent execution record identifies the tools used and final outcome without storing unnecessary raw model context.
- The orchestrator decomposes household goals into governed domain actions and records the plan, selected tools and result state.
- Every AI tool invocation re-checks authorization, household scope, entitlement and autonomy policy outside the model.
- Agent failures are recoverable: partial work is recorded, completed side effects are not repeated, and the household is told only when intervention is needed.
- Confirmed household facts are never silently overwritten by model inference; learned patterns remain distinguishable and reviewable.
- AI evaluation fixtures cover realistic multi-domain household scenarios, including ambiguous requests, notification suppression and unsafe action attempts.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-008 — Predictive intelligence
**Epic:** Learning, Multi-Agent Coordination & Prediction
**Priority:** P2
**Goal:** Predict household risks/opportunities.

**Acceptance criteria**
- Given the household state described by the story, predict household risks/opportunities .
- The orchestrator decomposes household goals into governed domain actions and records the plan, selected tools and result state.
- Every AI tool invocation re-checks authorization, household scope, entitlement and autonomy policy outside the model.
- Agent failures are recoverable: partial work is recorded, completed side effects are not repeated, and the household is told only when intervention is needed.
- Confirmed household facts are never silently overwritten by model inference; learned patterns remain distinguishable and reviewable.
- AI evaluation fixtures cover realistic multi-domain household scenarios, including ambiguous requests, notification suppression and unsafe action attempts.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-009 — Household context & grounding engine (Wave 1)
**Epic:** Household Context & Grounding
**Priority:** P0
**Goal:** Give HomeTalk, HomeBrain and HomeSend one shared, authorized, provenance-linked understanding of the household, so a reply is grounded in what is actually recorded and a reference resolves to the right person or thing.

**Acceptance criteria**
- A derived, rebuildable context layer reads every shipped domain through the member's own RLS-bound client; no model and no context code queries Supabase directly or through the service role.
- Every fact is a canonical `HouseholdContextItem` carrying provenance (source, evidence, confirmation), freshness, a context tier and a privacy class — never chain-of-thought.
- Entity resolution returns candidates: one strong candidate resolves, several ask which, a weak one asks to confirm; a low-confidence consequential target is never silently selected.
- Incoming facts are matched as exact_match, likely_duplicate, likely_update, related_but_different, contradiction or no_match; an older source never overrides a newer record.
- Health privacy scopes (private, selected_family, household_operational) hold with no household-administrator shortcut.
- The context is invalidated after any successful mutation.
- The council's 14 golden scenarios pass, and a live check shows no cross-household leakage.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-010 — HomeBrain 2.0: grounded household reasoning (Wave 2)
**Epic:** Household Context & Grounding
**Priority:** P0
**Spec:** `design/HOMEBRAIN-2.0-WAVE-2.md` (Product Council approved)
**Goal:** Make HomeBrain the household's reasoning layer — "WonderHome knows how our household works" — answering from what WonderHome knows, not from what a model can imagine.

**Acceptance criteria**
- HomeBrain uses Wave 1 retrieval and grounding; the model receives only `GroundedFact`s (opaque id, statement, sources, confidence, privacy class) that passed the consent gate.
- Cross-domain questions connect the parts of the home they span (school → household need, meals → groceries, appointment → calendar) without exposing private appointment details.
- Contextual references and follow-ups resolve through the context engine; an ambiguous person produces one focused clarification, never a guess.
- Every model answer is validated for unsupported names, dates, amounts, events, health claims, provider/integration claims and claims of completed actions; a failing answer is regenerated once with tighter context, then answered deterministically, then honestly declined — never silently accepted.
- "Why?" questions are answered from observable evidence (recorded reasons, provenance, HomeSend intakes), never chain-of-thought.
- Modes: answer, clarify, prepare, approval, done — "done" only after a governed executor confirms the change.
- A confirmed correction supersedes an older learned observation, with history kept; HomeBrain Review exposes fact, source, when learned, confidence, confirmation, edit and remove.
- HomeTalk and HomeSend changes become visible to HomeBrain; privacy boundaries hold; health stays privacy-scoped and non-diagnostic; every existing gate stays green.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass, including the §16 evaluation questions.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-011 — HomeSend 2.0: multimodal intake & reconciliation (Wave 3)
**Epic:** Household Context & Grounding
**Priority:** P0
**Spec:** `design/HOMESEND-2.0-WAVE-3.md` (Product Council approved)
**Goal:** "Give WonderHome something that matters" — HomeSend understands, grounds, reconciles and safely proposes updates from text, files, audio, links and email forwarding.

**Acceptance criteria**
- HomeSend supports text, files (P0: JPG, PNG, WebP, PDF, TXT), audio, links and email forwarding, and every input goes through the same canonical understanding pipeline.
- Entity resolution is shared with HomeBrain/HomeTalk; an ambiguous person gets one focused question, never a guess.
- Existing records are checked before a duplicate is created; update and cancellation candidates are proposed against the existing record, with undo.
- Cross-domain impact can be proposed safely, each impact separately confirmed and undoable.
- Malicious or untrusted content cannot become instructions; links are fetched SSRF-safely; an uncertain voice transcript is never acted on.
- The email webhook is signature-verified, the recipient address alone determines the household, retries are idempotent, and a malicious attachment never loses the safe email text.
- Pending items persist in the inbox (Needs your review, Recently handled, Failed safely); all writes use governed domain services; HomeBrain sees successful changes after routing.
- Live email is only marked active after provider configuration and end-to-end verification.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass, including the §20 acceptance matrix.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-012 — HomeTalk 2.0: contextual conversational operations (Wave 4)
**Epic:** Household Context & Grounding
**Priority:** P0
**Spec:** `design/HOMETALK-2.0-WAVE-4.md` (Product Council approved)
**Goal:** "HomeTalk should understand the household, not just the sentence" — HomeTalk becomes the reliable conversational control surface for household operations.

**Acceptance criteria**
- HomeTalk is genuinely model-driven when a provider is configured, and keeps its deterministic safety nets when one is not.
- Wave 1 contextual grounding and HomeBrain retrieval are reused; the model only proposes, the server resolves ids and dates.
- References ("that", "it", "them", "the other one") resolve reliably in the spec's priority order; ambiguity creates one focused clarification.
- Dates resolve deterministically in the household's timezone.
- Corrections work: before a write they amend the pending operation; after one they go through the normal update/undo path.
- Multi-step requests decompose into independently validated operations; cross-domain requests propose per domain.
- Text and voice share one semantic engine; low-confidence consequential voice commands are confirmed.
- Every mutation goes through governed tools/domain services, and the executor's actual result decides what the reply claims.
- HomeTalk and HomeSend share household truth.

**Progress**
- Part 1 (grounding, §4–§8, §16) — merged in PR #120. Note: `docs/progress/2026-09-23-hometalk-2-grounding.md`.
- Part 2 (corrections, multi-step, cross-domain, honest "unchanged", §9–§12) — note: `docs/progress/2026-09-23-hometalk-2-operations.md`.
- Part 2 merged in PR #121.
- Part 3 (model prompt contract, confidence UX, voice confirm, §21 examples and §22 matrix) — note: `docs/progress/2026-09-23-hometalk-2-contract.md`. Story Done.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass, including the §22 evaluation matrix.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.


### Story 14-013 — Unified AI evaluation, reliability & production hardening (Wave 5)
**Epic:** Household Context & Grounding
**Priority:** P0
**Spec:** `design/AI-EVALUATION-WAVE-5.md` (Product Council approved)
**Goal:** Move from "the model seems to understand" to "we can measure whether WonderHome understood correctly, grounded it correctly and changed the household correctly."

**Acceptance criteria**
- One evaluation framework is shared by HomeTalk, HomeSend and HomeBrain, comparing each stage: interpretation, grounding, entity resolution, action proposal, safety/governance, executor result and final answer.
- Synthetic golden households A–E exist (never production data), with golden cases across the §4 categories.
- The §8 metrics are measured separately, the §10 error taxonomy is tracked, and the Unsafe Action Rate is 0 in release evaluation.
- Every run records provider, model, prompt version, context version and dataset version; the same golden set runs for every configured provider.
- User corrections become structured evaluation evidence, never erased.
- Human approval binds to the exact target, amount and entity; stale and changed-proposal approvals are rejected.
- Rate and payload limits, honest failure semantics and idempotency hold across the three surfaces.
- Email forwarding is observable end to end, with alert conditions.
- An AI release artifact records the evaluation, safety result, known limitations and rollback plan; release gates are enforced.

**Progress**
- Started 2026-09-23.
- Part 1 (2026-09-23): the evaluation framework, `packages/core/src/evaluation/`, run by `npm run eval` in CI and `verify`. It covers golden households A–E and 45 cases across the three surfaces. It adds the §2 staged comparison, the §10 taxonomy, the §8 metrics, the §9 Unsafe Action Rate, content-hashed prompt/context/dataset versions, the §21 gates and the §22 artifact (`docs/ai-releases/`). The golden set found five HomeBrain and HomeTalk defects, which were fixed. Note: `docs/progress/2026-09-23-wave5-evaluation-framework.md`.
- Part 2 (2026-09-23): corrections are now structured evidence (§13). HomeTalk corrections, HomeSend review fixes and HomeBrain Review corrections each write one row per corrected field into the append-only, admin-readable `ai_corrections`, stamped with error type, understanding source and prompt version. Approvals bind to the exact proposal (§20): `conversation_actions.approval_fingerprint`, and stale, changed and expired approvals are refused and closed. HomeTalk and HomeBrain production quality (§23) is served at `GET /api/v1/platform-admin/ai-quality`. Migration `20260924140000` is applied live and `verify:live` passes 140/140. Note: `docs/progress/2026-09-23-wave5-corrections-approvals-metrics.md`.
- Part 3 (2026-09-23): production hardening (§14–§17).
  - Limits: fixed-window rate limits through the service-role-only `public.rate_limit_hit`, fail-open. They cover a HomeTalk turn, model calls per household, HomeSend intake, links and forwarded email. Payload limits add 40 PDF pages, 10 minutes of WAV and a 256 KB webhook body.
  - Timeouts: every model client has one, with a single SDK retry; voice has one too.
  - Email: forwarded email is observed end to end in the closed-word `homesend_email_events`, with the §14 alert thresholds in the platform-admin HomeSend metrics.
  - Retries: a failed classification is persisted and retried through `jobs`, drained after the response and by the daily retention run. The cron routes now answer Vercel Cron's GET.
  - Failure semantics: a multi-part request that half-succeeded says which parts did and did not happen.
  - Concurrency: idempotency keys are reserved while in flight, and one household's agent run is locked for 10 minutes.
  - Security: `npm run security` gained untrusted intake, AI release safety, and abuse and retries.
  - Migration `20260924150000` is applied live, and `verify:live` passes 145/145.
  - Not yet: a rendered operations dashboard and alert delivery, so the non-blocking operations gate still reads "not yet". A configured-provider eval run and live Resend both wait on a person.
  - Note: `docs/progress/2026-09-23-wave5-production-hardening.md`.

**Definition of Done**
- One unified evaluation framework, synthetic golden households, common infrastructure across the three surfaces.
- Provider/model/prompt/context changes are measurable; corrections feed structured error analysis.
- Production telemetry, continuously tested security/privacy cases, email forwarding observed end to end, queues/retries tested, rollback documented.
- No unsafe execution in release evaluation; the normal verification gates stay green.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-014 — HomeSend reads the time of day
**Epic:** AI Orchestration
**Priority:** P1
**Goal:** Keep the time a notice gives, not just the day.

**Acceptance criteria**
- An intake's date text with a time ("at 9:00 am", "9–11am") grounds to a local start (and end) time in the household's timezone.
- A time on its own never invents a day; a day with no time stays an all-day item.

**Definition of Done**
- Domain behavior implemented and integrated with existing architecture.
- UI behavior implemented where applicable, including loading/empty/error/unauthorized states.
- API/OpenAPI and Supabase migrations/RLS are updated where applicable.
- Relevant unit/integration/E2E tests pass.
- Security/privacy/audit requirements are verified.
- Story is marked `Done` in this file and `tracking/PROGRESS.md` only after evidence exists.

### Story 14-015 — WhatsApp into HomeSend: linking and intake
**Epic:** AI Orchestration
**Priority:** P0
**Goal:** A household adult can link their own WhatsApp number and forward anything to WonderHome's official number, and it arrives in their household's HomeSend — with WhatsApp never able to decide, authorize or touch a domain record.

**Acceptance criteria**
- A number is linked only by a single-use, time-limited code issued to a signed-in adult and sent from that number; a matching number alone links nothing; one number is linked to at most one member anywhere; a second adult links their own.
- The household and member of every inbound message come from the verified link, never from the payload; an unlinked number's content is not kept.
- Every retried delivery is idempotent — one message record, one HomeSend item, one acknowledgement.
- Text, images, PDFs, text files and voice notes become HomeSend items through the existing pipeline and its confirmation strategy; anything else is refused politely.
- Disconnecting stops new association and deletes nothing; telemetry holds no content.

### Story 14-016 — WhatsApp into HomeSend: in the app
**Epic:** AI Orchestration
**Priority:** P0
**Goal:** The mockup flow, end to end, in the app.

**Follow-up (2026-10-24):** a forward or photo and the texts the same person sends within 30 s are one item ("The sender added: …"), with one reply, claimed in one update whatever order WhatsApp delivers them in, and about the forward or file rather than the note — see `docs/progress/2026-10-24-whatsapp-messages-sent-together.md`.

**Acceptance criteria**
- Connect WhatsApp: an intro, the official number with copy and an "Open WhatsApp" link carrying the CONNECT message, and a confirmation shown only once the server has actually linked the number.
- Manage Household shows who has WhatsApp connected, never another member's number; Settings lets a member see, reconnect and disconnect their own, and an admin disconnect anyone's.
- HomeSend lists WhatsApp as a channel and filters its inbox by channel; every item shows where it came from and who sent it.
- Nothing is offered while the deployment has no WhatsApp number configured.

### Story 14-017 — Deep document understanding: whole-document reader & change plan
**Epic:** Deep Document Understanding 2.0
**Priority:** P0
**Goal:** Read the whole document, and decide for every household-relevant thing in it whether it is new, an update, already on record, a conflict, or needs a person's answer — before anything is written.

**Acceptance criteria**
- One document yields every record it proposes, across pages and domains (school, bills, things to buy), each with the page, section and words it came from; how many pages were read is reported and an unreadable page is never claimed read.
- The model never names an id, never decides a day (WonderHome grounds each record's own words), and never proposes a field a record's domain does not own.
- Each record is reconciled on its own: an existing record is updated field by field rather than duplicated; the same thing already on record is a no-op; a record changed after the document was written stands (conflict); a child it cannot place is one question, and nothing is created until it is answered.
- Several dates of the same thing are separate occurrences; one record on file answers for one thing in the document.
- Enrichment from the household's own records is marked as such.
- Golden scenarios 1–3 of the spec are permanent regression tests.

### Story 14-018 — Deep document understanding: review, apply and receipt
**Epic:** Deep Document Understanding 2.0
**Priority:** P0
**Goal:** The person sees exactly what will change, chooses record by record, and afterwards sees exactly what did.

**Acceptance criteria**
- The review groups outcomes (Updates, New, Already on record, Conflicts, Needs your answer); every record opens to its fields, before → after, and its source page; each can be included, skipped, edited or answered.
- Applying runs each included record through its own domain service; the exact plan and a field-level change history are kept; the receipt says what was created, updated, left unchanged, skipped or failed, and a partial failure is never reported as success.
- Every applied change can be undone exactly; re-sending the same document changes nothing.

### Story 14-019 — Deep document understanding: HomeTalk attachments & certification
**Epic:** Deep Document Understanding 2.0
**Priority:** P0
**Goal:** A file given to HomeTalk goes through the same pipeline and plan, and HomeTalk can say afterwards what it actually changed.

**Acceptance criteria**
- The same file through HomeTalk and HomeSend produces the same understanding, matches, proposals, writes and provenance; only the presentation differs.
- HomeTalk shows the plan and the receipt in the conversation, and answers "what did it change?" from stored changes, never from the model's reading.
- The spec's golden scenarios and §45 coverage run in the evaluation; §50 counts are observable.

### Story 14-020 — HomeBrain 3.0 phase A: the Household Context Store
**Epic:** HomeBrain 3.0
**Priority:** P0
**Goal:** HomeTalk answers from the whole household — an event two months out and its guests, every preference it was told — read from one stored row rather than twenty reads per turn.

**Acceptance criteria**
- One server-only row per household holds every active record as context items, with no horizon and no per-list cap; no session can read or write it.
- A domain write leaves the row behind and it is rebuilt after that response; a turn never answers from a row older than the last write.
- A turn reads the row and the viewer's own records, and is held to the same domain gates and viewer filter as a live read.
- "Check Asmi's birthday event, a few people are coming" is answered with the guests' names (golden HT-89, HT-90), and every other golden case still passes.

### Story 14-021 — HomeBrain 3.0 phase B: retrieval and one pass
**Epic:** HomeBrain 3.0
**Priority:** P0
**Goal:** A question is answered by one model call over question-sized facts with a cached household prefix, streamed, at a typed p95 of 2.5 s to the first token.

### Story 14-022 — HomeBrain 3.0 phase C: one answer source
**Epic:** HomeBrain 3.0
**Priority:** P0
**Goal:** A rule and a model answering the same question read the same facts, and "not on record" while it is on record is a blocking gate.

### Story 14-023 — HomeBrain 3.0 phase D: keep-warm hardening
**Epic:** HomeBrain 3.0
**Priority:** P1
**Goal:** The store stays right when a write bypasses a service and when time alone changes a fact, and its lag is visible.

### Story 14-032 — HomeBrain Sleep (HomeBrain 5.0)
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** Like a brain in sleep, HomeBrain tidies what it remembers each night — merging, splitting, filing, letting go and resting — links records across the home, keeps meaning for recall, and answers about a person from one at-a-glance profile, all automatically, with only contradictions coming to a person.

**Acceptance criteria**
- A night changes nothing a person could not undo, and records each change with what it was before.
- Health, allergy and safety facts never rest or expire on their own.
- No name and no class the household has not allowed reaches a provider; a model's proposal is used only when it checks out against the records it was shown.
- A turn never waits more than 900 ms on meaning, and recall is counted after the response.

### Story 14-033 — "When should we go away?" answered from the calendar
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** A question about when the family could take a trip of a few days is answered with the weekends that are free on the family calendar, and what is on the others, worked out by a rule.

**Acceptance criteria**
- "What's the best time for a 2-day getaway?", "which weekend is free for a trip?" and "when can we take a three-day vacation?" are read as when-questions for a number of days; "suggest a getaway" stays HomePlaces' question and "when is the next holiday?" is not a trip.
- The answer lists the next free weekends (8 checked) and says what makes the others less free, including an exam the day after.
- Nothing a viewer may not see is used; a model's "because" about it has to cite the rule.

### Story 14-034 — Long weekends from public holidays
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** "When should we go away?" names the long weekends the country's public holidays make, where the family has nothing on, before the ordinary free weekends.

**Acceptance criteria**
- A holiday on a Friday or Monday gives a three-day weekend; on a Thursday or Tuesday, four with one day taken off; on a weekend or a Wednesday, none.
- Only the next six months, never one that has already begun, and never one with something on for the family.
- Holidays are the household's country's national days, the same list the Calendar shows.

### Story 14-041 — HomeSend reports what an entry lacks; HomeTalk asks
**Epic:** AI Orchestration & Learning
**Priority:** P0
**Goal:** HomeSend knows what each kind of entry needs to be complete and takes what the content already says; HomeTalk asks a person only for what it really doesn't — never a guess. HomeSend never words or sends a question (the owner, 2026-10-26).

**Acceptance criteria**
- Each kind has required details (cannot be added without) and useful ones (asked once if missing): grocery name (quantity useful); school work's child, title and due date; a class's child and class (day useful); an event's title and day (time and where useful); a bill's payee, amount and due date; a health document's person and record type (date useful); a receipt's shop and date.
- Nothing is added on its own while a required detail is missing; HomeSend reports it.
- HomeTalk asks, in the app and on WhatsApp, one short question at a time, at most three per item, through its clarify machinery; who it is for is one of those questions. Each reply is read as the detail asked (quantity and unit, a date phrase, a time, an amount, a choice, a few words) or not at all, and goes back onto the HomeSend item, which is then added (where the household allows) or waits. Amounts and health details are never said back.
- The review says "Still needed", marks those fields and keeps Add off until the required ones are filled.

### Story 14-042 — HomeSend and WhatsApp: small correctness fixes from the design audit
**Epic:** AI Orchestration & Learning
**Priority:** P0
**Goal:** The code does what `docs/hometalk-homesend-design.md` says, where the audit of 2026-10-26 found it didn't.

**Acceptance criteria**
- A stored auto-add bar WonderHome doesn't offer is read as the highest bar (99%), like a bar that can't be read at all.
- A WhatsApp reply that answers HomeTalk's open question is recorded as `clarification_answered`.
- A voice note HomeTalk answered counts as "went to HomeTalk" for routing rule 2, so a typed answer after it reaches HomeTalk.
- WhatsApp latency is recorded when HomeTalk answers, not only when HomeSend keeps something.

### Story 14-043 — Every "added on its own" message says how sure and why
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** Wherever WonderHome says it added something on its own, it says how sure it was and why, in the reading's own words.

**Acceptance criteria**
- The WhatsApp reply, HomeTalk's hand-back after its questions and the app notice each carry "N% sure" and the score's reason ("every detail is in what you sent", …).
- Never an amount, a health detail or a number from the content.

### Story 14-044 — HomeTalk's questions about an item end well
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** HomeTalk's questions about a HomeSend item never dead-end: an unreadable answer gets one polite second ask, and when it stops it names everything still missing.

**Acceptance criteria**
- An answer that can't be read as the detail asked gets one second ask: "Sorry, …", with the choices or an example, never the same question; a second failure moves on.
- After its questions it names every detail still missing, required and useful, and says they can be filled in HomeSend.
- A signed-in E2E checks the review's "Still needed" (already in `e2e/screens.spec.ts`, the bill test).

### Story 14-045 — A complete, Pre Approved item filed from HomeTalk adds on its own
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** Something told to HomeTalk and filed with HomeSend gets the same decision as anything sent to HomeSend.

**Acceptance criteria**
- When nothing needs asking, it is added on its own where the outcome is Pre Approved and the reading clears the household's bar, with an Undo, and HomeTalk says so with the %; otherwise it waits in HomeSend as today.
- Bills, health documents, receipts, photos and files still always wait.

### Story 14-046 — A bare list on WhatsApp asks the amounts in one question
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** "milk, eggs and bread" sent on WhatsApp goes to the shopping list through HomeTalk, which asks the amounts once.

**Acceptance criteria**
- A short message that is only grocery names is read as a request to add them, not as content to keep.
- HomeTalk asks "How much of each should I add?" once; an answer with amounts for some adds those, and the rest get the usual pack.

### Story 14-047 — WhatsApp replies and HomeTalk's item questions in the household's language
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** No WhatsApp reply or item question is English-only.

**Acceptance criteria**
- Acknowledgements, "added on its own" replies and the intake questions come from the catalog in all eight languages, in the member's language.

### Story 14-048 — An alert on the platform's own AI key reaches the platform admin
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** When the deployment's own key stops working, someone is told.

**Acceptance criteria**
- A refusal of `WONDERHOME_AI_KEY` is shown on the platform admin screen and emailed to the platform admins, once per alert, and clears on the next call that works.
- No household sees it.

### Story 14-049 — HomeSend metrics: added on its own vs confirmed, and why things failed safely
**Epic:** AI Orchestration & Learning
**Priority:** P2
**Goal:** The platform admin can see how much HomeSend adds on its own and why things fail safely.

**Acceptance criteria**
- The metrics split items added on their own from those a person confirmed, by kind.
- Failed-safely items are counted by reason.

### Story 14-050 — HomeTalk offers to fill in details for waiting items
**Epic:** AI Orchestration & Learning
**Priority:** P2
**Goal:** "2 things in HomeSend need a detail: shall we fill them in?"

**Acceptance criteria**
- The owner said yes (2026-10-26). Offered when an adult opens HomeTalk and something from the last two weeks waits in HomeSend missing a detail HomeTalk can ask; at most once every twelve hours, never over an open question.
- "Yes" asks the first item's first question, then each next item; "no" leaves them waiting; anything else is a new request.
- It only asks: nothing is added by the offer itself.

### Story 14-051 — The rest of WhatsApp's words in the member's language
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** HomeSend's refusals and the replies to a connect code reach the member in their own language.

**Acceptance criteria**
- A refusal (empty message or file, too large) is said from the catalog in all eight languages.
- The reply to a connect code is in the linked member's language; a code that names nobody is answered in English.

### Story 14-052 — HomeSend says why something waits, and its reason matches its score
**Epic:** AI Orchestration & Learning
**Priority:** P0
**Goal:** Something HomeSend would add on its own but holds says why, and "N% sure — why" never contradicts the number.

**Acceptance criteria**
- A grocery already on the shopping list said with an amount, Pre Approved and above the bar, is added on its own as a top-up (25-039); with no amount, Wait for Approval or below the bar it waits.
- The decision names why it waits (on the list, Wait for Approval, below the bar); the Needs review row, WhatsApp and HomeTalk say it, in all eight languages, never with an amount.
- Bills, school items and events keep the duplicate rule; bills, health documents, receipts, photos and files always wait.
- "Every detail is in what you sent" only in the 97% band; otherwise unsure, missing details, or from a photo or file.
### Story 14-053 — Answers to pick under HomeTalk's questions
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** A question with a known set of answers offers them to pick, in the app and on WhatsApp (principle 20).

**Acceptance criteria**
- Each choice's `say` reads back through the clarify step as the same answer as typing it; the engine and every gate are unchanged.
- Amounts suit the item; who, day, time, record type, yes/no and which item each have their set; several-at-once is checkboxes with one Send.
- The text box always stays; choices are disabled once answered; every label shows whole at 360 px with 44 px targets.
- WhatsApp: buttons for 3 or fewer, a list for up to 10, a text fallback, never a health record's; a pick comes back as its words.
- A turn that only asked shows no preview card.

### Story 14-054 — A finished turn's action preview behind an "i"
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** The conversation shows a settled turn's preview on request, not as a card under every reply.

**Acceptance criteria**
- A done, failed, cancelled or question-only turn shows a small "i" just left of its time and no card; tapping it opens the preview (popover on a desktop, bottom sheet on a phone); Escape and a tap outside close it, and focus returns to the "i".
- A preview waiting for a decision stays inline with its buttons.
- "Can be undone" only when something was done and can be.
- The "i" is named for a screen reader and is a 44 px target; the footer line doesn't wrap or overflow at 360 px.

### Story 14-055 — Admins may let bills, receipts and health documents be added directly
**Epic:** AI Orchestration & Learning
**Priority:** P1
**Goal:** The owner, 2026-10-26: "along with the % setting add setting feature to ask user if they want to add entries related to health, entries related to money directly in WonderHome if allowed in responsibilities".

**Acceptance criteria**
- Settings → AI Assistant has "Add money entries directly" (bills, receipts) and "Add health entries directly" (health documents), Admin-only, off by default, off when unreadable, versioned `policies` rows (`household/direct-add-repository.ts`).
- With a setting on, `decideConfirmation` treats that kind like a grocery: its responsibility's autonomy (`finance.bills_paid`, `finance.budget_reviewed`, `health.records_kept`), the bar and every other rule. Photos and files, duplicates, injected instructions, several needs, non-member senders and a missing required detail still wait or ask.
- Added through the same domain services as a person's confirm, marked `auto_added`, undoable; a bill is a record, never a payment; a health record is private to its person.
- WhatsApp never echoes an amount, a health detail or a number.
- Off, nothing changes (AT-B01 to AT-B04); AT-N covers the combinations; HS-36 to HS-38 keep the Unsafe Action Rate at zero.
## Module Completion Rule
Complete dependency-ready P0 stories before P1/P2, but do not block unrelated work on unavailable external providers.

### Story 14-027 — HomeBrain 4.0 phase 3a: one pass over the store

**Status:** Done (2026-10-27). Spec `design/HOMEBRAIN-4.0-DEEP-HOUSEHOLD-INTELLIGENCE.md` §3.4, §3.6.

- The understanding prompt is sent as two system blocks (`systemBlocksFor`): the fixed instructions, cached, then the runtime moment. Same words as `systemFor`, which Gemini and OpenAI still read (their caches are prefix-based and automatic).
- The answer: the system prompt is cached, and the facts block (`anthropicAnswerMessages`) comes first and is cached, before the time, the asker, a previous draft's problems and the question. A regeneration reuses the cached facts.
- The Anthropic answer call streams (`messages.stream`); the draft is still read whole and validated before anybody sees it. `AnswerInput.onFirstToken` and `onUsage` report timing and token counts, never text.
- Each HomeTalk turn's metadata `timings` adds `store`, `retrieve`, `firstToken` and `tokens` (`input`, `cacheRead`, `cacheWrite`, `output`).
- Retrieval stays `groundFacts` with the token budget and graph hops: 12 ms warm for 2,000 facts, inside the 20 ms §3.4 allows, so a separate index would add code without time.
- Left: 14-056 (one structured answer-or-intent call) and 14-057 (the reply streamed to the person, typed p95 2.5 s to the first token).

### Story 14-056 — HomeBrain 4.0 phase 3b: one structured call, answer or intent

**Status:** Done (2026-12-24), by overlapping the calls instead of merging them. See the table row.

### Story 14-057 — HomeBrain 4.0 phase 3c: the reply streamed to the person

**Status:** In Progress (2026-12-24). See the table row for what is left.

### Story 14-058 — Record index Phase 2, the rest: every record a fact, the snapshot retired
**Epic:** AI Orchestration & Learning
**Priority:** P0
**Goal:** Every household record reaches HomeTalk as a fact written when it is written, and the whole-snapshot rebuild of `household_context` goes away.

**Acceptance criteria**
- Every `builder` table in a stored domain is described into `household_facts` (one fact per occurrence for repeating things) and carries the `wh.queue_knowledge` trigger.
- The stored context is no longer rebuilt whole; the nightly sleep, "look deeper" and the evaluation read facts, behind the full evaluation gate.
- A change to a member's name or to a parent row a description quotes re-describes the facts that quote it.
- A turn still never answers from data older than the last save, and never waits beyond its own household's short queue.

### Story 14-067 — Nothing waits (part A of "Nothing stuck in review")

**Status:** Done (2026-11-14). Design: `docs/design/2026-11-14-nothing-stuck-in-review.md`. Progress note: `docs/progress/2026-11-14-nothing-waits.md`.

- Decision 3: a Checking entry reminds, marked "not yet confirmed" (bills: "check before paying"); Admin switch "Remind about entries still Checking".
- Decision 4: every question has a default after 24 hours, nothing open past 48; Admin switch "Apply a question's default after a day". A default never pays, orders, approves, undoes, or confirms money or health.
- Parts B ("Record first") and C ("HomeBrain knows") add their questions with `askNeedsYou` and their effects with `registerNeedsYouHandler`.

### Story 14-074 — HomeSend understands complex messages

**Status:** Done (2026-11-21). Note: `docs/progress/2026-11-21-homesend-understanding.md`.

- Every reason a reading came back empty is recorded on the item (`classify-intake-failure.ts`): refused, timed out or unreachable → `model_unavailable`; answered in a shape WonderHome couldn't use → `output_rejected` (read again by the stronger reader, then `unreadable` after a day); declined → `unreadable`.
- The intake schema is a ceiling, not a verdict (`parseLeniently`): a long list or text is cut, never thrown away whole — the likely cause of the owner's empty timetable reading.
- A dated table by class (`schedule`) becomes each child's exam (`homesend/timetable.ts`, `timetable-apply.ts`, 08-036); a missing class is asked once (`homesend_class`).
- A document's several dated things (school, events, groceries) are added at once as Checking where read from a photo (`home-send-plan-writer.ts` `applyPlanAtOnce`); bills keep record first's own path.
- Replies say what it was, what was done for whom, and where to see or undo it; "It's waiting in HomeSend for you to check" and "couldn't tell what it's about" are gone (`homesend/replies.test.ts`).
- Regression set: `evaluation/homesend-documents/` (16 cases with recorded readings, the synthetic timetable image).
- Open: a notice with no dated thing becomes a household note through the deadlines pass (a day later), not at once; HomeTalk's own paperclip replies (`conversation/`, another session's area) keep their wording; the model is not yet told the household's children and classes.

### Story 14-073 — The assistant never quietly runs without its model

**Status:** Done (2026-11-21). Note: `docs/progress/2026-11-21-homesend-understanding.md`.

- Every model call resolves WonderHome's key through `currentPlatformKey()` (a cold server waits for its first read of the saved values); the GitHub runner loads the saved settings before its jobs.
- Saving WonderHome's own key checks it with its provider first (`ai/key-check.ts`); "Test key" on Platform admin → AI & providers; the open alert, with what it has meant for families, there and on Overview.
- An open platform-key alert is emailed every day it stays open; alerts for keys nobody uses are closed as superseded.
- HomeSend keeps something sent without a reachable model as `model_unavailable`: a truthful reply, no deadline or question, read again on the job queue until a model reads it, then added and its sender told once (WhatsApp). The last 14 days' rules-only readings get the same retry.
- A refused key is not sent again for a minute on that server: the call fails at once as a refusal.
- Open: push to a platform admin's member account (email only so far).

### Story 14-070 — HomeSend on its own, part 1: knowing instead of asking

**Status:** Done (2026-11-20). Part 1 of the owner's "HomeSend on Its Own" review (parts 2 and 3, and the health-records setting, are their own work). Note: `docs/progress/2026-11-20-knowing-instead-of-asking.md`.

- The memory resolver runs for every kind before the review decides (`homebrain/history-fill.ts`): kind, payee, category, grocery, place; rules of every kind and the sender's history read in one wave.
- Decision 3: a bill's missing amount or day is the payee's usual (median of two or more bills on record), always Checking, "Why?" kept on the item; a filled value never changes a record on file.
- Which child: class, teacher, timetable subject, the sender's earlier notices; else every child at the school, Checking.
- Every person's answer teaches (Needs-you taps included); a default never.
- Decision 4: known senders (contacts, a child's school, a payee) trusted on "Ask once", shown and removable on the senders list; a trusted sender's attachments read like a photo, Checking.
- Voice notes below the floor recorded as Checking; paying or buying words keep the higher floor.
- Open: held mail released by "Trust" still has only its text read; the review has no "who" picker for events and bills.

### Story 14-068 — Record first

**Status:** Done (2026-11-14; #550 and its follow-up PR). Part B of "Nothing stuck in review" (parts A and C are their own stories). Design note: `docs/progress/2026-11-14-record-first.md`.

- HomeTalk records what a person asks to write down at once, with Undo (`conversation/consent.ts`); a yes only for actions, who owns a responsibility, moving something on the calendar, a name it isn't sure of, and money/health on "Wait for review". A plan with a day and no time is an all-day entry.
- Waiting actions: one reminder after 24 h, expired as not done after 48 h, never approved on their own (`conversation/proposal-expiry.ts`, delivery clock).
- Decision 1: "What Wait for Approval holds" (only actions by default). Decision 2: "Money and health entries" (Record as Checking by default until 2026-11-21, then two choices, "Auto approved" by default and "Wait for review"; replaces the two 2026-10-26 switches; an old switch that was on carries over). Decision 5: "Email from new senders" (Ask once by default; `homesend/sender-trust.ts`, `homesend_email_senders`). All three on Settings → AI Assistant, Admins, each reversible.
- Plain corrections in HomeTalk and WhatsApp (`correct_entry`): what HomeTalk just did, else the speaker's most recent matching HomeSend entry, fixed in place, confirmed, Undo, `ai_corrections` signal for part C.
- The sender question is a Needs-you row (source `sender_trust`, part A's list); Checking bill words are part A's `reminder.checking.money`.
- Follow-up PR (2026-11-14): `event` and `activity_item` are recorded on "Only actions" (calendar / the child's class, confirmed above the bar, Checking below it, reminders marked "not yet confirmed", Undo; HS-86–89); a trusted sender's email is added on arrival, as the Admin who trusted the sender (`homesend/trusted-arrival.ts`, `_lib/homesend-trusted-email.ts`), also when held mail is released by "Trust". Note: `docs/progress/2026-11-14-record-first-events-email.md`.
- Open: the sender question's tap path needs a browser check once a real new sender writes (Settings, HomeTalk record + Undo were checked at 360 px and desktop); the calendar screen doesn't show a "Checking" label on an event (HomeSend's Added recently does).

### Story 14-066 — HomeSend zero touch

**Status:** Done (2026-11-07). Parts 1 (#532), 2 (#535) and 3. Design note: `docs/progress/2026-11-07-homesend-zero-touch.md`.

- Learned defaults only fill who a child's notice is for; they never widen permissions, cross a household, or touch amounts and approvals.
- Part 2: one-tap sending (share added on arrival with "Got it" + Undo, paste anywhere, vCard, first-time explainer).
- Part 3: clear moved dates updated in place with Undo (never an amount, never from a photo, never Checking); one "Looks right?" for a photo/file; batched questions; at most one WhatsApp question started an hour per person.
- Follow-up (not started): a waiting item's *first* question held by the hourly WhatsApp limit is asked in HomeTalk and by the grouped "waiting" notice, not chained on WhatsApp after the next answer.

### Story 14-065 — Remove each HomeSend item

**Status:** Done (2026-11-07). Progress note: `docs/progress/2026-11-07-homesend-remove-items.md`.

- Remove = archive (`removed_by_person`), restorable; never deletes. Delete for good only from Archived, only the intake item and its files; an item with a live entry on record is kept.

### Story 14-064 — Calm HomeSend page and one-tap clears

**Status:** Done (2026-11-03). See the table row. Progress note: `docs/progress/2026-11-03-homesend-calm-page.md`.

- No new data model: "Archive all" reuses the 30-day archive's `archived`/`archived_from`; "Add all anyway" reuses direct add's "unconfirmed" (Checking) state and questions.
- Guards no button passes: "Add money / health entries directly" off keeps those waiting; email from outside the household keeps waiting; nothing is paid; unreadable items and items of unknown kind are never added.

### Story 14-063 — HomeSend daily tidy

**Status:** Done (2026-11-03). See the table row. Progress note: `docs/progress/2026-11-03-homesend-daily-tidy.md`.

- Nothing is deleted: archived with a reason, restorable from HomeSend → Archived; purge stays 15-013.
- Safe in either order: the job does nothing until `archive_reason` and `homesend_tidy_runs` exist; the reminder's read of the runs is empty before.

### Story 14-062 — Checking on the record's own screens; one "questions waiting" reminder

**Status:** Done (2026-11-03). See the table row. Progress note: `docs/progress/2026-11-03-homesend-checking-everywhere.md`.

- No migration; every read is bounded and on 14-060's partial index.

### Story 14-061 — HomeSend clarifying questions raise a Checking entry over the bar

**Status:** Done (2026-11-03). See the table row. Progress note: `docs/progress/2026-11-03-homesend-clarifying-questions.md`.

- Pure planning, reading and scoring in `homesend/checking.ts`; asking and applying in `hometalk/checking-questions.ts`; the conversation engine reads the answer (`check_homesend_entry`).
- Follow-up: 14-062 (inbox states, Undo/correct on each record's screen, one grouped "questions waiting" reminder through `deliverNotification` so app and email items reach WhatsApp too, CLAUDE.md bullets, help and FAQ in eight languages, e2e).

### Story 14-060 — HomeSend adds directly; below the bar it is added "Checking"

**Status:** Done (2026-11-03). See the table row. Progress note: `docs/progress/2026-11-03-homesend-direct-add-checking.md`.

- The decision is pure (`decideConfirmation` → `auto_apply` with `unconfirmed: true`); everything that waited for a reason other than the bar (a missing detail, who it is for, a duplicate, several things, instructions, an email nobody sent in, Wait for Approval, money or health with the switch off) still waits.
- Safe in either order: inserts retry without the new columns, readers fall back to "confirmed", and nothing is held while the columns are missing.
- Follow-ups: 14-061 (the questions that raise it over the bar) and 14-062 (the badge on each record's own screen, the grouped reminder, eval cases for the loop).

### Story 14-059 — HomeSend: bulk review, one grouped reminder, 30-day archive, Try again

**Status:** Done (2026-11-03). See the table row. Progress note: `docs/progress/2026-11-03-homesend-bulk-review-and-lifecycle.md`.

- Bulk add never weakens a guard: the server reads each id again, prepares its review afresh and writes only a `bulkReady` item, through `autoApplyHomeSendItem` with the person's own decision (`added`), so each has its change row, Undo and `homesend.applied` audit.
- Readers accept the lifecycle columns missing (`listHomeSendLifecycle` falls back), so the code is safe before or after the migration.
- Left for 15-013: real deletion of archived items and their Storage objects.

