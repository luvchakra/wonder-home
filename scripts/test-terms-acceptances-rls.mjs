#!/usr/bin/env node
/**
 * Who agreed to the terms (HOME-34). Only the server writes it, only its owner
 * reads it, nobody changes it, and it goes with the account.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { asProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_terms_acceptances_test";
const options = { database: DB };
const ONE = "11111111-1111-4111-8111-111111111111";
const TWO = "22222222-2222-4222-8222-222222222222";

const insert = (who) => `insert into public.terms_acceptances (user_id, version, method) values ('${who}', 'notice-1', 'email');`;

before(() => {
  buildTestDatabase(DB);
  psql(`insert into auth.users (id, email) values ('${ONE}', 'one@example.test'), ('${TWO}', 'two@example.test');`, options);
  psql(`set role service_role; ${insert(ONE)}`, options);
});

after(() => {
  psql(`drop database if exists ${DB}`, { database: "postgres" });
});

test("its owner reads it, before they have any household; nobody else does", () => {
  assert.equal(asProfile(ONE, `select count(*) from public.terms_acceptances;`, options), "1");
  assert.equal(asProfile(TWO, `select count(*) from public.terms_acceptances;`, options), "0");
});

test("no session writes, changes or removes one, their own included", () => {
  assert.throws(() => asProfile(TWO, insert(TWO), options), /permission denied/);
  assert.throws(() => asProfile(ONE, `update public.terms_acceptances set accepted_at = now();`, options), /permission denied/);
  assert.throws(() => asProfile(ONE, `delete from public.terms_acceptances;`, options), /permission denied/);
});

test("the server can't rewrite one either", () => {
  assert.throws(() => psql(`set role service_role; update public.terms_acceptances set version = 'notice-2';`, options), /permission denied/);
});

test("it goes with the account", () => {
  psql(`delete from auth.users where id = '${ONE}';`, options);
  assert.equal(psql(`select count(*) from public.terms_acceptances;`, options), "0");
});
