#!/usr/bin/env node
/**
 * The list of people the WonderApps portal reads (16-022): one row per adult
 * account, only for the portal's role, never a child, one of ours, a secret or
 * something written in the app.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { asProfile, deniedForAnonymous, deniedForProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_users_list_test";
const options = { database: DB };
const id = (n) => `${n.toString(16).repeat(8)}-1111-4111-8111-111111111111`;
const [OWNER, HELPER, CHILD, PAST_CHILD, TEEN, AGED, KID_EMAIL, KID_INVITED, KID_PHONE, OURS, UNCONFIRMED, BLOCKED, DELETED] =
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(id);
const SHOWN = [OWNER, HELPER, UNCONFIRMED, BLOCKED].sort();
const COLUMNS = "id,name,email,joined_at,last_seen_at,sign_in_method,source,plan,status,details";
const LABELS = [
  "Role", "Household", "Adults and helpers in household", "Households", "Country", "Language", "Time zone", "Currency",
  "Email confirmed", "Phone confirmed", "Setup finished", "Signed-in devices", "Last sign-in", "Terms accepted",
  "Reminder emails", "Devices with notifications", "WhatsApp linked", "Came by", "Campaign", "First page",
  "HomeTalk messages", "Items sent to HomeSend", "Events added", "Bills in household", "Recipes in household",
  "Feedback sent", "Actions recorded",
];

const run = (sql) => psql(sql, options);
const asPortal = (sql) => psql(`set role wonderapps_dashboard; ${sql}`, options);
const row = (who) => JSON.parse(asPortal(`select to_jsonb(l) from wonderapps_dashboard.users_list l where id = '${who}';`));

let household = "";
const member = (columns, values) =>
  run(`insert into public.household_members (household_id, display_name, ${columns}) values ('${household}', 'Someone', ${values}) returning id;`).split("\n")[0];

before(() => {
  buildTestDatabase(DB);
  const people = [
    [OWNER, "owner@family.in"], [HELPER, "helper@family.in"], [CHILD, "child@family.in"], [PAST_CHILD, "past@family.in"],
    [TEEN, "teen@family.in"], [AGED, "aged@family.in"], [KID_EMAIL, "kid@family.in"], [KID_INVITED, "invited@family.in"],
    [OURS, "qa@checks.internal"], [BLOCKED, "blocked@family.in"], [DELETED, "deleted@family.in"],
  ];
  run(`insert into auth.users (id, email, email_confirmed_at) values ${people.map(([who, email]) => `('${who}', '${email}', now())`).join(", ")};
    insert into auth.users (id, email) values ('${UNCONFIRMED}', 'later@family.in');
    insert into auth.users (id, phone, phone_confirmed_at) values ('${KID_PHONE}', '919800000001', now());
    insert into public.profiles (id, display_name) select id, 'Person' from auth.users where id not in ('${OWNER}', '${UNCONFIRMED}');
    update auth.users set banned_until = now() + interval '1 day' where id = '${BLOCKED}';
    update auth.users set deleted_at = now() where id = '${DELETED}';
    insert into auth.identities (user_id, provider) values ('${OWNER}', 'google'), ('${OWNER}', 'email');`);
  household = asProfile(OWNER, `select household_id from wh.create_household('Sample home', 'Owner');`, options);
  member("profile_id, member_type", `'${HELPER}', 'helper'`);
  member("profile_id, member_type", `'${CHILD}', 'child'`);
  member("profile_id, member_type, status", `'${PAST_CHILD}', 'child', 'inactive'`);
  member("profile_id, member_type, date_of_birth", `'${TEEN}', 'adult', current_date - interval '17 years'`);
  member("profile_id, member_type, age_years, age_recorded_on", `'${AGED}', 'adult', 15, current_date - 400`);
  // Children whose own login nobody has linked yet: known by email, by phone, or by an invitation.
  const [byEmail, byPhone, byInvitation] = [1, 2, 3].map(() => member("member_type", "'child'"));
  run(`insert into public.household_member_emails (household_id, member_id, email) values ('${household}', '${byEmail}', 'kid@family.in');
    insert into public.household_member_phones (household_id, member_id, phone) values ('${household}', '${byPhone}', '+919800000001');
    insert into public.household_invitations (household_id, member_id, email, display_name, member_type, role, token_hash, invited_by_member_id, expires_at)
      select id, '${byInvitation}', 'Invited@family.in', 'Kid', 'child', 'child', '${"c".repeat(64)}', owner_member_id, now() + interval '1 day' from public.households where id = '${household}';`);
});
after(() => psql(`drop database if exists ${DB}`, { database: "postgres" }));

test("one row per adult account: no child however known, none of ours, none deleted", () => {
  assert.deepEqual(asPortal(`select id from wonderapps_dashboard.users_list order by id;`).split("\n"), SHOWN);
  assert.equal(asPortal(`select count(*) = count(distinct id) from wonderapps_dashboard.users_list;`), "t");
});

test("it has the agreed columns, and only the known labels with simple values", () => {
  assert.equal(run(`select string_agg(attname, ',' order by attnum) from pg_attribute where attrelid = 'wonderapps_dashboard.users_list'::regclass and attnum > 0;`), COLUMNS);
  for (const who of SHOWN) {
    for (const [label, value] of Object.entries(row(who).details)) {
      assert.ok(LABELS.includes(label), label);
      assert.ok(["string", "number"].includes(typeof value), label);
    }
  }
});

test("an owner's row says what is stored, and doesn't count the children", () => {
  const { name, email, sign_in_method, source, plan, status, details } = row(OWNER);
  assert.deepEqual({ email, sign_in_method, source, status }, { email: "owner@family.in", sign_in_method: "Email, Google", source: "unknown", status: "Active" });
  assert.ok(name && plan);
  assert.equal(details.Role, "Owner");
  assert.equal(details.Household, "Sample home");
  // Owner, helper and the two under 18 who were recorded as adults.
  assert.equal(details["Adults and helpers in household"], 4);
  assert.equal(row(HELPER).details.Role, "Helper");
});

test("what isn't stored is empty, and the state is in plain words", () => {
  const later = row(UNCONFIRMED);
  assert.deepEqual([later.name, later.plan, later.last_seen_at, later.sign_in_method, later.status], [null, null, null, null, "Not confirmed"]);
  assert.equal(row(BLOCKED).status, "Blocked");
});

test("last seen is the latest thing known", () => {
  run(`update auth.users set last_sign_in_at = '2030-01-01Z' where id = '${HELPER}';`);
  assert.match(row(HELPER).last_seen_at, /^(2030-01-01|2029-12-31)/);
  run(`insert into auth.sessions (user_id, created_at, refreshed_at) values ('${HELPER}', '2030-01-01Z', '2030-02-03 12:00');`);
  assert.match(row(HELPER).last_seen_at, /^2030-02-03/);
  assert.equal(row(HELPER).details["Signed-in devices"], 1);
});

test("a reader's own condition never runs on a row that was left out", () => {
  // Without the barrier this fails on a hidden address, and the message shows it.
  assert.equal(asPortal(`select count(*) from wonderapps_dashboard.users_list where case when email like 'child@%' or email like 'qa@%' then email::int else 1 end = 1;`), String(SHOWN.length));
});

test("only the portal's role reads it, and nothing behind it", () => {
  const list = `select * from wonderapps_dashboard.users_list;`;
  assert.ok(deniedForAnonymous(list, options));
  assert.ok(deniedForProfile(OWNER, list, options));
  assert.throws(() => psql(`set role service_role; ${list}`, options), /permission denied/);
  for (const t of ["auth.users", "auth.identities", "auth.sessions", "public.profiles", "public.household_members", "public.household_member_emails"]) {
    assert.throws(() => asPortal(`select * from ${t};`), /permission denied/, t);
  }
  assert.equal(run(`select has_table_privilege('wonderapps_dashboard', 'wonderapps_dashboard.users_list', 'insert, update, delete');`), "f");
});
