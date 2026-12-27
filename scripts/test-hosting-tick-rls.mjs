#!/usr/bin/env node
/**
 * The database calls the site only when there is something for it to do
 * (migration 20261227180000, HUB-65). Reminders depend on this answering
 * "yes" whenever GitHub has gone quiet, so every way it can go quiet is here.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_hosting_tick_test";
const options = { database: DB };
const needed = (job) => psql(`select wh.hosting_tick_needed('${job}');`, options);
const STEPS = [
  "delivery.stages", "delivery.health", "delivery.due", "delivery.notices", "delivery.proposals", "delivery.stale", "delivery.senders", "delivery.key-alert", "delivery.digests",
  "clock.context-warm", "clock.knowledge", "clock.homesend-archive", "clock.homesend-tidy", "clock.homesend-deadlines", "clock.homebrain-sleep", "clock.trivia-refill", "calendar-sync",
];
const allFresh = () =>
  psql(
    `delete from public.jobs; delete from public.platform_job_heartbeats;
     insert into public.platform_job_heartbeats (step, runner, last_ok_at) values ${STEPS.map((step) => `('${step}', 'github', now() - interval '6 minutes')`).join(", ")};`,
    options,
  );

before(() => buildTestDatabase(DB));

test("with no heartbeat at all, as on the test environment, the site is called", () => {
  assert.equal(needed("dispatch"), "t");
  assert.equal(needed("calendar-sync"), "t");
});

test("while GitHub is keeping up it isn't", () => {
  allFresh();
  assert.equal(needed("dispatch"), "f");
  assert.equal(needed("calendar-sync"), "f");
});

test("one stale step is enough, each on its own minutes", () => {
  allFresh();
  psql("update public.platform_job_heartbeats set last_ok_at = now() - interval '16 minutes' where step = 'delivery.due';", options);
  assert.equal(needed("dispatch"), "t");
  assert.equal(needed("calendar-sync"), "f");
  allFresh();
  psql("update public.platform_job_heartbeats set last_ok_at = now() - interval '20 minutes' where step = 'clock.homebrain-sleep';", options);
  assert.equal(needed("dispatch"), "f");
  psql("update public.platform_job_heartbeats set last_ok_at = now() - interval '31 minutes' where step = 'clock.homebrain-sleep';", options);
  assert.equal(needed("dispatch"), "t");
  allFresh();
  psql("update public.platform_job_heartbeats set last_ok_at = now() - interval '46 minutes' where step = 'calendar-sync';", options);
  assert.equal(needed("calendar-sync"), "t");
});

test("a step missing, failed since the start, done by hand or dated far ahead is not GitHub keeping up", () => {
  for (const change of [
    "delete from public.platform_job_heartbeats where step = 'delivery.digests'",
    "update public.platform_job_heartbeats set last_ok_at = null where step = 'delivery.digests'",
    "update public.platform_job_heartbeats set runner = 'manual' where step = 'delivery.digests'",
    "update public.platform_job_heartbeats set last_ok_at = now() + interval '1 hour' where step = 'delivery.digests'",
  ]) {
    allFresh();
    psql(`${change};`, options);
    assert.equal(needed("dispatch"), "t", change);
  }
});

test("a retry that is due, or whose worker died, calls the site; a later or finished one doesn't", () => {
  for (const [values, answer] of [
    ["'pending', now() - interval '1 minute', null", "t"],
    ["'pending', now() + interval '1 hour', null", "f"],
    ["'claimed', now(), now() - interval '1 minute'", "t"],
    ["'claimed', now(), now() + interval '1 minute'", "f"],
    ["'succeeded', now(), null", "f"],
  ]) {
    allFresh();
    psql(`insert into public.jobs (kind, status, run_after, claimed_until) values ('whatsapp.process', ${values});`, options);
    assert.equal(needed("dispatch"), answer, values);
    assert.equal(needed("calendar-sync"), "f");
  }
});

test("a job it doesn't know is called, and no app role may ask", () => {
  allFresh();
  assert.equal(needed("something-else"), "t");
  for (const role of ["anon", "authenticated", "service_role"]) {
    assert.equal(psql(`select has_function_privilege('${role}', 'wh.hosting_tick_needed(text)', 'execute');`, options), "f");
  }
});
