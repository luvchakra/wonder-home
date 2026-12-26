#!/usr/bin/env node
/**
 * Where new members came from (HOME-99). Saved once, by the server only, never
 * about a child; its owner reads their own; the WonderApps portal's role reads
 * totals and nothing behind them; it goes with the account.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";

import { asProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_member_sources_test";
const options = { database: DB };
const id = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [ONE, TWO, OLD, KID, GUEST, STAFF, TESTER, LISTED, UNCONFIRMED] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id);
const HASH = "a".repeat(64);
const KID_HASH = "b".repeat(64);

const record = (who, source = "google", extra = "'', '', '/'", hash = null) =>
  psql(`set role service_role; select public.record_member_source('${who}', '${source}', ${extra}, ${hash ? `'${hash}'` : "null"});`, options).split("\n").at(-1);
const sourceOf = (who) => psql(`select source from public.member_sources where user_id = '${who}';`, options);
const home = (who) => asProfile(who, `select household_id from wh.create_household('Home', 'Owner');`, options);
const totals = () => psql(`select coalesce(sum(members), 0) from wonderapps_dashboard.new_members_by_source;`, options);
const asPortal = (sql) => psql(`set role wonderapps_dashboard; ${sql}`, options);

let household = "";

before(() => {
  buildTestDatabase(DB);
  const people = [
    [ONE, "one@family.in"], [TWO, "two@family.in"], [OLD, "old@family.in"], [KID, "kid@family.in"], [GUEST, "guest@family.in"],
    [STAFF, "staff@family.in"], [TESTER, "tester@mail.example.com"], [LISTED, "listed@family.in"],
  ];
  psql(`insert into auth.users (id, email, email_confirmed_at) values ${people.map(([who, email]) => `('${who}', '${email}', now())`).join(", ")};
    insert into auth.users (id, email) values ('${UNCONFIRMED}', 'later@family.in');
    update auth.users set created_at = now() - interval '25 hours' where id = '${OLD}';`, options);
  // The role is made outside the migrations; give it here what the migration gives it on live.
  psql(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'wonderapps_dashboard') then create role wonderapps_dashboard; end if; end $$;`, options);
  const migration = readFileSync(new URL("../supabase/migrations/20261227030000_member_sources.sql", import.meta.url), "utf8");
  psql(migration.slice(migration.lastIndexOf("do $$")), options);
  household = home(ONE);
});

after(() => {
  psql(`drop owned by wonderapps_dashboard;`, options);
  psql(`drop database if exists ${DB}`, { database: "postgres" });
  // Another database on this server may still use the role; then it stays.
  try {
    psql(`drop role wonderapps_dashboard`, { database: "postgres" });
  } catch {}
});

test("it is saved once, and a second visit changes nothing", () => {
  assert.equal(record(ONE, "youtube", "'video', 'wh-p1', '/'"), "t");
  assert.equal(record(ONE, "google"), "f");
  assert.equal(sourceOf(ONE), "youtube");
});

test("an account older than a day, or none at all, is left alone", () => {
  assert.equal(record(OLD), "f");
  assert.equal(record("99999999-9999-4999-8999-999999999999"), "f");
  assert.equal(sourceOf(OLD), "");
});

test("a value that isn't on the list or breaks the tag rules is refused", () => {
  assert.throws(() => record(TWO, "elsewhere"), /check constraint/);
  assert.throws(() => record(TWO, "google", "'A B', '', '/'"), /check constraint/);
  assert.throws(() => record(TWO, "google", "'', 'x@y.in', '/'"), /check constraint/);
  assert.throws(() => record(TWO, "google", "'', '', '/e/Token123'"), /check constraint/);
});

test("someone a household invited is always a share", () => {
  psql(`insert into public.household_invitations (household_id, email, display_name, member_type, role, token_hash, invited_by_member_id, expires_at)
    select '${household}', 'other@family.in', 'Guest', 'adult', 'adult', '${HASH}', owner_member_id, now() + interval '1 day' from public.households where id = '${household}';`, options);
  assert.equal(record(GUEST, "google", "'', '', '/invite'", HASH), "t");
  assert.equal(sourceOf(GUEST), "share");
});

test("nothing is kept about a child, invited or linked later", () => {
  const member = psql(`insert into public.household_members (household_id, member_type, display_name) values ('${household}', 'child', 'Kid') returning id;`, options).split("\n")[0];
  psql(`insert into public.household_invitations (household_id, member_id, display_name, member_type, role, token_hash, invited_by_member_id, expires_at)
    select '${household}', '${member}', 'Kid', 'child', 'child', '${KID_HASH}', owner_member_id, now() + interval '1 day' from public.households where id = '${household}';`, options);
  assert.equal(record(KID, "google", "'', '', '/invite'", KID_HASH), "f");
  // Signed up without the link, so not known to be a child yet; forgotten once linked.
  assert.equal(record(KID), "t");
  psql(`insert into public.profiles (id, display_name) values ('${KID}', 'Kid'); update public.household_members set profile_id = '${KID}' where id = '${member}';`, options);
  assert.equal(sourceOf(KID), "");
  assert.equal(record(KID), "f");
});

test("only its owner reads it, and no session writes or calls it", () => {
  assert.equal(asProfile(ONE, `select count(*) from public.member_sources;`, options), "1");
  assert.equal(asProfile(TWO, `select count(*) from public.member_sources;`, options), "0");
  assert.throws(() => asProfile(ONE, `update public.member_sources set source = 'x';`, options), /permission denied/);
  assert.throws(() => asProfile(TWO, `insert into public.member_sources (user_id, source) values ('${TWO}', 'x');`, options), /permission denied/);
  assert.throws(() => asProfile(TWO, `select public.record_member_source('${TWO}', 'x');`, options), /permission denied/);
  assert.throws(() => asProfile(ONE, `select * from wonderapps_dashboard.new_members_by_source;`, options), /permission denied/);
});

test("the totals count adults with a usable account, and leave the rest out", () => {
  const start = Number(totals()); // ONE has a home; KID's login is linked and not counted.
  assert.equal(start, 1);
  for (const who of [TWO, OLD, STAFF, TESTER, LISTED, UNCONFIRMED]) home(who);
  psql(`insert into public.platform_admins (profile_id, role) values ('${STAFF}', 'owner');
    insert into wonderapps_dashboard.excluded_accounts (account_id, note) values ('${LISTED}', 'trying it out');`, options);
  assert.equal(psql(`select source || ':' || members from wonderapps_dashboard.new_members_by_source order by 1;`, options), "unknown:2\nyoutube:1");
});

test("the day is India's", () => {
  psql(`update public.profiles set created_at = '2026-12-26T20:00:00Z' where id = '${ONE}';`, options);
  assert.equal(psql(`select day from wonderapps_dashboard.new_members_by_source where source = 'youtube';`, options), "2026-12-27");
});

test("the portal's role reads the totals and nothing behind them", () => {
  assert.match(asPortal(`select sum(members) from wonderapps_dashboard.new_members_by_source;`), /3$/);
  assert.throws(() => asPortal(`select * from public.member_sources;`), /permission denied/);
  assert.throws(() => asPortal(`select * from wonderapps_dashboard.excluded_accounts;`), /permission denied/);
});

test("it goes with the account", () => {
  psql(`delete from auth.users where id = '${GUEST}';`, options);
  assert.equal(sourceOf(GUEST), "");
});
