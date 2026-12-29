#!/usr/bin/env node
/**
 * Supabase Auth's Send Email hook as a database function (migration
 * 20261226200000): it queues one signed call to WonderHome and answers at
 * once. The signature is checked here the way the address checks it
 * (`verifySvixSignature`), over the exact text pg_net sends.
 *
 * The test database has no Vault and no pg_net, so stand-ins are made here.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { before, test } from "node:test";

import { asProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_auth_email_queue_test";
const options = { database: DB };
const PROFILE = "11111111-1111-4111-8111-111111111111";
const KEY = Buffer.from("a-key-for-this-test-only-32-bytes").toString("base64");
const EVENT = `{"user": {"email": "ann@example.test", "user_metadata": {"full_name": "आशा O''Neil"}}, "email_data": {"token_hash": "h1", "email_action_type": "signup"}}`;

before(() => {
  buildTestDatabase(DB);
  psql(
    `insert into auth.users (id, email) values ('${PROFILE}', 'rajat@example.test');
     create schema if not exists extensions; create schema vault; create schema net;
     create extension if not exists pgcrypto;
     do $do$ begin
       if to_regprocedure('extensions.hmac(bytea,bytea,text)') is null then
         create function extensions.hmac(bytea, bytea, text) returns bytea language sql as 'select public.hmac($1, $2, $3)';
       end if;
     end $do$;
     create table vault.decrypted_secrets (name text, decrypted_secret text);
     create table net.calls (url text, body jsonb, headers jsonb, timeout_milliseconds int);
     create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
     returns bigint language sql as $$ insert into net.calls values (url, body, headers, timeout_milliseconds) returning 1::bigint $$;`,
    options,
  );
});

test("without its key it says the email could not be sent, and queues nothing", () => {
  assert.equal(psql(`select wh.queue_auth_email('${EVENT}')->'error'->>'http_code';`, options), "500");
  assert.equal(psql("select count(*) from net.calls;", options), "0");
});

test("it queues one call, signed as the address checks it", () => {
  psql(`insert into vault.decrypted_secrets values ('auth_email_hook_key', 'v1,whsec_${KEY}');`, options);
  assert.equal(psql(`select wh.queue_auth_email('${EVENT}');`, options), "{}");
  assert.equal(psql("select count(*) from net.calls;", options), "1");
  const call = JSON.parse(psql("select jsonb_build_object('url', url, 'body', body::text, 'headers', headers, 'timeout', timeout_milliseconds) from net.calls;", options));
  assert.equal(call.url, "https://home.wonderapps.biz/api/v1/auth/email-hook");
  assert.equal(call.timeout, 30000);
  assert.equal(JSON.parse(call.body).user.email, "ann@example.test");
  const { "webhook-id": id, "webhook-timestamp": at, "webhook-signature": signature } = call.headers;
  assert.ok(Math.abs(Date.now() / 1000 - Number(at)) < 60);
  assert.equal(signature, `v1,${createHmac("sha256", Buffer.from(KEY, "base64")).update(`${id}.${at}.${call.body}`).digest("base64")}`);
});

test("no browser role may call it", () => {
  for (const role of ["anon", "authenticated", "service_role"]) {
    assert.equal(psql(`select has_function_privilege('${role}', 'wh.queue_auth_email(jsonb)', 'execute');`, options), "f");
  }
  assert.throws(() => asProfile(PROFILE, "select wh.queue_auth_email('{}');", options));
});
