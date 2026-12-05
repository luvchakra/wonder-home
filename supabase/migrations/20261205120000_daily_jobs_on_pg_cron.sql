-- The two daily calls Vercel Cron made (vercel.json "crons"), moved to the
-- database clock so they do not depend on the web host (owner, 2026-12-05:
-- web hosting moves to Google Cloud Run; docs/hosting.md).
--
--   wonderhome-retention-daily          03:05 UTC  /api/v1/platform/retention
--   wonderhome-webhook-delivery-daily   03:35 UTC  /api/v1/platform/webhook-delivery
--
-- Authorised like every other pg_cron call: Bearer the Vault secret
-- `cron_secret` (Platform admin → Background jobs → Scheduler key), which
-- security/cron-auth.ts accepts. Refused until that secret exists.
--
-- Five minutes after Vercel's own 03:00 / 03:30 calls, so while both run
-- (until Vercel's crons are removed at the production cutover) the second
-- call finds the sweeps already done: both routes are idempotent, and the
-- retention route skips what GitHub's fresh `daily` heartbeat already did.
-- The test project's copy is retargeted to test.home.wonderapps.biz by
-- scripts/test-env/migrate.mjs like every other job.

do $schedule$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net')
     and exists (select 1 from pg_namespace where nspname = 'vault') then
    create extension if not exists pg_cron;
    create extension if not exists pg_net;

    perform cron.schedule(
      'wonderhome-retention-daily',
      '5 3 * * *',
      $job$
        select net.http_post(
          url := 'https://home.wonderapps.biz/api/v1/platform/retention',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret' limit 1)
          ),
          body := '{}'::jsonb,
          timeout_milliseconds := 120000
        )
        where exists (select 1 from vault.decrypted_secrets where name = 'cron_secret');
      $job$
    );

    perform cron.schedule(
      'wonderhome-webhook-delivery-daily',
      '35 3 * * *',
      $job$
        select net.http_post(
          url := 'https://home.wonderapps.biz/api/v1/platform/webhook-delivery',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret' limit 1)
          ),
          body := '{}'::jsonb,
          timeout_milliseconds := 120000
        )
        where exists (select 1 from vault.decrypted_secrets where name = 'cron_secret');
      $job$
    );
  end if;
end
$schedule$;
