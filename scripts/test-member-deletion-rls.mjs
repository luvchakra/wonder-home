#!/usr/bin/env node
/**
 * "Have your data deleted", and handing over ownership.
 *
 *   - every reference to a household member in the schema is classified exactly
 *     once in packages/core/src/privacy/member-deletion.json, and its removed
 *     and unassigned lists are the database's own, so a new feature cannot
 *     quietly keep somebody's data after they asked for it to go;
 *   - in a home with a made-up row in every household table for two people,
 *     deleting one leaves none of their rows, and every row of the other
 *     person, and of another household, byte for byte as it was;
 *   - what they sent in goes, and a shared bill keeps its record;
 *   - only the service role may carry one out, only a matured pending request;
 *   - an owner is refused while another adult signs in or a provider still
 *     charges, and otherwise the home closes: nothing is left in it but its
 *     billing history, metering and audit trail, naming nobody;
 *   - only the owner can hand the home over, to an adult who can sign in, and
 *     no Admin can name themselves the owner.
 *
 * Made-up data only, in a throwaway database.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";

import { asProfile, psql } from "./lib/db.mjs";
import { buildTestDatabase } from "./setup-test-db.mjs";

const DB = process.env.WH_TEST_DB ?? "wonderhome_member_deletion_test";
const EVERY = `${DB}_every_table`;
const options = { database: DB };
const every = { database: EVERY };
const MANIFEST = JSON.parse(readFileSync(new URL("../packages/core/src/privacy/member-deletion.json", import.meta.url), "utf8"));

const OWNER = "c1111111-1111-4111-8111-111111111111";
const LEAVER = "c2222222-2222-4222-8222-222222222222";
const ADMIN = "c3333333-3333-4333-8333-333333333333";
const ADULT = "c4444444-4444-4444-8444-444444444444";
const CHILD = "c5555555-5555-4555-8555-555555555555";
const OUTSIDER = "c6666666-6666-4666-8666-666666666666";

const asService = (sql, on = options) => psql(`set role service_role;\n${sql}`, on);
const lines = (value) => value.split("\n").filter(Boolean);

function profile(id, name, on = options) {
  psql(`insert into auth.users (id, email) values ('${id}', '${name.toLowerCase()}@example.test'); insert into public.profiles (id, display_name) values ('${id}', '${name}') on conflict do nothing;`, on);
}

function household(ownerProfile, name, on = options) {
  const [id, owner] = asProfile(ownerProfile, `select household_id || ' ' || member_id from wh.create_household('${name}', 'Owner');`, on).split(" ");
  return { id, owner };
}

function member(home, profileId, name, { type = "adult", role = "adult" } = {}, on = options) {
  const id = psql(
    `insert into public.household_members (household_id, profile_id, member_type, display_name) values ('${home}', ${profileId ? `'${profileId}'` : "null"}, '${type}', '${name}') returning id;`,
    on,
  );
  psql(`insert into public.household_roles (household_id, member_id, role) values ('${home}', '${id}', '${role}');`, on);
  return id;
}

function request(home, memberId, { due = true, status = "pending" } = {}, on = options) {
  return psql(
    `insert into public.privacy_requests (household_id, requested_by_member_id, subject_member_id, kind, status, acts_at)
     values ('${home}', '${memberId}', '${memberId}', 'deletion', '${status}', now() ${due ? "- interval '1 minute'" : "+ interval '3 days'"}) returning id;`,
    on,
  );
}

const fulfil = (id, on = options) => JSON.parse(asService(`select public.fulfill_member_deletion('${id}');`, on));

before(() => {
  buildTestDatabase(DB);
  buildTestDatabase(EVERY);
});

after(() => {
  for (const name of [DB, EVERY]) psql(`drop database if exists ${name}`, { database: "postgres" });
});

test("every reference to a member is classified exactly once, and the lists match the database", () => {
  const schema = lines(
    psql(
      `select c.conrelid::regclass || '.' || a.attname from pg_constraint c
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey) and a.attname <> 'household_id'
       where c.contype = 'f' and c.confrelid = 'public.household_members'::regclass order by 1;`,
      options,
    ),
  );
  const listed = [...MANIFEST.removed, ...MANIFEST.unassigned, ...Object.keys(MANIFEST.kept)];
  assert.deepEqual(listed.filter((entry, index) => listed.indexOf(entry) !== index), [], "listed twice in member-deletion.json");
  assert.deepEqual(schema.filter((entry) => !listed.includes(entry)), [], "new reference(s) to a member: say in packages/core/src/privacy/member-deletion.json whether deleting a person removes, unassigns or keeps them");
  assert.deepEqual(listed.filter((entry) => !schema.includes(entry)), [], "member-deletion.json names references the schema no longer has");
  assert.deepEqual([...MANIFEST.removed].sort(), lines(psql(`select unnest(wh.member_deletion_removed());`, options)).sort());
  assert.deepEqual([...MANIFEST.unassigned].sort(), lines(psql(`select unnest(wh.member_deletion_unassigned());`, options)).sort());
});

/**
 * One row in every household table for one person: every column that names a
 * member names them. Checks are dropped and triggers held while seeding (a
 * made-up row can't satisfy 190 tables' rules); the deletion itself runs with
 * the other triggers and foreign keys on. The real-home test below has them all.
 */
const FILL = `
do $drop$ declare c record; begin
  for c in select conrelid::regclass t, conname from pg_constraint k join pg_class r on r.oid = k.conrelid
           where k.contype = 'c' and r.relnamespace = 'public'::regnamespace loop
    execute format('alter table %s drop constraint %I', c.t, c.conname);
  end loop;
  -- A made-up parent id would fail "is this pet in this household"; those checks aren't what is under test.
  for c in select tgrelid::regclass t, tgname as conname from pg_trigger where not tgisinternal and tgname ~ '(valid|same_household|in_household)$' loop
    execute format('drop trigger %I on %s', c.conname, c.t);
  end loop;
end $drop$;
create function public.test_fill(p_household uuid, p_member uuid) returns void language plpgsql as $fn$
declare t text; a record; cols text; vals text;
begin
  for t in select * from wh.household_tables() loop
    continue when t in ('household_members', 'privacy_requests');
    cols := ''; vals := '';
    for a in
      select att.attname, att.attnotnull, format_type(att.atttypid, null) typ, d.adbin is not null has_default,
        exists (select 1 from pg_constraint k where k.contype = 'f' and k.conrelid = att.attrelid and k.confrelid = 'public.household_members'::regclass and k.conkey = array[att.attnum]) is_member
      from pg_attribute att left join pg_attrdef d on d.adrelid = att.attrelid and d.adnum = att.attnum
      where att.attrelid = format('public.%I', t)::regclass and att.attnum > 0 and not att.attisdropped and att.attgenerated = ''
    loop
      continue when not (a.attname = 'household_id' or a.is_member or (a.attnotnull and not a.has_default));
      cols := cols || format(', %I', a.attname);
      vals := vals || ', ' || case
        when a.attname = 'household_id' then quote_literal(p_household)
        when a.is_member then quote_literal(p_member)
        when a.typ = 'uuid' then 'gen_random_uuid()'
        when a.typ = 'text' then 'md5(random()::text)'
        when a.typ in ('jsonb', 'json') then quote_literal('{}')
        when a.typ = 'boolean' then 'false'
        when a.typ in ('timestamp with time zone', 'date') then 'now()'
        when a.typ like 'time without%' then quote_literal('08:00')
        when a.typ = 'bytea' then quote_literal('x')
        when a.typ like '%[]' then quote_literal('{}')
        else '1' end;
    end loop;
    execute format('insert into public.%I (%s) values (%s) on conflict do nothing', t, substr(cols, 3), substr(vals, 3));
  end loop;
end $fn$;`;

/** Every row of one household, each prefixed with its table. */
function rows(home, on) {
  const tables = lines(psql(`select * from wh.household_tables();`, on));
  const union = tables.map((table) => `select '${table}' t, to_jsonb(x)::text r from public.${table} x where household_id = '${home}'`).join(" union all ");
  return lines(psql(`select t || '|' || r from (${union}) s order by 1;`, on));
}

test("with a row in every table: all of one person's go, nobody else's changes", () => {
  profile(OWNER, "Asha", every);
  profile(LEAVER, "Ravi", every);
  profile(ADULT, "Meera", every);
  profile(OUTSIDER, "Bina", every);
  const home = household(OWNER, "Sharma Home", every);
  const other = household(OUTSIDER, "Banerjee Home", every);
  const leaver = member(home.id, LEAVER, "Ravi", {}, every);
  const stayer = member(home.id, ADULT, "Meera", {}, every);
  psql(`${FILL}\nset session_replication_role = replica;\ndelete from public.household_roles where role <> 'head';
        select public.test_fill('${home.id}', '${stayer}'); select public.test_fill('${home.id}', '${leaver}'); select public.test_fill('${other.id}', '${other.owner}');
        delete from public.household_context; delete from public.knowledge_outbox;`, every);
  const id = request(home.id, leaver, {}, every);

  const mentions = (row) => row.includes(leaver);
  const before = rows(home.id, every);
  const otherBefore = rows(other.id, every);
  for (const pair of MANIFEST.removed) {
    const [table, column] = pair.split(".");
    for (const [who, id] of [["leaver", leaver], ["stayer", stayer]]) assert.notEqual(psql(`select count(*) from public.${table} where ${column} = '${id}';`, every), "0", `${pair} has no row for the ${who}, so it proves nothing`);
  }

  const result = fulfil(id, every);
  assert.equal(result.member_id, leaver);
  assert.equal(result.account_deleted, true);

  for (const pair of [...MANIFEST.removed, ...MANIFEST.unassigned]) {
    const [table, column] = pair.split(".");
    assert.equal(psql(`select count(*) from public.${table} where ${column} = '${leaver}';`, every), "0", `${pair} still names them`);
  }

  // Every row that never named them is still there, unchanged. Tables the job itself writes to only gain rows.
  const now = new Set(rows(home.id, every));
  const lost = before.filter((row) => !mentions(row) && !now.has(row));
  assert.deepEqual(lost, [], "a row that wasn't theirs was changed or removed");
  assert.deepEqual(rows(other.id, every), otherBefore, "another household changed");
});

test("a real home: contact details, health, chats and what they sent go; shared records stay", () => {
  for (const [id, name] of [[OWNER, "Asha"], [LEAVER, "Ravi"], [ADMIN, "Arun"], [ADULT, "Meera"], [CHILD, "Anu"], [OUTSIDER, "Bina"]]) profile(id, name);
  const home = household(OWNER, "Sharma Home");
  const leaver = member(home.id, LEAVER, "Ravi", { role: "administrator" });
  const stayer = member(home.id, ADULT, "Meera");
  psql(
    `update public.household_members set date_of_birth = '1984-05-02', gender = 'male', notes = 'Allergic to dust', avatar_path = '${home.id}/${leaver}/a.jpg' where id = '${leaver}';
     insert into public.household_member_phones (household_id, member_id, phone) values ('${home.id}', '${leaver}', '+919800000001'), ('${home.id}', '${stayer}', '+919800000002');
     insert into public.household_member_emails (household_id, member_id, email) values ('${home.id}', '${leaver}', 'ravi.home@example.test'), ('${home.id}', '${stayer}', 'meera.home@example.test');
     insert into public.health_records (household_id, member_id, label, record_type, file_path) values
       ('${home.id}', '${leaver}', 'Ravi blood test', 'lab_result', '${home.id}/ravi.pdf'), ('${home.id}', '${stayer}', 'Meera blood test', 'lab_result', '${home.id}/meera.pdf');
     insert into public.memories (household_id, scope, member_id, category, key, value, source_type) values ('${home.id}', 'member', '${leaver}', 'preference', 'tea', '"masala"', 'conversation');`,
    options,
  );
  const bill = psql(`insert into public.obligations (household_id, name, responsible_member_id) values ('${home.id}', 'Electricity', '${leaver}') returning id;`, options);
  const shared = psql(`insert into public.family_events (household_id, title, starts_at, ends_at, owner_member_id) values ('${home.id}', 'Picnic', now(), now() + interval '1 hour', '${leaver}') returning id;`, options);
  psql(`insert into public.family_events (household_id, title, starts_at, ends_at, owner_member_id, visibility) values ('${home.id}', 'Ravi private', now(), now() + interval '1 hour', '${leaver}', 'private'), ('${home.id}', 'Meera private', now(), now() + interval '1 hour', '${stayer}', 'private');`, options);
  const item = (by, extra) => psql(`insert into public.home_send_items (household_id, source, raw_text, file_path, created_by_member_id, sender_address) values ('${home.id}', ${extra.source}, ${extra.text ?? "null"}, ${extra.file ?? "null"}, ${by ? `'${by}'` : "null"}, ${extra.from ?? "null"}) returning id;`, options);
  const change = (intake, domain, entity, by) => psql(`insert into public.homesend_changes (household_id, intake_id, domain, entity_id, created_by_member_id, confirmation_state, evidence) values ('${home.id}', '${intake}', '${domain}', '${entity}', '${by}', 'unconfirmed', '{"quote":"Ravi wrote this"}');`, options);
  const billText = item(leaver, { source: "'pasted_text'", text: "'Ravi says electricity is due'" });
  change(billText, "bill", bill, leaver);
  const billPhoto = item(leaver, { source: "'manual_upload'", file: `'${home.id}/bill.jpg'` });
  change(billPhoto, "bill", bill, leaver);
  const eventVoice = item(leaver, { source: "'audio_note'", file: `'${home.id}/voice.m4a'` });
  change(eventVoice, "event", shared, leaver);
  const loose = item(leaver, { source: "'manual_upload'", file: `'${home.id}/loose.jpg'` });
  const mailed = item(null, { source: "'email'", text: "'From Ravi by mail'", from: "'Ravi@Example.test'" });
  const record = psql(`select id from public.health_records where member_id = '${leaver}';`, options);
  const sentForHim = item(stayer, { source: "'manual_upload'", file: `'${home.id}/ravi-report.pdf'` });
  change(sentForHim, "health_document", record, stayer);
  const hers = item(stayer, { source: "'pasted_text'", text: "'Meera sent this'" });
  psql(`insert into public.notifications (household_id, recipient_member_id, type, thread_key, title, body, source_id) values ('${home.id}', '${stayer}', 'action', 't1', 'Ravi report', 'x', '${record}'), ('${home.id}', '${stayer}', 'action', 't2', 'Pay', 'Electricity', '${bill}');`, options);
  for (const who of [leaver, stayer]) {
    const session = psql(`insert into public.conversation_sessions (household_id, member_id, channel) values ('${home.id}', '${who}', 'text') returning id;`, options);
    psql(`insert into public.conversation_messages (household_id, session_id, role, content) values ('${home.id}', '${session}', 'member', 'Hello from ${who}');`, options);
  }

  const result = fulfil(request(home.id, leaver));
  assert.equal(result.account_deleted, true);

  const text = rows(home.id, options).join("\n");
  for (const trace of ["+919800000001", "ravi.home@", "Ravi", "1984-05-02", "masala", "Allergic", `Hello from ${leaver}`, "ravi-report"]) {
    const holders = lines(text).filter((row) => row.includes(trace) && !row.startsWith("privacy_file_removals|"));
    assert.deepEqual(holders.map((row) => row.split("|")[0]), [], `"${trace}" is still held`);
  }
  assert.equal(psql(`select count(*) from auth.users where id = '${LEAVER}';`, options), "0");
  assert.equal(psql(`select count(*) from public.profiles where id = '${LEAVER}';`, options), "0");

  for (const kept of ["+919800000002", "meera.home@", "Meera blood test", "Meera private", "Meera sent this", `Hello from ${stayer}`, "Picnic", "Electricity"]) {
    assert.ok(text.includes(kept), `"${kept}" belongs to somebody else and is gone`);
  }
  assert.equal(psql(`select responsible_member_id is null from public.obligations where id = '${bill}';`, options), "t");
  // The bill keeps its Checking marks, and its photo; the words and the voice note go.
  assert.equal(psql(`select count(*) from public.homesend_changes where entity_id = '${bill}' and confirmation_state = 'unconfirmed';`, options), "2");
  assert.equal(psql(`select raw_text from public.home_send_items where id = '${billText}';`, options), "Removed");
  assert.equal(psql(`select file_path from public.home_send_items where id = '${billPhoto}';`, options), `${home.id}/bill.jpg`);
  assert.equal(psql(`select count(*) from public.home_send_items where id in ('${loose}', '${mailed}', '${sentForHim}');`, options), "0");
  assert.equal(psql(`select count(*) from public.home_send_items where id = '${hers}';`, options), "1");
  assert.deepEqual(
    lines(psql(`select bucket || '/' || path from public.privacy_file_removals order by 1;`, options)),
    [`avatars/${home.id}/${leaver}/a.jpg`, `health-records/${home.id}/ravi.pdf`, `home-send/${home.id}/loose.jpg`, `home-send/${home.id}/ravi-report.pdf`, `home-send/${home.id}/voice.m4a`].sort(),
  );
  assert.equal(asProfile(OWNER, `select count(*) from public.privacy_requests where status = 'completed';`, options), "1");
  assert.equal(psql(`select count(*) from public.audit_events where event_type = 'privacy.deletion_fulfilled' and target_id = '${leaver}';`, options), "1");
});

/** Two homes with a row in every table: one closes with its owner, the other must not notice. */
test("an owner nobody can take over from: the home closes, and only that home", () => {
  const [SOLE, KID, HELPER, SHARED_KID] = ["d1", "d2", "d3", "d4"].map((prefix) => `${prefix}111111-1111-4111-8111-111111111111`);
  for (const [id, name] of [[SOLE, "Devika"], [KID, "Kabir"], [HELPER, "Lata"], [SHARED_KID, "Nila"]]) profile(id, name, every);
  const home = household(SOLE, "Rao Home", every);
  const other = psql(`select id from public.households where name = 'Banerjee Home';`, every);
  member(home.id, KID, "Kabir", { type: "child", role: "child" }, every);
  member(home.id, HELPER, "Lata", { type: "helper", role: "helper" }, every);
  member(home.id, SHARED_KID, "Nila", { type: "child", role: "child" }, every);
  member(other, SHARED_KID, "Nila", { type: "child", role: "child" }, every);
  member(home.id, null, "Grandma", {}, every);
  psql(`set session_replication_role = replica;
        select public.test_fill('${home.id}', '${home.owner}');
        insert into storage.objects (bucket_id, name) values
          ('home-send', '${home.id}/bill.jpg'), ('health-records', '${home.id}/deep/er/scan.pdf'), ('avatars', '${home.id}/${home.owner}/me.jpg'),
          ('avatars', '${other}/theirs.jpg'), ('grocery-catalog', '${home.id}/not-theirs.jpg');
        delete from public.household_subscriptions where household_id = '${home.id}';
        insert into public.household_subscriptions (household_id, plan_key, status, provider) values ('${home.id}', 'pro', 'active', 'razorpay');`, every);
  const otherBefore = rows(other, every);
  const homeBefore = rows(home.id, every).length;
  const id = request(home.id, home.owner, {}, every);

  // A provider still charging, then another adult who signs in: it waits, and nothing has moved.
  assert.throws(() => fulfil(id, every), /paid_plan/);
  psql(`update public.household_subscriptions set cancel_at_period_end = true where household_id = '${home.id}';`, every);
  const late = member(home.id, ADULT, "Meera", {}, every);
  assert.throws(() => fulfil(id, every), /is_owner/);
  assert.ok(rows(home.id, every).length >= homeBefore, "a refused request removed something");
  psql(`delete from public.household_roles where member_id = '${late}'; delete from public.household_members where id = '${late}';`, every);

  const result = fulfil(id, every);
  assert.equal(result.home_closed, true);
  assert.equal(result.account_deleted, true);

  const kept = new Set([...lines(psql(`select unnest(wh.household_reset_kept_tables());`, every)), "household_members", "privacy_file_removals"]);
  const left = rows(home.id, every);
  assert.deepEqual([...new Set(left.map((row) => row.split("|")[0]))].filter((table) => !kept.has(table)), [], "the closed home still holds these");
  assert.deepEqual(left.filter((row) => /Devika|Kabir|Lata|Nila|Grandma|Rao Home/.test(row)), [], "somebody is still named");
  assert.equal(psql(`select name || '|' || status from public.households where id = '${home.id}';`, every), "Closed home|closed");
  assert.equal(psql(`select string_agg(display_name || '|' || status || '|' || coalesce(profile_id::text, ''), ',') from public.household_members where household_id = '${home.id}';`, every), "Removed member|inactive|");
  assert.equal(psql(`select count(*) from public.household_subscriptions where household_id = '${home.id}';`, every), "1");
  assert.equal(psql(`select count(*) from public.audit_events where household_id = '${home.id}' and event_type = 'privacy.deletion_fulfilled' and metadata ->> 'homeClosed' = 'true';`, every), "1");
  assert.equal(psql(`select count(*) from public.audit_events where household_id = '${home.id}' and actor_profile_id is not null;`, every), "0");
  assert.deepEqual(
    lines(psql(`select bucket || '/' || path from public.privacy_file_removals where household_id = '${home.id}' order by 1;`, every)),
    [`avatars/${home.id}/${home.owner}/me.jpg`, `health-records/${home.id}/deep/er/scan.pdf`, `home-send/${home.id}/bill.jpg`],
  );

  // The owner's and the only-here child's sign-ins go; the helper's, and the child with another home, stay.
  const signIns = (table) => lines(psql(`select id from ${table} where id in ('${SOLE}', '${KID}', '${HELPER}', '${SHARED_KID}') order by id;`, every));
  assert.deepEqual(signIns("auth.users"), [HELPER, SHARED_KID]);
  assert.deepEqual(signIns("public.profiles"), [HELPER, SHARED_KID]);
  assert.deepEqual(rows(other, every), otherBefore, "another household changed");
});

test("somebody with another home keeps their sign-in and everything there", () => {
  const home = psql(`select id from public.households where name = 'Sharma Home';`, options);
  const elsewhere = household(OUTSIDER, "Banerjee Home");
  const here = member(home, OUTSIDER, "Bina");
  const before = rows(elsewhere.id, options);
  assert.equal(fulfil(request(home, here)).account_deleted, false);
  assert.equal(psql(`select count(*) from auth.users where id = '${OUTSIDER}';`, options), "1");
  assert.deepEqual(rows(elsewhere.id, options), before);
});

test("refused: a member calling it, a request not due, called off, or the owner's", () => {
  const home = psql(`select id from public.households where name = 'Sharma Home';`, options);
  const owner = psql(`select owner_member_id from public.households where id = '${home}';`, options);
  const adult = psql(`select id from public.household_members where profile_id = '${ADULT}';`, options);
  const early = request(home, adult, { due: false });
  assert.throws(() => asProfile(ADULT, `select public.fulfill_member_deletion('${early}');`, options), /permission denied/);
  assert.throws(() => fulfil(early), /request_not_due/);
  psql(`update public.privacy_requests set status = 'cancelled', acts_at = now() - interval '1 day' where id = '${early}';`, options);
  assert.throws(() => fulfil(early), /request_not_due/);
  assert.throws(() => fulfil(request(home, owner)), /is_owner/);
  assert.equal(psql(`select display_name from public.household_members where id = '${adult}';`, options), "Meera");
  psql(`update public.privacy_requests set status = 'cancelled' where status = 'pending';`, options);
  assert.throws(() => asProfile(OWNER, `select path from public.privacy_file_removals;`, options), /permission denied/);
  assert.equal(asProfile(OWNER, `select count(household_id) from public.privacy_file_removals;`, options), "0");
});

test("ownership: only the owner hands it over, only to an adult who can sign in and is staying", () => {
  const home = psql(`select id from public.households where name = 'Sharma Home';`, options);
  const owner = psql(`select owner_member_id from public.households where id = '${home}';`, options);
  const adult = psql(`select id from public.household_members where profile_id = '${ADULT}';`, options);
  const admin = member(home, ADMIN, "Arun", { role: "administrator" });
  const child = member(home, CHILD, "Anu", { type: "child", role: "child" });
  const noSignIn = member(home, null, "Grandma");
  const elsewhere = psql(`select owner_member_id from public.households where name = 'Banerjee Home';`, options);
  const hand = (actor, to) => asService(`select public.transfer_household_ownership('${home}', '${actor}', '${to}');`);

  assert.throws(() => asProfile(ADMIN, `update public.households set owner_member_id = '${admin}' where id = '${home}';`, options), /handed over by the owner/);
  assert.throws(() => asProfile(OWNER, `select public.transfer_household_ownership('${home}', '${OWNER}', '${adult}');`, options), /permission denied/);
  assert.throws(() => hand(ADMIN, admin), /not_owner/);
  for (const who of [child, noSignIn, owner, elsewhere]) assert.throws(() => hand(OWNER, who), /not_eligible/);
  const leaving = request(home, adult, { due: false });
  assert.throws(() => hand(OWNER, adult), /not_eligible/);
  psql(`update public.privacy_requests set status = 'cancelled' where id = '${leaving}';`, options);

  hand(OWNER, adult);
  assert.equal(psql(`select owner_member_id from public.households where id = '${home}';`, options), adult);
  assert.equal(psql(`select string_agg(role, ',') from public.household_roles where member_id = '${adult}' and role in ('head', 'administrator');`, options), "head");
  assert.equal(psql(`select string_agg(role, ',') from public.household_roles where member_id = '${owner}' and role in ('head', 'administrator');`, options), "administrator");
  assert.equal(psql(`select count(*) from public.household_roles where household_id = '${home}' and role = 'head';`, options), "1");

  // And now the old owner can have their own data deleted.
  assert.equal(fulfil(request(home, owner)).member_id, owner);
  // An Admin can still rename the home.
  asProfile(ADMIN, `update public.households set name = 'Sharma House' where id = '${home}';`, options);
  assert.equal(psql(`select name from public.households where id = '${home}';`, options), "Sharma House");
});
