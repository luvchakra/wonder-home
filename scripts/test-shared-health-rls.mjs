#!/usr/bin/env node
/**
 * "The whole household" shares when someone is unavailable, never the details
 * (20261224150000). One adult shares one of everything that way; an Admin of
 * the same home, who is neither their guardian nor chosen by them, then looks
 * on every path the database offers: each table, the report's file, what the
 * report says, the full download, HomeSend's trail and the activity list.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { asProfile, deniedForUpdate, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_shared_health_test";
const options = { database: DB };

const HEAD = "11111111-1111-4111-8111-111111111111";
const PARTNER = "22222222-2222-4222-8222-222222222222";
const OUTSIDER = "33333333-3333-4333-8333-333333333333";
/** In every free-text column, so any path that leaks one is caught by the same search. */
const SECRET = "SECRET-DETAIL";
const TABLES = [
  "health_appointments", "health_issues", "health_checkups", "health_records", "health_vitals",
  "health_measurement_routines", "health_fitness_goals", "health_fitness_sessions",
];
const WINDOW = "now(), now() + interval '30 days'";

let household = "";
let headMember = "";
let partnerMember = "";
let childMember = "";
let appointment = "";
let record = "";
let reportPath = "";

const visible = (who, sql) => asProfile(who, sql, options);

before(() => {
  buildTestDatabase(DB);
  psql(
    `insert into auth.users (id, email) values
       ('${HEAD}', 'head@example.test'), ('${PARTNER}', 'partner@example.test'), ('${OUTSIDER}', 'outsider@example.test');`,
    options,
  );
  [household, headMember] = visible(HEAD, `select household_id || ' ' || member_id from wh.create_household('Test Home', 'Head');`).split(" ");
  psql(`insert into public.profiles (id, display_name) values ('${PARTNER}', 'Partner');`, options);
  partnerMember = psql(
    `insert into public.household_members (household_id, profile_id, member_type, display_name) values ('${household}', '${PARTNER}', 'adult', 'Partner') returning id;`,
    options,
  );
  psql(`insert into public.household_roles (household_id, member_id, role) values ('${household}', '${partnerMember}', 'adult');`, options);
  childMember = psql(`insert into public.household_members (household_id, member_type, display_name) values ('${household}', 'child', 'Kiddo') returning id;`, options);
  psql(`insert into public.member_guardians (household_id, child_member_id, guardian_member_id) values ('${household}', '${childMember}', '${headMember}');`, options);
  visible(OUTSIDER, `select wh.create_household('Other Home', 'Outsider');`);

  const who = `'${household}', '${partnerMember}', '${partnerMember}', 'household_operational', '${SECRET}'`;
  const columns = "household_id, member_id, created_by_member_id, privacy_scope, notes";
  const add = (table, more, values) => visible(PARTNER, `insert into public.${table} (${columns}, ${more}) values (${who}, ${values}) returning id;`);
  reportPath = `${household}/shared-report.pdf`;
  appointment = add("health_appointments", "appointment_type, status, starts_at, ends_at, provider, facility, location", `'mental_wellness', 'confirmed', now() + interval '2 days', now() + interval '2 days 1 hour', '${SECRET}', '${SECRET}', '${SECRET}'`);
  add("health_issues", "label, description", `'${SECRET}', '${SECRET}'`);
  add("health_checkups", "label, checkup_type, next_due_on", `'${SECRET}', 'screening', current_date - 1`);
  record = add("health_records", "label, record_type, file_path", `'${SECRET}', 'lab_result', '${reportPath}'`);
  add("health_vitals", "vital_type, custom_label, value, unit", `'custom', '${SECRET}', 7, 'x'`);
  add("health_measurement_routines", "vital_type, custom_label, cadence_days, next_due_on", `'custom', '${SECRET}', 7, current_date`);
  add("health_fitness_goals", "activity_type, custom_label, target_count, frequency_period", `'other', '${SECRET}', 3, 'week'`);
  add("health_fitness_sessions", "activity_type, custom_label, duration_minutes", `'other', '${SECRET}', 30`);
  visible(
    PARTNER,
    `insert into public.health_record_readings (household_id, record_id, file_path, findings, provider, model, created_by_member_id)
     values ('${household}', '${record}', '${reportPath}', '[{"name":"${SECRET}"}]'::jsonb, 'anthropic', 'test', '${partnerMember}');`,
  );
});

after(() => {
  psql(`drop database if exists ${DB}`, { database: "postgres" });
});

for (const table of [...TABLES, "health_record_readings"]) {
  test(`${table}: shared with the whole household, another member reads nothing and its person still reads it`, () => {
    assert.equal(visible(PARTNER, `select count(*) from public.${table};`), "1");
    assert.equal(visible(HEAD, `select count(*) from public.${table};`), "0", "an Admin read another adult's shared details");
    assert.equal(visible(OUTSIDER, `select count(*) from public.${table};`), "0");
  });

  test(`${table}: the full download carries none of it for another member`, () => {
    const rows = visible(HEAD, `select public.household_export_rows('${household}', '${table}', 0, 1000)::text;`);
    assert.equal(rows, "[]");
    assert.match(visible(PARTNER, `select public.household_export_rows('${household}', '${table}', 0, 1000)::text;`), new RegExp(SECRET));
  });
}

test("the report's own file opens for its person only", () => {
  psql(`insert into storage.objects (bucket_id, name) values ('health-records', '${reportPath}');`, options);
  const count = `select count(*) from storage.objects where bucket_id = 'health-records';`;
  assert.equal(visible(PARTNER, count), "1");
  assert.equal(visible(HEAD, count), "0", "another member could open the report");
});

test("everyone in the household learns when the person is unavailable, and only that", () => {
  assert.equal(visible(HEAD, `select id || ' ' || member_id from public.shared_health_busy('${household}', ${WINDOW});`), `${appointment} ${partnerMember}`);
  assert.equal(
    visible(HEAD, `select extract(epoch from busy_to - busy_from)::int from public.shared_health_busy('${household}', ${WINDOW});`),
    "3600",
  );
  assert.equal(
    psql(
      `select string_agg(name, ',' order by ord) from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
         unnest(p.proargnames, p.proargmodes) with ordinality as a(name, mode, ord)
       where n.nspname = 'public' and p.proname = 'shared_health_busy' and a.mode = 't';`,
      options,
    ),
    "id,member_id,busy_from,busy_to,family_event_id",
  );
  assert.doesNotMatch(visible(HEAD, `select row_to_json(b)::text from public.shared_health_busy('${household}', ${WINDOW}) b;`), /SECRET|mental/);
});

test("unavailable times stop at the household's door, and at the person's own choice", () => {
  assert.equal(visible(OUTSIDER, `select count(*) from public.shared_health_busy('${household}', ${WINDOW});`), "0");
  assert.throws(() => psql(`set role anon; select count(*) from public.shared_health_busy('${household}', ${WINDOW});`, options));
  // Their own is read in full from the table, so it is not repeated here.
  assert.equal(visible(PARTNER, `select count(*) from public.shared_health_busy('${household}', ${WINDOW});`), "0");
  visible(
    PARTNER,
    `insert into public.health_appointments (household_id, member_id, created_by_member_id, appointment_type, starts_at, privacy_scope)
     values ('${household}', '${partnerMember}', '${partnerMember}', 'doctor', now() + interval '3 days', 'private'),
            ('${household}', '${partnerMember}', '${partnerMember}', 'doctor', now() + interval '4 days', 'selected_family');`,
  );
  assert.equal(visible(HEAD, `select count(*) from public.shared_health_busy('${household}', ${WINDOW});`), "1", "a private or chosen-people appointment was announced");
});

test("a guardian still reads and changes everything of their child's, whatever the choice", () => {
  for (const scope of ["private", "household_operational"]) {
    const id = visible(
      HEAD,
      `insert into public.health_issues (household_id, member_id, label, privacy_scope, created_by_member_id)
       values ('${household}', '${childMember}', 'Child issue', '${scope}', '${headMember}') returning id;`,
    );
    assert.equal(visible(HEAD, `select id from public.health_issues where id = '${id}';`), id);
    assert.equal(visible(PARTNER, `select count(*) from public.health_issues where id = '${id}';`), "0");
    assert.ok(!deniedForUpdate(HEAD, `update public.health_issues set status = 'active' where id = '${id}';`, `select status from public.health_issues where id = '${id}';`, "mentioned", options));
  }
});

test("the person can still change who sees it, and People I choose still see the details", () => {
  visible(PARTNER, `update public.health_records set privacy_scope = 'selected_family' where id = '${record}';`);
  assert.equal(visible(HEAD, `select count(*) from public.health_records where id = '${record}';`), "0");
  visible(
    PARTNER,
    `insert into public.health_consents (household_id, subject_member_id, viewer_member_id, granted_by_member_id)
     values ('${household}', '${partnerMember}', '${headMember}', '${partnerMember}');`,
  );
  assert.equal(visible(HEAD, `select label from public.health_records where id = '${record}';`), SECRET);
  assert.equal(visible(HEAD, `select count(*) from public.health_record_readings where record_id = '${record}';`), "1");
  // Back to the whole household: being on the list does not open it.
  visible(PARTNER, `update public.health_records set privacy_scope = 'household_operational' where id = '${record}';`);
  assert.equal(visible(HEAD, `select count(*) from public.health_records where id = '${record}';`), "0");
});

test("HomeSend's trail of a health document is its sender's: the row, the original file, the title it remembers", () => {
  const path = `${household}/sent-in.pdf`;
  const item = visible(
    PARTNER,
    `insert into public.home_send_items (household_id, created_by_member_id, source, file_path, classified_kind, status)
     values ('${household}', '${partnerMember}', 'manual_upload', '${path}', 'health_document', 'classified') returning id;`,
  );
  const billPath = `${household}/bill.pdf`;
  visible(
    PARTNER,
    `insert into public.home_send_items (household_id, created_by_member_id, source, file_path, classified_kind, status)
     values ('${household}', '${partnerMember}', 'manual_upload', '${billPath}', 'bill', 'classified');`,
  );
  psql(`insert into storage.objects (bucket_id, name) values ('home-send', '${path}'), ('home-send', '${billPath}');`, options);
  visible(
    PARTNER,
    `insert into public.homesend_changes (household_id, intake_id, domain, entity_id, created_by_member_id, change_type, previous)
     values ('${household}', '${item}', 'health_document', '${record}', '${partnerMember}', 'updated', '{"label":"${SECRET}"}'::jsonb);`,
  );
  visible(
    PARTNER,
    `insert into public.homesend_decision_memories (household_id, intake_id, sender_member_id, title, nearest_kind, source)
     values ('${household}', '${item}', '${partnerMember}', '${SECRET}', 'health_record', 'model');`,
  );
  const files = `select string_agg(name, ',' order by name) from storage.objects where bucket_id = 'home-send';`;
  assert.equal(visible(PARTNER, files), `${billPath},${path}`);
  assert.equal(visible(HEAD, files), billPath, "another member could open the health document as it was sent, or lost the bill's");
  for (const table of ["homesend_changes", "homesend_decision_memories"]) {
    assert.equal(visible(PARTNER, `select count(*) from public.${table};`), "1");
    assert.equal(visible(HEAD, `select count(*) from public.${table};`), "0", `${table} told another member`);
  }
});

test("the activity list shows an Admin their own health entries and everyone's other entries, not others' health", () => {
  psql(
    `insert into public.audit_events (household_id, actor_member_id, event_type, metadata) values
       ('${household}', '${partnerMember}', 'health.appointment_created', '{"appointmentType":"mental_wellness"}'),
       ('${household}', '${headMember}', 'health.vital_recorded', '{"vitalType":"weight"}'),
       ('${household}', '${partnerMember}', 'child.updated', '{}');`,
    options,
  );
  assert.equal(
    visible(HEAD, `select string_agg(event_type, ',' order by event_type) from public.audit_events where event_type like 'health.%' or event_type = 'child.updated';`),
    "child.updated,health.vital_recorded",
  );
});

test("a 'Needs you' question about a health document is only for whoever was asked", () => {
  const send = (kind) =>
    visible(
      PARTNER,
      `insert into public.home_send_items (household_id, created_by_member_id, source, raw_text, classified_kind, status)
       values ('${household}', '${partnerMember}', 'pasted_text', 'x', '${kind}', 'classified') returning id;`,
    );
  const ask = (item, source, kind, recipient = `'${partnerMember}'`) =>
    psql(
      `insert into public.needs_you_items (household_id, source, subject_table, subject_id, recipient_member_id, prompt, answers, default_answer, default_at, expires_at)
       values ('${household}', '${source}', 'home_send_items', '${item}', ${recipient}, jsonb_strip_nulls('{"code":"q","title":"${SECRET}","kind":${kind ? `"${kind}"` : "null"}}'::jsonb), '[{"value":"set_aside"}]', 'set_aside', now() + interval '24 hours', now() + interval '48 hours') returning id;`,
      options,
    );
  const health = send("health_document");
  const hidden = [ask(health, "homesend_health_for", "health_document"), ask(health, "homesend_add", "health_document"), ask(health, "homesend_resend", null), ask(health, "homebrain_conflict", "health_document", "null")];
  const bill = ask(send("bill"), "homesend_add", "bill");
  for (const id of hidden) assert.equal(visible(HEAD, `select count(*) from public.needs_you_items where id = '${id}';`), "0", "an Admin read a question about somebody else's health document");
  const close = (id, member) => `update public.needs_you_items set status = 'answered', answer = 'set_aside', answered_by_member_id = '${member}', resolved_at = now() where id = '${id}' returning id;`;
  assert.equal(visible(HEAD, close(hidden[0], headMember)), "", "an Admin closed somebody else's health question");
  assert.equal(visible(PARTNER, close(hidden[0], partnerMember)), hidden[0], "the person asked could not answer");
  assert.equal(visible(HEAD, close(bill, headMember)), bill, "an Admin could no longer answer a bill's question");
});

test("a request to approve a health entry is read by whoever may answer it and whoever asked, not by everyone", () => {
  const request = (type, approver) =>
    psql(
      `insert into public.approvals (household_id, requested_by, approver_member_id, action_type, action_fingerprint, summary, expires_at)
       values ('${household}', 'member', ${approver}, '${type}', '${type}-${approver.length}', '${SECRET}', now() + interval '1 day') returning id;`,
      options,
    );
  const toHead = request("log_health_issue", `'${headMember}'`);
  const toPartner = request("log_vital", `'${partnerMember}'`);
  const other = request("plan_event", `'${headMember}'`);
  const sees = (who, id) => visible(who, `select count(*) from public.approvals where id = '${id}';`);
  assert.equal(sees(PARTNER, toHead), "0", "a member who isn't asked read a health request");
  assert.equal(sees(PARTNER, toPartner), "1");
  assert.equal(sees(HEAD, toHead), "1");
  assert.equal(sees(HEAD, toPartner), "1", "an Admin may approve, so still reads it");
  assert.equal(sees(PARTNER, other), "1", "other requests are unchanged");

  const session = psql(`insert into public.conversation_sessions (household_id, member_id, channel) values ('${household}', '${partnerMember}', 'text') returning id;`, options);
  const action = psql(
    `insert into public.conversation_actions (household_id, session_id, action_type, payload, approval_fingerprint) values ('${household}', '${session}', 'log_health_issue', '{}'::jsonb, 'fp-0123456789abcdef') returning id;`,
    options,
  );
  psql(`update public.approvals set conversation_action_id = '${action}' where id = '${toHead}';`, options);
  assert.equal(sees(PARTNER, toHead), "1", "whoever asked could not follow their own request");
});
