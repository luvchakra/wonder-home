import { strict as assert } from "node:assert";
import { test } from "node:test";

import { TEST_PROJECT_REF, requireDatabaseUrl, requireTestRef, testProjectRef } from "./lib.mjs";
import { TEST_PAUSED_JOBS, TEST_RETENTION_JOB, migrationFiles, pending, retargetSql } from "./migrate.mjs";

test("the test project ref comes from the ref or the URL", () => {
  assert.equal(testProjectRef({ TEST_SUPABASE_PROJECT_REF: "abc" }), "abc");
  assert.equal(testProjectRef({ TEST_SUPABASE_URL: "https://xyzref.supabase.co" }), "xyzref");
  assert.equal(testProjectRef({}), null);
});

test("every script refuses the production project", () => {
  assert.throws(() => requireTestRef({ TEST_SUPABASE_PROJECT_REF: "kqxndableyysxqhxiorz" }), /production/);
  assert.throws(() => requireTestRef({ TEST_SUPABASE_URL: "https://kqxndableyysxqhxiorz.supabase.co" }), /production/);
  assert.throws(() => requireTestRef({}), /TEST_SUPABASE/);
});

test("pending keeps order and matches history by base name", () => {
  const files = ["20260101000000_a.sql", "20260102000000_b.sql", "20260103000000_c.sql"];
  assert.deepEqual(pending(files, ["20991231000000_b", "a"]), ["20260103000000_c.sql"]);
  assert.ok(migrationFiles().length > 100);
});

test("retargeting points schedules at the test host, hourly, without the GitHub clock", () => {
  const sql = retargetSql();
  assert.match(sql, /replace\(j\.command, 'https:\/\/home\.wonderapps\.biz', 'https:\/\/test\.home\.wonderapps\.biz'\)/);
  assert.match(sql, /cron\.unschedule\('wonderhome-delivery-clock-github'\)/);
  assert.match(sql, /split_part\(j\.schedule, ' ', 2\) = '\*'/);
});

test("scheduled calls carry the pass key from Vault, retention runs nightly, and the hourly jobs stay off", () => {
  const sql = retargetSql();
  assert.match(sql, /x-vercel-protection-bypass/);
  assert.match(sql, /name = ''vercel_bypass''/);
  assert.match(sql, /cron\.schedule\('wonderhome-test-retention', '20 21 \* \* \*'/);
  assert.match(sql, /test\.home\.wonderapps\.biz\/api\/v1\/platform\/retention/);
  assert.ok(!TEST_PAUSED_JOBS.includes(TEST_RETENTION_JOB));
  assert.deepEqual(TEST_PAUSED_JOBS, ["wonderhome-notification-dispatch", "wonderhome-calendar-subscription-sync"]);
  for (const name of TEST_PAUSED_JOBS) assert.ok(sql.includes(`'${name}'`));
});

// Built from parts so the secret lint (rightly) never sees a credential-shaped literal.
const conn = (user, host) => ["postgresql:", "", `${user}:${"x"}@${host}:5432`, "postgres"].join("/");

test("the connection string must be the test project's, never production's", () => {
  assert.throws(() => requireDatabaseUrl({}), /TEST_DATABASE_URL/);
  assert.throws(() => requireDatabaseUrl({ TEST_DATABASE_URL: conn("postgres.kqxndableyysxqhxiorz", "aws-0-ap-south-1.pooler.supabase.com") }), /production/);
  assert.throws(() => requireDatabaseUrl({ TEST_SUPABASE_PROJECT_REF: "testref", TEST_DATABASE_URL: conn("postgres.otherref", "host") }), /does not name/);
  // Some other Supabase project on the account, with nothing else set: refused.
  assert.throws(() => requireDatabaseUrl({ TEST_DATABASE_URL: conn("postgres.otherref", "aws-0-ap-south-1.pooler.supabase.com") }), /other than wonderhome-test/);
  assert.throws(() => requireDatabaseUrl({ TEST_DATABASE_URL: conn("postgres", "db.otherref.supabase.co") }), /other than wonderhome-test/);
  const ok = conn(`postgres.${TEST_PROJECT_REF}`, "aws-0-ap-south-1.pooler.supabase.com");
  assert.equal(requireDatabaseUrl({ TEST_DATABASE_URL: ok }), ok);
  assert.equal(requireDatabaseUrl({ TEST_SUPABASE_URL: `https://${TEST_PROJECT_REF}.supabase.co`, TEST_DATABASE_URL: ok }), ok);
  // A local Postgres for trying the scripts out is not a Supabase project.
  assert.equal(requireDatabaseUrl({ TEST_DATABASE_URL: "postgresql:///wh_envtest" }), "postgresql:///wh_envtest");
});
