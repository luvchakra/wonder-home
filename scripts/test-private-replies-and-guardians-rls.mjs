#!/usr/bin/env node
/**
 * The three access faults of 2026-12-26 (20261226070000): a kept answer is its
 * maker's alone, only an adult guards a child, and nobody opens a file by
 * naming it on their own record.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { asProfile, deniedForProfile, deniedForUpdate, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_private_replies_test";
const options = { database: DB };
const HEAD = "11111111-1111-4111-8111-111111111111";
const PARTNER = "22222222-2222-4222-8222-222222222222";
const KID = "33333333-3333-4333-8333-333333333333";

let household = "";
let headMember = "";
const member = {};

before(() => {
  buildTestDatabase(DB);
  psql(`insert into auth.users (id, email) values ('${HEAD}', 'head@example.test'), ('${PARTNER}', 'partner@example.test'), ('${KID}', 'kid@example.test');`, options);
  [household, headMember] = asProfile(HEAD, `select household_id || ' ' || member_id from wh.create_household('Test Home', 'Head');`, options).split(" ");
  for (const [id, type, name] of [[PARTNER, "adult", "Partner"], [KID, "child", "Kiddo"]]) {
    psql(`insert into public.profiles (id, display_name) values ('${id}', '${name}') on conflict (id) do nothing;`, options);
    member[id] = psql(`insert into public.household_members (household_id, profile_id, member_type, display_name) values ('${household}', '${id}', '${type}', '${name}') returning id;`, options);
    psql(`insert into public.household_roles (household_id, member_id, role) values ('${household}', '${member[id]}', '${type}');`, options);
  }
});

const keep = (key) => `insert into public.idempotency_keys (household_id, key, endpoint, request_hash, response_status, response_body, expires_at) values ('${household}', '${key}', 'POST /conversation', 'hash', 200, '{"reply":"SECRET"}', now() + interval '1 day');`;

test("an answer kept for a retry is read, changed and deleted only by whoever asked", () => {
  asProfile(PARTNER, keep("partner-key-1"), options);
  psql(keep("server-key-1"), options);
  assert.equal(asProfile(PARTNER, `select count(*) from public.idempotency_keys;`, options), "1", "its maker lost it, or reads the server's");
  for (const other of [KID, HEAD]) {
    assert.equal(asProfile(other, `select count(*) from public.idempotency_keys;`, options), "0", "another member read it");
    assert.ok(deniedForUpdate(other, `update public.idempotency_keys set response_body = '{}' where key = 'partner-key-1';`, `select response_body ->> 'reply' from public.idempotency_keys where key = 'partner-key-1';`, "SECRET", options));
    assert.ok(deniedForUpdate(other, `delete from public.idempotency_keys where key = 'partner-key-1';`, `select count(*) from public.idempotency_keys where key = 'partner-key-1';`, "1", options));
  }
  assert.ok(deniedForProfile(KID, keep("kid-key-1").replace("(household_id,", "(created_by, household_id,").replace("values (", `values ('${PARTNER}', `), options), "a member kept an answer in another's name");
});

test("only an adult can be made a child's guardian, and a signed-in adult can't be turned into a child", () => {
  const guard = (child, guardian) => `insert into public.member_guardians (household_id, child_member_id, guardian_member_id) values ('${household}', '${child}', '${guardian}');`;
  assert.ok(deniedForProfile(HEAD, guard(member[PARTNER], headMember), options), "an Admin became another adult's guardian");
  assert.ok(deniedForProfile(HEAD, guard(member[KID], member[KID]), options), "a child became a guardian");
  assert.ok(deniedForUpdate(HEAD, `update public.household_members set member_type = 'child' where id = '${member[PARTNER]}';`, `select member_type from public.household_members where id = '${member[PARTNER]}';`, "adult", options));
  asProfile(HEAD, guard(member[KID], headMember), options);
  assert.equal(psql(`select count(*) from public.member_guardians where household_id = '${household}';`, options), "1");
});

test("a report can't be opened by naming its file on one's own record", () => {
  const record = (who, path) => `insert into public.health_records (household_id, member_id, created_by_member_id, label, record_type, privacy_scope, file_path) values ('${household}', '${who}', '${who}', 'Report', 'lab_result', 'private', '${path}') returning id;`;
  const path = `${household}/partner.pdf`;
  const id = asProfile(PARTNER, record(member[PARTNER], path), options);
  assert.ok(deniedForProfile(HEAD, record(headMember, path), options), "another member claimed the file");
  asProfile(HEAD, record(headMember, `${household}/head.pdf`), options);
  assert.ok(deniedForUpdate(HEAD, `update public.health_records set file_path = '${path}' where member_id = '${headMember}';`, `select file_path from public.health_records where member_id = '${headMember}';`, `${household}/head.pdf`, options));
  asProfile(PARTNER, `update public.health_records set label = 'Blood test' where id = '${id}';`, options);
  assert.equal(psql(`select label from public.health_records where id = '${id}';`, options), "Blood test");
});

test("an adult can't be made a child in two steps, nor have their sign-in taken or swapped", () => {
  const partner = member[PARTNER];
  const row = `select member_type || ' ' || coalesce(profile_id::text, 'none') from public.household_members where id = '${partner}';`;
  assert.ok(deniedForUpdate(HEAD, `update public.household_members set profile_id = null where id = '${partner}';`, row, `adult ${PARTNER}`, options));
  asProfile(HEAD, `update public.household_members set member_type = 'helper' where id = '${partner}';`, options);
  assert.ok(deniedForUpdate(HEAD, `update public.household_members set member_type = 'child' where id = '${partner}';`, row, `helper ${PARTNER}`, options));
  asProfile(HEAD, `update public.household_members set member_type = 'adult' where id = '${partner}';`, options);
});

test("a guardian stops seeing private health once the child is an adult", () => {
  psql(`insert into public.health_records (household_id, member_id, created_by_member_id, label, record_type, privacy_scope) values ('${household}', '${member[KID]}', '${member[KID]}', 'Kid report', 'lab_result', 'private');`, options);
  const seen = () => asProfile(HEAD, `select count(*) from public.health_records where label = 'Kid report';`, options);
  assert.equal(seen(), "1");
  psql(`update public.household_members set member_type = 'adult' where id = '${member[KID]}';`, options);
  assert.equal(seen(), "0");
  psql(`update public.household_members set member_type = 'child' where id = '${member[KID]}';`, options);
});

test("a withdrawn report is closed to whoever kept its path", () => {
  const path = `${household}/shared.pdf`;
  const file = (id) => asProfile(id, `select count(*) from storage.objects where bucket_id = 'health-records' and name = '${path}';`, options);
  psql(`insert into storage.objects (bucket_id, name, owner) values ('health-records', '${path}', '${PARTNER}');`, options);
  const id = asProfile(PARTNER, `insert into public.health_records (household_id, member_id, created_by_member_id, label, record_type, privacy_scope, file_path) values ('${household}', '${member[PARTNER]}', '${member[PARTNER]}', 'Shared', 'lab_result', 'selected_family', '${path}') returning id;`, options);
  asProfile(PARTNER, `insert into public.health_consents (household_id, subject_member_id, viewer_member_id, granted_by_member_id) values ('${household}', '${member[PARTNER]}', '${headMember}', '${member[PARTNER]}');`, options);
  assert.equal(file(HEAD), "1", "a shared report could not be opened");
  asProfile(PARTNER, `update public.health_records set status = 'archived' where id = '${id}';`, options);
  assert.equal(file(HEAD), "0", "a report put away stayed open");
  assert.equal(file(PARTNER), "1", "its owner lost it");
  const claim = `insert into public.health_records (household_id, member_id, created_by_member_id, label, record_type, privacy_scope, file_path) values ('${household}', '${headMember}', '${headMember}', 'Mine now', 'lab_result', 'private', '${path}');`;
  assert.ok(deniedForProfile(HEAD, claim, options));
  asProfile(PARTNER, `delete from public.health_records where id = '${id}';`, options);
  assert.ok(deniedForProfile(HEAD, claim, options), "a report whose record is gone was claimed");
  assert.equal(file(HEAD), "0");
});
