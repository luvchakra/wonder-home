#!/usr/bin/env node
/**
 * The saved brand pictures (20261225200000_platform_brand_files.sql): nobody
 * but the service role reads or writes them, and only a PNG's name is taken.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { deniedForAnonymous, deniedForProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_brand_files_test";
const options = { database: DB };
const STAFF = "22222222-2222-4222-8222-222222222222";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAGwAAABsCAMAAAC4uKf";

before(() => {
  buildTestDatabase(DB);
  psql(
    `insert into auth.users (id, email) values ('${STAFF}', 'staff@wonderhome.test');
     insert into public.profiles (id, display_name) values ('${STAFF}', 'Staff');
     insert into public.platform_admins (profile_id, role, status) values ('${STAFF}', 'owner', 'active');`,
    options,
  );
});

after(() => {
  psql(`drop database if exists ${DB}`, { database: "postgres" });
});

test("the service role saves and replaces a picture", () => {
  const save = `set role service_role; insert into public.platform_brand_files (name, png, updated_by) values ('logo.png', '${PNG}', '${STAFF}') on conflict (name) do update set png = excluded.png;`;
  psql(save, options);
  psql(save, options);
  assert.equal(psql("select count(*) from public.platform_brand_files;", options), "1");
});

test("no session reads or writes one, staff included", () => {
  assert.ok(deniedForAnonymous("select count(*) from public.platform_brand_files;", options));
  assert.ok(deniedForProfile(STAFF, "select name from public.platform_brand_files;", options));
  assert.ok(deniedForProfile(STAFF, `insert into public.platform_brand_files (name, png) values ('icon-192.png', '${PNG}');`, options));
  assert.ok(deniedForProfile(STAFF, "delete from public.platform_brand_files;", options));
});

test("only a plain PNG name is accepted", () => {
  for (const name of ["../logo.png", "logo.svg", "Logo.png"]) {
    assert.throws(() => psql(`insert into public.platform_brand_files (name, png) values ('${name}', '${PNG}');`, options), /check constraint/);
  }
});
