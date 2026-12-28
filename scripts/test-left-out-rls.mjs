#!/usr/bin/env node
/**
 * Our own and test accounts stay out of every figure (16-021): the one rule in
 * `wonderapps_dashboard.left_out`, and the platform-admin figures and
 * new-member totals that follow it.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { asProfile, deniedForAnonymous, deniedForProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_left_out_test";
const options = { database: DB };
const id = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [REAL, OURS, OURS_PLUS, STAFF, RESERVED, LISTED, GONE] = [1, 2, 3, 4, 5, 6, 7].map(id);

const run = (sql) => psql(sql, options);
const asServiceRole = (sql) => psql(`\\o /dev/null\nset role service_role;\n\\o\n${sql}`, options);
const call = (fn) => JSON.parse(asServiceRole(`select public.${fn}('${STAFF}')::text;`));
const home = (who) => asProfile(who, `select household_id from wh.create_household('Home', 'Owner');`, options);
const leftOut = (kind) => run(`select coalesce(string_agg(id, ',' order by id), '') from wonderapps_dashboard.left_out where kind = '${kind}';`).split(",").filter(Boolean);
const memberOf = (household, who) => run(`select id from public.household_members where household_id = '${household}' and profile_id = '${who}';`);

const homes = {};

before(() => {
  buildTestDatabase(DB);
  const people = [
    [REAL, "asha@family.in"], [OURS, "Builder@studio.in"], [OURS_PLUS, "builder+7@studio.in"], [STAFF, "staff@family.in"],
    [RESERVED, "qa-1@checks.internal"], [LISTED, "listed@family.in"], [GONE, "gone@family.in"],
  ];
  run(`insert into auth.users (id, email, email_confirmed_at) values ${people.map(([who, email]) => `('${who}', '${email}', now())`).join(", ")};`);
  for (const [who] of people) homes[who] = home(who);
  run(`insert into public.platform_admins (profile_id, role, status) values ('${STAFF}', 'owner', 'active');
    insert into wonderapps_dashboard.own_addresses (pattern) values ('builder@studio.in'), ('builder+%@studio.in');
    insert into wonderapps_dashboard.excluded_accounts (account_id) values ('${LISTED}');
    delete from auth.users where id = '${GONE}';`);
});
after(() => psql(`drop database if exists ${DB}`, { database: "postgres" }));

test("our own, staff, reserved and listed accounts are left out, and a real one is not", () => {
  assert.deepEqual(leftOut("account"), [OURS, OURS_PLUS, STAFF, RESERVED, LISTED].sort());
});

test("so are their households and members, and a household whose only account is gone", () => {
  assert.deepEqual(leftOut("household"), Object.entries(homes).filter(([who]) => who !== REAL).map(([, h]) => h).sort());
  assert.ok(!leftOut("member").includes(memberOf(homes[REAL], REAL)));
  assert.equal(run(`select count(*) from wonderapps_dashboard.left_out where id is null;`), "0");
});

test("a real household keeps counting when one of us joins it, without our turns", () => {
  run(`insert into public.household_members (household_id, profile_id, member_type, display_name) values ('${homes[REAL]}', '${OURS}', 'adult', 'Us');`);
  const ours = memberOf(homes[REAL], OURS);
  assert.ok(leftOut("member").includes(ours));
  assert.ok(!leftOut("household").includes(homes[REAL]));
  for (const member of [memberOf(homes[REAL], REAL), ours]) {
    run(`with s as (insert into public.conversation_sessions (household_id, member_id, channel) values ('${homes[REAL]}', '${member}', 'text') returning id, household_id)
      insert into public.conversation_messages (household_id, session_id, role, content) select household_id, id, 'member', 'hello' from s;`);
  }
  const o = call("platform_overview");
  assert.equal(o.daily.reduce((n, d) => n + d.turns, 0), 1);
  assert.deepEqual(o.active.last7, { households: 1, people: 1 });
});

test("every platform-admin total counts the real household only", () => {
  const o = call("platform_overview");
  assert.equal(o.totals.households, 1);
  assert.equal(o.totals.people, 1);
  assert.equal(o.byPlan.reduce((n, p) => n + p.households, 0), 1);
  assert.equal(o.daily.reduce((n, d) => n + d.newHouseholds, 0), 1);
  assert.deepEqual(call("platform_counted_totals"), { people: 1, households: 1 });
  assert.equal(call("platform_plan_breakdown").reduce((n, p) => n + p.count, 0), 1);
  assert.equal(run(`select sum(members) from wonderapps_dashboard.new_members_by_source;`), "1");
});

test("HomeSend's measures leave out what we sent, and keep an item with no sender", () => {
  const send = (household, member) => run(`insert into public.home_send_items (household_id, created_by_member_id, source, raw_text) values ('${household}', ${member ? `'${member}'` : "null"}, '${member ? "pasted_text" : "email"}', 'x');`);
  send(homes[REAL], memberOf(homes[REAL], REAL));
  send(homes[REAL], null);
  send(homes[REAL], memberOf(homes[REAL], OURS));
  send(homes[OURS], memberOf(homes[OURS], OURS));
  assert.equal(call("platform_nothing_waits").neededPerson.of, 2);
  assert.equal(call("platform_overview").last24h.homesendItems, 2);
  assert.equal(call("platform_homesend_decisions").decidedByAi.of, 0);
});

test("a pattern wide enough to hide everybody is refused", () => {
  for (const p of ["%", "%@%", "%.in"]) assert.throws(() => run(`insert into wonderapps_dashboard.own_addresses (pattern) values ('${p}');`), /check constraint/);
});

test("nobody but the owner reads the list or the addresses, and totals need active staff", () => {
  for (const t of ["left_out", "own_addresses"]) {
    assert.ok(deniedForAnonymous(`select * from wonderapps_dashboard.${t};`, options));
    assert.ok(deniedForProfile(REAL, `select * from wonderapps_dashboard.${t};`, options));
    assert.throws(() => asServiceRole(`select * from wonderapps_dashboard.${t};`), /permission denied/);
  }
  assert.ok(deniedForProfile(STAFF, `select public.platform_counted_totals('${STAFF}');`, options));
  assert.throws(() => asServiceRole(`select public.platform_counted_totals('${REAL}');`), /platform staff only/);
});
