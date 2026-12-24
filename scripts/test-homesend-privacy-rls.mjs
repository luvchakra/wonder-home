#!/usr/bin/env node
/**
 * What the household sends to HomeSend is for its grown-ups (HOME-25).
 *
 * Bills is closed to househelpers and children; HomeSend holds the same bills,
 * bank messages and receipts. A helper or a child reads, changes and opens
 * only what they sent themselves; an adult reads everything as before, except
 * another person's health document.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { asProfile, deniedForUpdate, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_homesend_privacy_test";
const options = { database: DB };

const HEAD = "11111111-1111-4111-8111-111111111111";
const ADULT = "22222222-2222-4222-8222-222222222222";
const HELPER = "33333333-3333-4333-8333-333333333333";
const CHILD = "44444444-4444-4444-8444-444444444444";

let household = "";
let head = "";
const ids = {};
let bill = "";
let emailed = "";
let change = "";
let obligation = "";
const file = (name) => `${household}/${name}`;

const member = (profile, type, name) => {
  psql(`insert into public.profiles (id, display_name) values ('${profile}', '${name}') on conflict (id) do nothing;`, options);
  const id = psql(`insert into public.household_members (household_id, profile_id, member_type, display_name) values ('${household}', '${profile}', '${type}', '${name}') returning id;`, options);
  psql(`insert into public.household_roles (household_id, member_id, role) values ('${household}', '${id}', '${type}');`, options);
  return id;
};
const send = (profile, memberId, name) =>
  asProfile(profile, `insert into public.home_send_items (household_id, created_by_member_id, source, file_path, status, classified_kind) values ('${household}', '${memberId}', 'manual_upload', '${file(name)}', 'classified', 'bill') returning id;`, options);
const object = (name) => psql(`insert into storage.objects (bucket_id, name) values ('home-send', '${file(name)}');`, options);

before(() => {
  buildTestDatabase(DB);
  psql(
    `insert into auth.users (id, email) values ('${HEAD}', 'a@example.test'), ('${ADULT}', 'b@example.test'), ('${HELPER}', 'c@example.test'), ('${CHILD}', 'd@example.test');`,
    options,
  );
  [household, head] = asProfile(HEAD, `select household_id || ' ' || member_id from wh.create_household('Test Home', 'Head');`, options).split(" ");
  ids.adult = member(ADULT, "adult", "Adult");
  ids.helper = member(HELPER, "helper", "Helper");
  ids.child = member(CHILD, "child", "Child");

  bill = send(HEAD, head, "bill.jpg");
  emailed = psql(`insert into public.home_send_items (household_id, source, raw_text, sender_address, external_id) values ('${household}', 'email', 'Your account is debited Rs 12,000', 'alerts@bank.test', 'mail-1') returning id;`, options);
  ids.helperItem = send(HELPER, ids.helper, "helper.jpg");
  ids.childItem = send(CHILD, ids.child, "child.jpg");
  for (const name of ["bill.jpg", "helper.jpg", "child.jpg", "attachment.pdf"]) object(name);

  obligation = psql(`insert into public.obligations (household_id, name, kind) values ('${household}', 'Electricity', 'utility') returning id;`, options);
  change = asProfile(HEAD, `insert into public.homesend_changes (household_id, intake_id, domain, entity_id, created_by_member_id) values ('${household}', '${bill}', 'bill', '${obligation}', '${head}') returning id;`, options);
  psql(
    `insert into public.homesend_email_senders (household_id, address) values ('${household}', 'alerts@bank.test');
     insert into public.homesend_email_allowlist (household_id, kind, value, created_by_member_id) values ('${household}', 'address', 'alerts@bank.test', '${head}');
     insert into public.obligation_autopay (obligation_id, household_id, enabled_by_member_id) values ('${obligation}', '${household}', '${head}');`,
    options,
  );
});

after(() => {
  psql(`drop database if exists ${DB}`, { database: "postgres" });
});

const items = (profile) => asProfile(profile, `select coalesce(string_agg(id::text, ',' order by id), '') from public.home_send_items;`, options).split(",").filter(Boolean).sort();
const files = (profile) => asProfile(profile, `select coalesce(string_agg(split_part(name, '/', 2), ',' order by name), '') from storage.objects where bucket_id = 'home-send';`, options);

test("an adult, Admin or not, still reads everything sent in", () => {
  const all = [bill, emailed, ids.helperItem, ids.childItem].sort();
  assert.deepEqual(items(HEAD), all);
  assert.deepEqual(items(ADULT), all);
});

test("a househelper and a child read only what they sent themselves, and still send", () => {
  assert.deepEqual(items(HELPER), [ids.helperItem]);
  assert.deepEqual(items(CHILD), [ids.childItem]);
});

test("the files follow: their own opens, a bill's photo and attachment do not", () => {
  assert.equal(files(HEAD), "attachment.pdf,bill.jpg,child.jpg,helper.jpg");
  assert.equal(files(ADULT), "attachment.pdf,bill.jpg,child.jpg,helper.jpg");
  assert.equal(files(HELPER), "helper.jpg");
  assert.equal(files(CHILD), "child.jpg");
});

test("what an item became, and who writes to the household, is not a helper's or a child's to read", () => {
  for (const table of ["homesend_changes", "homesend_email_senders", "homesend_email_allowlist", "obligation_autopay"]) {
    assert.equal(asProfile(ADULT, `select count(*) from public.${table};`, options), "1", `${table}: the adult`);
    for (const profile of [HELPER, CHILD]) assert.equal(asProfile(profile, `select count(*) from public.${table};`, options), "0", table);
  }
});

test("a helper cannot change somebody else's item, or undo what it added; their own they can", () => {
  for (const profile of [HELPER, CHILD]) {
    assert.ok(deniedForUpdate(profile, `update public.home_send_items set status = 'dismissed';`, `select status from public.home_send_items where id = '${bill}';`, "classified", options));
    const memberId = profile === HELPER ? ids.helper : ids.child;
    assert.ok(
      deniedForUpdate(profile, `update public.homesend_changes set undone_at = now(), undone_by_member_id = '${memberId}';`, `select undone_at is null from public.homesend_changes where id = '${change}';`, "t", options),
    );
  }
  assert.equal(psql(`select status from public.home_send_items where id = '${ids.helperItem}';`, options), "dismissed");
});

test("a helper records and sees what their own item became", () => {
  const own = asProfile(
    HELPER,
    `insert into public.homesend_changes (household_id, intake_id, domain, entity_id, created_by_member_id) values ('${household}', '${ids.helperItem}', 'grocery_item', gen_random_uuid(), '${ids.helper}') returning id;`,
    options,
  );
  assert.equal(asProfile(HELPER, `select id from public.homesend_changes;`, options), own);
});

test("an adult given a helper's role reads as a helper", () => {
  psql(`insert into public.household_roles (household_id, member_id, role) values ('${household}', '${ids.adult}', 'helper');`, options);
  assert.deepEqual(items(ADULT), []);
  psql(`delete from public.household_roles where member_id = '${ids.adult}' and role = 'helper';`, options);
});
