#!/usr/bin/env node
/**
 * Two bill rules the database keeps (20261226080000): the day a bill falls on
 * survives a shorter month, and one sent bill is added once.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { asProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_bill_rules_test";
const options = { database: DB };
const HEAD = "11111111-1111-4111-8111-111111111111";
let household = "";

before(() => {
  buildTestDatabase(DB);
  psql(`insert into auth.users (id, email) values ('${HEAD}', 'head@example.test');`, options);
  [household] = asProfile(HEAD, `select household_id || ' ' || member_id from wh.create_household('Test Home', 'Head');`, options).split(" ");
});

const add = (columns, values) => `insert into public.obligations (household_id, name, kind, status, ${columns}) values ('${household}', 'Bill', 'utility', 'received', ${values}) returning id;`;
const dayOf = (id) => psql(`select due_day from public.obligations where id = '${id}';`, options);
const move = (id, to) => asProfile(HEAD, `update public.obligations set due_on = '${to}' where id = '${id}';`, options);

test("a bill due on the 31st keeps that day through a shorter month", () => {
  const id = asProfile(HEAD, add("due_on, recurrence", "'2027-01-31', 'monthly'"), options);
  assert.equal(dayOf(id), "31");
  move(id, "2027-02-28");
  assert.equal(dayOf(id), "31", "February took its day");
  move(id, "2027-03-31");
  assert.equal(dayOf(id), "31");
  move(id, "2027-03-20");
  assert.equal(dayOf(id), "20", "a new day a person chose was not kept");
  move(id, "2027-04-30");
  assert.equal(dayOf(id), "30");
});

test("the same sent bill is added once, until it is taken back", () => {
  const sent = add("due_on, sent_key", "'2027-01-05', 'vendor:bescom|2027-01-05|184000'");
  const id = asProfile(HEAD, sent, options);
  assert.throws(() => asProfile(HEAD, sent, options), /obligations_sent_once_idx/);
  asProfile(HEAD, add("due_on", "'2027-01-05'"), options);
  psql(`update public.obligations set status = 'cancelled' where id = '${id}';`, options);
  assert.ok(asProfile(HEAD, sent, options), "a bill taken back could not be sent again");
});
