-- Sign-in emails are handed over at once (2026-12-27). Supabase Auth gives its Send Email hook five seconds. Called
-- directly, WonderHome's address used four and a half of them warm, because the mail server is slow, so a cold server
-- could refuse a sign-up although its email arrived. Supabase now calls this function instead: it queues the same signed
-- request with pg_net and answers in milliseconds, and the address has half a minute (docs/auth-email.md).
--
-- The key is the Vault secret `auth_email_hook_key` (`v1,whsec_` and base64), the same as this project's key at the
-- address: WONDERHOME_AUTH_EMAIL_HOOK_SECRET for live, WONDERHOME_TEST_AUTH_EMAIL_HOOK_SECRET for the test project.
-- Both projects call the live address; the key says which one is asking. Nothing calls this until the hook is
-- pointed at it in Supabase, so it is safe before or after the code.

create or replace function wh.queue_auth_email(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
  v_id text := gen_random_uuid()::text;
  v_at text := floor(extract(epoch from clock_timestamp()))::bigint::text;
begin
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'auth_email_hook_key' limit 1;
  if v_key is null or btrim(v_key) = '' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 500, 'message', 'The email could not be sent.'));
  end if;
  -- pg_net sends a jsonb body as its text, so that text is what is signed.
  perform net.http_post(
    url := 'https://home.wonderapps.biz/api/v1/auth/email-hook',
    body := event,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'webhook-id', v_id,
      'webhook-timestamp', v_at,
      'webhook-signature', 'v1,' || encode(
        extensions.hmac(
          convert_to(v_id || '.' || v_at || '.' || event::text, 'UTF8'),
          decode(regexp_replace(btrim(v_key), '^(v1,)?whsec_', ''), 'base64'),
          'sha256'
        ),
        'base64'
      )
    ),
    timeout_milliseconds := 30000
  );
  return '{}'::jsonb;
end;
$$;

comment on function wh.queue_auth_email(jsonb) is
  'Supabase Auth''s Send Email hook (pg-functions://postgres/wh/queue_auth_email): queues the signed call to /api/v1/auth/email-hook and answers at once. Key: Vault auth_email_hook_key.';

revoke execute on function wh.queue_auth_email(jsonb) from public, anon, authenticated, service_role;

-- The role Supabase Auth calls its hooks as; absent on a plain PostgreSQL.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema wh to supabase_auth_admin;
    grant execute on function wh.queue_auth_email(jsonb) to supabase_auth_admin;
  end if;
end $$;
