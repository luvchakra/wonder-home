#!/usr/bin/env node
/**
 * Connections framework tables (Connections framework).
 *
 *  - connections: any adult member creates and changes them; every member
 *    (including a child) sees them to pick in features; a child cannot write;
 *    another household sees nothing.
 *  - connection_secrets: the secret is a credential — no browser-reachable role
 *    can read the `secret` column; the service role can; a child cannot write.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { asProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_connections_test";
const options = { database: DB };

const HEAD = "11111111-1111-4111-8111-111111111111";
const ADULT = "22222222-2222-4222-8222-222222222222";
const CHILD = "44444444-4444-4444-8444-444444444444";
const OUTSIDER = "33333333-3333-4333-8333-333333333333";

let household = "";
let headMember = "";
let adultMember = "";
let childMember = "";

before(() => {
  buildTestDatabase(DB);
  psql(
    `insert into auth.users (id, email) values ('${HEAD}', 'kunal@example.test'), ('${ADULT}', 'priya@example.test'), ('${CHILD}', 'asmi@example.test'), ('${OUTSIDER}', 'olu@example.test');`,
    options,
  );
  [household, headMember] = asProfile(HEAD, `select household_id || ' ' || member_id from wh.create_household('Chakraborty Home', 'Kunal');`, options).split(" ");
  psql(`insert into public.profiles (id, display_name) values ('${ADULT}', 'Priya'), ('${CHILD}', 'Asmi');`, options);
  adultMember = psql(
    `insert into public.household_members (household_id, profile_id, member_type, display_name) values ('${household}', '${ADULT}', 'adult', 'Priya') returning id;`,
    options,
  );
  psql(`insert into public.household_roles (household_id, member_id, role) values ('${household}', '${adultMember}', 'adult');`, options);
  childMember = psql(
    `insert into public.household_members (household_id, profile_id, member_type, display_name) values ('${household}', '${CHILD}', 'child', 'Asmi') returning id;`,
    options,
  );
  asProfile(OUTSIDER, `select household_id from wh.create_household('Other Home', 'Olu');`, options);
});

let connection = "";

test("an adult member creates a connection; a child and an outsider cannot", () => {
  connection = asProfile(
    ADULT,
    `insert into public.connections (household_id, name, connector_type, params, created_by_member_id) values ('${household}', 'My school', 'browser-automation', '{"url":"https://x.test","username":"u"}', '${adultMember}') returning id;`,
    options,
  ).trim();
  assert.match(connection, /[0-9a-f-]{36}/);
  assert.throws(() =>
    asProfile(
      CHILD,
      `insert into public.connections (household_id, name, connector_type, created_by_member_id) values ('${household}', 'Kid', 'browser-automation', '${childMember}') returning id;`,
      options,
    ),
  );
  assert.throws(() =>
    asProfile(OUTSIDER, `insert into public.connections (household_id, name, connector_type) values ('${household}', 'Sneaky', 'browser-automation') returning id;`, options),
  );
});

test("every member sees connections (incl. a child); another household sees nothing", () => {
  assert.equal(asProfile(HEAD, `select count(*) from public.connections where household_id = '${household}';`, options).trim(), "1");
  assert.equal(asProfile(CHILD, `select count(*) from public.connections where household_id = '${household}';`, options).trim(), "1");
  assert.equal(asProfile(OUTSIDER, `select count(*) from public.connections where household_id = '${household}';`, options).trim(), "0");
});

test("the secret is unreadable from a browser, readable by the service role", () => {
  psql(
    `insert into public.connection_secrets (connection_id, household_id, secret) values ('${connection}', '${household}', '{"password":"s3cr3t"}');`,
    options,
  );
  assert.throws(() => asProfile(ADULT, `select secret from public.connection_secrets where connection_id = '${connection}';`, options), /permission denied|denied for/i);
  assert.equal(psql(`select secret->>'password' from public.connection_secrets where connection_id = '${connection}';`, options).trim(), "s3cr3t");
});

test("an adult replaces a stored secret the way updateConnection does", () => {
  asProfile(ADULT, `update public.connection_secrets set secret = '{"password":"enc:v1:new"}' where household_id = '${household}' and connection_id = '${connection}' returning connection_id;`, options);
  assert.equal(psql(`select secret->>'password' from public.connection_secrets where connection_id = '${connection}';`, options).trim(), "enc:v1:new");
  // An upsert reads the secret column through EXCLUDED, which nobody signed in may: why the update comes first.
  assert.throws(
    () => asProfile(ADULT, `insert into public.connection_secrets (connection_id, household_id, secret) values ('${connection}', '${household}', '{"password":"y"}') on conflict (connection_id) do update set secret = excluded.secret, household_id = excluded.household_id;`, options),
    /permission denied/i,
  );
});

test("a saved secret goes when the web address changes, however it is changed (HOME-71)", () => {
  const stored = () => psql(`select count(*) from public.connection_secrets where connection_id = '${connection}';`, options).trim();
  const point = (params) => asProfile(ADULT, `update public.connections set params = '${JSON.stringify(params)}'::jsonb where id = '${connection}' returning id;`, options);
  const save = () => asProfile(ADULT, `insert into public.connection_secrets (connection_id, household_id, secret) values ('${connection}', '${household}', '{"password":"p"}');`, options);
  // The same site: a new name, page or user keeps it.
  asProfile(ADULT, `update public.connections set name = 'School site' where id = '${connection}' returning id;`, options);
  point({ url: "https://X.test/login?next=1", username: "someone" });
  assert.equal(stored(), "1");
  // Another site, an address made to look the same, and none at all.
  for (const url of ["https://evil.test", "https://x.test@evil.test", "https://x.test\\\\.evil.test", "http://x.test", "https:evil.test", ""]) {
    point({ url: "https://x.test", username: "u" });
    if (stored() === "0") save();
    point({ url, username: "u" });
    assert.equal(stored(), "0", url);
  }
  point({ url: "https://x.test", username: "u" });
  if (stored() === "0") save();
});

test("a child cannot write a secret; another household sees no secret rows", () => {
  assert.throws(() =>
    asProfile(CHILD, `insert into public.connection_secrets (connection_id, household_id, secret) values ('${connection}', '${household}', '{"password":"x"}');`, options),
  );
  assert.equal(asProfile(OUTSIDER, `select count(*) from public.connection_secrets where household_id = '${household}';`, options).trim(), "0");
});

test("an adult adds a page to read for the connection; a child cannot", () => {
  const id = asProfile(
    ADULT,
    `insert into public.portal_scrape_urls (household_id, connection_id, url, kind, created_by) values ('${household}', '${connection}', 'https://x.test/page', 'generic', '${adultMember}') returning id;`,
    options,
  ).trim();
  assert.match(id, /[0-9a-f-]{36}/);
  assert.throws(() =>
    asProfile(
      CHILD,
      `insert into public.portal_scrape_urls (household_id, connection_id, url, kind, created_by) values ('${household}', '${connection}', 'https://x.test/p2', 'generic', '${childMember}') returning id;`,
      options,
    ),
  );
  // Every member (incl. the child) may see which pages are tracked.
  assert.equal(asProfile(CHILD, `select count(*) from public.portal_scrape_urls where connection_id = '${connection}';`, options).trim(), "1");
});

test("the worker can upsert a connection's session and cursor (ON CONFLICT needs a non-partial unique index)", () => {
  // portal_sessions: on conflict (connection_id). A partial unique index can't arbitrate this (42P10).
  const hash = "a".repeat(64);
  psql(`insert into public.portal_sessions (household_id, connection_id, state) values ('${household}', '${connection}', 'connected') on conflict (connection_id) do update set state = excluded.state;`, options);
  psql(`insert into public.portal_sessions (household_id, connection_id, state) values ('${household}', '${connection}', 'reconnect_needed') on conflict (connection_id) do update set state = excluded.state;`, options);
  assert.equal(psql(`select count(*) from public.portal_sessions where connection_id = '${connection}';`, options).trim(), "1");
  assert.equal(psql(`select state from public.portal_sessions where connection_id = '${connection}';`, options).trim(), "reconnect_needed");

  // portal_fetch_cursors: on conflict (connection_id, scrape_url, item_hash).
  psql(`insert into public.portal_fetch_cursors (household_id, connection_id, scrape_url, item_hash) values ('${household}', '${connection}', 'https://x.test/p', '${hash}') on conflict (connection_id, scrape_url, item_hash) do nothing;`, options);
  psql(`insert into public.portal_fetch_cursors (household_id, connection_id, scrape_url, item_hash) values ('${household}', '${connection}', 'https://x.test/p', '${hash}') on conflict (connection_id, scrape_url, item_hash) do nothing;`, options);
  assert.equal(psql(`select count(*) from public.portal_fetch_cursors where connection_id = '${connection}';`, options).trim(), "1");
});

test("an adult can delete a connection, taking its secret with it", () => {
  asProfile(ADULT, `delete from public.connections where household_id = '${household}' and id = '${connection}';`, options);
  assert.equal(psql(`select count(*) from public.connections where id = '${connection}';`, options).trim(), "0");
  assert.equal(psql(`select count(*) from public.connection_secrets where connection_id = '${connection}';`, options).trim(), "0");
});

after(() => {
  psql(`drop database if exists ${DB} with (force);`, { database: "postgres" });
});
