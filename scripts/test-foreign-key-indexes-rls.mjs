#!/usr/bin/env node
/**
 * Every foreign key in the schema can be looked up by index.
 *
 * Without one, deleting the row it points at reads the whole table, once per
 * row deleted: "Reset home" passed the statement limit that way on 2026-12-23.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_fk_index_test";
const options = { database: DB };

const UNINDEXED = `
  select c.conrelid::regclass || ' (' || (
           select string_agg(a.attname, ', ' order by k.ord)
           from unnest(c.conkey) with ordinality k(num, ord)
           join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.num) || ')'
  from pg_constraint c
  join pg_attribute first on first.attrelid = c.conrelid and first.attnum = c.conkey[1]
  where c.contype = 'f' and c.connamespace = 'public'::regnamespace
    and not exists (
      select 1 from pg_index i
      where i.indrelid = c.conrelid and i.indisvalid
        and (i.indkey::int2[])[0:cardinality(c.conkey) - 1] @> c.conkey
        and (i.indpred is null or pg_get_expr(i.indpred, i.indrelid) = format('(%I IS NOT NULL)', first.attname)))
  order by 1;`;

before(() => buildTestDatabase(DB));

test("every foreign key has an index that starts with its columns", () => {
  assert.equal(psql(UNINDEXED, options), "");
});

test("the check notices one that has none, or only a partial one", () => {
  const found = psql(
    `begin;
     create table public.fk_probe (household_id uuid not null references public.households (id), done boolean);
     create index fk_probe_idx on public.fk_probe (household_id) where done;
     ${UNINDEXED}
     rollback;`,
    options,
  );
  assert.equal(found, "fk_probe (household_id)");
});

test("Reset home has its own, longer statement limit", () => {
  const settings = psql("select array_to_string(proconfig, ',') from pg_proc where oid = 'public.reset_household(uuid, uuid, text)'::regprocedure;", options);
  assert.match(settings, /statement_timeout=60s/);
});
