#!/usr/bin/env node
/**
 * A child's or pet's responsibilities survive a rename (02-013): the row
 * remembers the first name, whoever renames it, and a deleted member's old
 * name is not kept.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { asProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_rename_test";
const options = { database: DB };
const HEAD = "11111111-1111-4111-8111-111111111111";

let head = "";
let child = "";
let pet = "";

before(() => {
  buildTestDatabase(DB);
  psql(`insert into auth.users (id, email) values ('${HEAD}', 'kunal@example.test');`, options);
  const [household, member] = asProfile(HEAD, `select household_id || ' ' || member_id from wh.create_household('Home', 'Kunal');`, options).split(" ");
  head = member;
  child = psql(`insert into public.household_members (household_id, member_type, display_name) values ('${household}', 'child', 'Asmi') returning id;`, options);
  pet = psql(`insert into public.pets (household_id, name, species) values ('${household}', 'Rowdy', 'dog') returning id;`, options);
});

const setupName = (table, id) => psql(`select coalesce(setup_name, '-') from public.${table} where id = '${id}';`, options);

test("nothing is kept until the name changes", () => {
  asProfile(HEAD, `update public.household_members set notes = 'x' where id = '${child}';`, options);
  assert.equal(setupName("household_members", child), "-");
});

test("the first name is kept through one rename after another", () => {
  for (const name of ["Asmita", "Asmi C"]) asProfile(HEAD, `update public.household_members set display_name = '${name}' where id = '${child}';`, options);
  for (const name of ["Raja", "Tiger"]) asProfile(HEAD, `update public.pets set name = '${name}' where id = '${pet}';`, options);
  assert.equal(setupName("household_members", child), "Asmi");
  assert.equal(setupName("pets", pet), "Rowdy");
});

test("an adult's old name is not kept: no key carries it", () => {
  asProfile(HEAD, `update public.household_members set display_name = 'Kunal C' where id = '${head}';`, options);
  assert.equal(setupName("household_members", head), "-");
});

test("a deleted member's old name goes with the rest", () => {
  psql(`update public.household_members set display_name = 'Removed member', status = 'inactive' where id = '${child}';`, options);
  assert.equal(setupName("household_members", child), "-");
});
