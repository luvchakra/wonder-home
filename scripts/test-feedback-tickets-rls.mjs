#!/usr/bin/env node
/**
 * Customer tickets (story 16-023): a message is queued for the portal only
 * while staff have that on, the queue is closed to every session, and a
 * removed message leaves word that the portal must forget it.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { asProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_feedback_tickets_test";
const options = { database: DB };
const HEAD = "11111111-1111-4111-8111-111111111111";
let household = "";

const send = (words) =>
  asProfile(HEAD, `insert into public.app_feedback (household_id, profile_id, kind, message) values ('${household}', '${HEAD}', 'complaint', '${words}') returning id;`, options);
const queue = () => psql(`select ref || '|' || state || '|' || forget from public.feedback_tickets order by created_at;`, options);
const set = (value) => psql(`insert into public.platform_settings (key, value) values ('feedback.tickets', '${value}') on conflict (key) do update set value = excluded.value;`, options);

before(() => {
  buildTestDatabase(DB);
  psql(`insert into auth.users (id, email) values ('${HEAD}', 'asha@example.test');`, options);
  household = asProfile(HEAD, `select household_id from wh.create_household('Test Home', 'Asha');`, options);
});
after(() => {
  psql(`drop database if exists ${DB}`, { database: "postgres" });
});

test("off by default: a message is saved and nothing is queued", () => {
  assert.match(send("Before it was on"), /^[0-9a-f-]{36}$/);
  assert.equal(queue(), "");
});

test("on: each new message is queued, and only new ones; no session can see or touch the queue", () => {
  set("on");
  const id = send("Too slow");
  assert.equal(queue(), `${id}|waiting|false`);
  assert.throws(() => asProfile(HEAD, `select * from public.feedback_tickets;`, options), /permission denied/);
  assert.throws(() => asProfile(HEAD, `insert into public.feedback_tickets (ref) values (gen_random_uuid());`, options), /permission denied/);
});

test("removed before any try: nothing is left; removed after one: the portal is to forget it", () => {
  asProfile(HEAD, `delete from public.app_feedback where message = 'Too slow';`, options);
  assert.equal(queue(), "");
  const id = send("Still too slow");
  psql(`update public.feedback_tickets set attempts = 1, state = 'sent', ticket = 'HOME-1' where ref = '${id}';`, options);
  psql(`delete from public.households where id = '${household}';`, options);
  assert.equal(queue(), `${id}|sent|true`);
});
