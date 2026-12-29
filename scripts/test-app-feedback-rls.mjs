#!/usr/bin/env node
/**
 * Send feedback (story 16-015). What somebody tells the WonderHome team is
 * theirs: no Admin, member or other household reads it. They reword it only
 * while the team has not picked it up, never set its status or reply, and send
 * at most twenty a day.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { asProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_app_feedback_test";
const options = { database: DB };

const HEAD = "11111111-1111-4111-8111-111111111111";
const CHILD = "44444444-4444-4444-8444-444444444444";
const OUTSIDER = "55555555-5555-4555-8555-555555555555";

let household = "";
let mine = "";

const send = (who, home, message, as = who) =>
  asProfile(who, `insert into public.app_feedback (household_id, profile_id, kind, area, message) values ('${home}', '${as}', 'idea', 'meals', '${message}') returning id;`, options);

before(() => {
  buildTestDatabase(DB);
  psql(`insert into auth.users (id, email) values ('${HEAD}', 'kunal@example.test'), ('${CHILD}', 'asmi@example.test'), ('${OUTSIDER}', 'olu@example.test');`, options);
  [household] = asProfile(HEAD, `select household_id || ' ' || member_id from wh.create_household('Chakraborty Home', 'Kunal');`, options).split(" ");
  psql(`insert into public.profiles (id, display_name) values ('${CHILD}', 'Asmi') on conflict (id) do nothing;`, options);
  psql(`insert into public.household_members (household_id, profile_id, member_type, display_name) values ('${household}', '${CHILD}', 'child', 'Asmi');`, options);
  asProfile(OUTSIDER, `select household_id from wh.create_household('Other Home', 'Olu');`, options);
  mine = send(CHILD, household, 'A cat that purrs');
});

after(() => {
  psql(`drop database if exists ${DB}`, { database: "postgres" });
});

test("only the writer reads it: not the household's owner, not another household", () => {
  assert.equal(asProfile(CHILD, `select count(*) from public.app_feedback;`, options), "1");
  for (const who of [HEAD, OUTSIDER]) assert.equal(asProfile(who, `select count(*) from public.app_feedback;`, options), "0");
});

test("nobody writes in another person's name or for a household they are not in", () => {
  assert.throws(() => send(HEAD, household, 'Not mine', CHILD), /row-level security/);
  assert.throws(() => send(OUTSIDER, household, 'Not my home'), /row-level security/);
});

test("the writer rewords it while it is new, and nobody else can", () => {
  asProfile(CHILD, `update public.app_feedback set message = 'A cat that naps' where id = '${mine}';`, options);
  asProfile(HEAD, `update public.app_feedback set message = 'Taken over' where id = '${mine}';`, options);
  assert.equal(psql(`select message from public.app_feedback where id = '${mine}';`, options), "A cat that naps");
});

test("status and reply are the team's: no session sets them, on the way in or later", () => {
  assert.throws(() => asProfile(CHILD, `update public.app_feedback set status = 'done' where id = '${mine}';`, options), /permission denied/);
  assert.throws(() => asProfile(CHILD, `update public.app_feedback set reply = 'Yes!' where id = '${mine}';`, options), /permission denied/);
  assert.throws(
    () => asProfile(CHILD, `insert into public.app_feedback (household_id, profile_id, kind, message, reply) values ('${household}', '${CHILD}', 'idea', 'hello', 'Yes!');`, options),
    /permission denied/,
  );
});

test("once the team has it, the words stay as they were sent, and the writer sees the reply", () => {
  psql(`update public.app_feedback set status = 'planned', reply = 'Lovely idea' where id = '${mine}';`, options);
  asProfile(CHILD, `update public.app_feedback set message = 'Changed later' where id = '${mine}';`, options);
  assert.equal(asProfile(CHILD, `select message || '|' || reply from public.app_feedback where id = '${mine}';`, options), "A cat that naps|Lovely idea");
});

test("the writer removes it at any time; nobody else in the home can", () => {
  asProfile(HEAD, `delete from public.app_feedback where id = '${mine}';`, options);
  assert.equal(psql(`select count(*) from public.app_feedback where id = '${mine}';`, options), "1");
  asProfile(CHILD, `delete from public.app_feedback where id = '${mine}';`, options);
  assert.equal(psql(`select count(*) from public.app_feedback where id = '${mine}';`, options), "0");
});

test("a complaint is kept like any other kind, and an unknown kind is refused", () => {
  const insert = (kind) => asProfile(HEAD, `insert into public.app_feedback (household_id, profile_id, kind, message) values ('${household}', '${HEAD}', '${kind}', 'Too slow') returning id;`, options);
  const id = insert("complaint");
  assert.equal(psql(`select kind || '|' || status from public.app_feedback where id = '${id}';`, options), "complaint|new");
  assert.throws(() => insert("rant"), /app_feedback_kind_check/);
});

test("blank words are refused", () => {
  assert.throws(() => send(CHILD, household, '     '), /check constraint/);
});

test("twenty a day each, and one person's twenty never count against another", () => {
  for (let n = 1; n <= 20; n += 1) send(CHILD, household, `Idea number ${n}`);
  assert.throws(() => send(CHILD, household, 'One too many'), /too much feedback today/);
  send(HEAD, household, 'Still welcome');
  psql(`update public.app_feedback set created_at = now() - interval '25 hours' where profile_id = '${CHILD}';`, options);
  send(CHILD, household, 'A new day');
});
