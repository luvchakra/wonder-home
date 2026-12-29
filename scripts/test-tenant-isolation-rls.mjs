#!/usr/bin/env node
/**
 * Tenant isolation coverage (stories 15-002, 19-002).
 *
 * The per-feature tests assert that the tables we thought about are protected.
 * This one asserts it about every table that exists, so a table added later
 * without RLS, without policies or without a household_id fails CI on the
 * migration that introduces it rather than in production months afterwards.
 *
 * It reads the live catalogue instead of a checked-in list, which is the point:
 * a list would have to be remembered, and remembering is the failure mode.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { asProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_isolation_test";
const options = { database: DB };

/**
 * Tables that legitimately hold no household_id, each for a stated reason.
 * Kept in step with scripts/lint-migration-schema.mjs.
 */
const NON_TENANT_TABLES = new Set([
  "households", // the tenant root; its own id IS the household id
  "profiles", // a person, who may belong to several households
  "plans", // platform-level plan catalogue
  "plan_features", // what a plan allows; a property of the plan, not of a tenant
  "plan_policy_events", // staff changes to a plan's usage policy; a plan belongs to no household
  "entitlement_experiments", // an experiment spans every household on the plans it names; assignment is computed, not stored
  "entitlement_experiment_events", // staff changes to an experiment; platform-level like the experiment itself
  "platform_admins", // the separate platform-admin boundary
  "homesend_share_handoffs", // a share sheet staged before sign-in; no household is known yet
  "rate_limit_counters", // counters keyed by bucket and subject (member, household or IP hash); some subjects have no household
  "plan_prices", // what a plan costs; a property of the plan, like plan_features
  "payment_provider_plans", // which provider plan backs a price; server-only configuration of the catalogue
  "public_holidays", // a sourced, read-only list of a country's holidays; the same for every household
  "billing_reconciliation_runs", // one reconciliation pass per provider across every household; its findings carry household_id
  "grocery_catalog", // the shared grocery catalog (HomeFood 25-006): every household reads it, none writes it
  "recipe_catalog", // WonderHome's recipe catalog (HomeFood 25-022): every household reads it, only the seed writes it
  "recipe_catalog_ingredients", // each catalog dish's ingredients, the same platform data
  "usda_foods", // USDA FoodData Central reference foods; a member reads one only once a curated item links to it
  "ifct_foods", // IFCT 2017 (ICMR-NIN) Indian reference foods, linked from the catalog; every member reads
  "companion_sayings", // the cat's sayings (08-021): WonderHome's own list every member reads and none writes
  "careers_settings", // the one WonderWorks career-site key setting (17-010); platform-level, service role only
  "platform_settings", // non-secret platform switches (landing variant); public read, service-role write
  "platform_setting_events", // append-only audit of those switches; service role only
  "careers_key_events", // every save and clear of that key; platform-level like the setting, service role only
  "instamart_oauth_clients", // the OAuth client Swiggy registered for this deployment's redirect URI (25-032); service role only
  "platform_config", // settings staff saved instead of Vercel (16-010); platform-level, secrets only in Vault, service role only
  "platform_brand_files", // the logo and icons saved in Platform admin → Branding (16-018); platform-level, service role only (test-brand-files-rls.mjs)
  "ai_key_alerts", // keyed by an API key's fingerprint (one key may serve the platform or several households); matched to households at read time; service role only
  "feedback_tickets", // which messages became customer tickets (16-023): an id, a state and a ticket number, no words, person or home; service role only (test-feedback-tickets-rls.mjs)
  "trivia_pool", // Kids Trivia generated cards (08-035): made from a topic word and an age band only; every member reads, the server writes
  "platform_job_heartbeats", // when each background step last ran on the GitHub runner (2026-11-07); platform-level, counts only, service role only
  "member_sources", // where an account came from (HOME-99), saved at sign-up; each person reads only their own (test-member-sources-rls.mjs)
  "terms_acceptances", // which terms an account agreed to at sign-up (HOME-34), keyed by the account, before any household exists; each person reads only their own (test-terms-acceptances-rls.mjs)
]);

const ALICE = "11111111-1111-4111-8111-111111111111";
const MALLORY = "22222222-2222-4222-8222-222222222222";

let aliceHousehold = "";
let malloryHousehold = "";
let tables = [];

before(() => {
  buildTestDatabase(DB);
  psql(
    `insert into auth.users (id, email) values
       ('${ALICE}', 'alice@example.test'),
       ('${MALLORY}', 'mallory@example.test');`,
    options,
  );

  [aliceHousehold] = asProfile(
    ALICE,
    `select household_id || ' ' || member_id from wh.create_household('Alice Home', 'Alice');`,
    options,
  ).split(" ");
  [malloryHousehold] = asProfile(
    MALLORY,
    `select household_id || ' ' || member_id from wh.create_household('Mallory Home', 'Mallory');`,
    options,
  ).split(" ");

  tables = psql(
    `select tablename from pg_tables where schemaname = 'public' order by tablename;`,
    options,
  )
    .split("\n")
    .filter(Boolean);
});

after(() => {
  psql(`drop database if exists ${DB}`, { database: "postgres" });
});

test("there is something to check", () => {
  assert.ok(tables.length >= 7, `expected the schema to have tables, saw ${tables.length}`);
});

test("every public table has row level security enabled", () => {
  const unprotected = psql(
    `select c.relname from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
     order by c.relname;`,
    options,
  )
    .split("\n")
    .filter(Boolean);

  assert.deepEqual(unprotected, [], `tables without RLS: ${unprotected.join(", ")}`);
});

test("every public table has at least one policy", () => {
  const withoutPolicies = tables.filter(
    (table) =>
      psql(
        `select count(*) from pg_policies where schemaname = 'public' and tablename = '${table}';`,
        options,
      ) === "0",
  );

  // audit_events is intentionally read-only from the client, but it still has a
  // SELECT policy; a table with no policy at all is unreachable or unprotected.
  assert.deepEqual(withoutPolicies, [], `tables with no policy: ${withoutPolicies.join(", ")}`);
});

test("every household-owned table carries household_id", () => {
  const missing = tables
    .filter((table) => !NON_TENANT_TABLES.has(table))
    .filter(
      (table) =>
        psql(
          `select count(*) from information_schema.columns
           where table_schema = 'public' and table_name = '${table}'
             and column_name = 'household_id';`,
          options,
        ) === "0",
    );

  assert.deepEqual(missing, [], `tenant tables without household_id: ${missing.join(", ")}`);
});

test("no table leaks rows across the household boundary", () => {
  const leaking = [];

  for (const table of tables) {
    if (NON_TENANT_TABLES.has(table)) continue;

    // Everything Mallory can see must belong to Mallory's household.
    const foreign = asProfile(
      MALLORY,
      `select count(*) from public.${table} where household_id <> '${malloryHousehold}';`,
      options,
    );
    if (foreign !== "0") leaking.push(`${table} (${foreign} foreign rows)`);
  }

  assert.deepEqual(leaking, [], `tables leaking across households: ${leaking.join(", ")}`);
});

test("the tenant root itself is scoped to the caller's own households", () => {
  const visible = asProfile(MALLORY, `select id from public.households order by id;`, options)
    .split("\n")
    .filter(Boolean);

  assert.deepEqual(visible, [malloryHousehold]);
  assert.notEqual(malloryHousehold, aliceHousehold);
});

test("a profile is visible only to itself and to people who share a household", () => {
  const visible = asProfile(MALLORY, `select id from public.profiles order by id;`, options)
    .split("\n")
    .filter(Boolean);

  assert.deepEqual(visible, [MALLORY], "another household's profile was readable");
});

test("every SECURITY DEFINER function pins its search_path", () => {
  const unpinned = psql(
    `select p.proname from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'wh')
       and p.prosecdef
       and not exists (
         select 1 from unnest(coalesce(p.proconfig, array[]::text[])) cfg
         where cfg like 'search_path=%'
       )
     order by p.proname;`,
    options,
  )
    .split("\n")
    .filter(Boolean);

  assert.deepEqual(unpinned, [], `SECURITY DEFINER without search_path: ${unpinned.join(", ")}`);
});

test("the wh helper schema is not reachable by an anonymous caller", () => {
  let denied = false;
  try {
    psql(`set role anon; select wh.is_member('${aliceHousehold}');`, options);
  } catch {
    denied = true;
  }
  assert.ok(denied, "anon could call a household scope helper");
});
