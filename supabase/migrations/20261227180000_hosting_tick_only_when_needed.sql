-- The database calls the site only when there is something for the site to do (HUB-65, 2026-12-27).
--
-- pg_cron called /api/v1/notifications/dispatch every 5 minutes and /api/v1/calendar/subscriptions/sync every 15,
-- 384 calls a day. Since 2026-11-23 GitHub does that work, so nearly every call only read the heartbeats and
-- answered "nothing to do", and each used the free hosting plan's server time. The database holds the same
-- heartbeats and the same retry queue, so it now looks first and calls only when the site would act:
--
--   dispatch       a delivery or clock step GitHub hasn't finished lately, or a retry that is due
--   calendar-sync  GitHub hasn't synced the feeds lately
--
-- The steps and their minutes are packages/core/src/jobs/heartbeat.ts's (JOB_STEPS); hosting-tick.test.ts keeps the
-- two the same. When GitHub goes quiet the call is made at the first tick after a step goes stale, exactly as
-- before, so the fallback for reminders is unchanged. The site still checks everything itself when called.
-- The test environment has no GitHub jobs, so its heartbeats are never fresh and it is called as before.

create or replace function wh.hosting_tick_needed(p_job text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with steps (job, step, stale_after_minutes) as (
    values
      ('dispatch', 'delivery.stages', 15),
      ('dispatch', 'delivery.health', 15),
      ('dispatch', 'delivery.due', 15),
      ('dispatch', 'delivery.notices', 15),
      ('dispatch', 'delivery.proposals', 15),
      ('dispatch', 'delivery.stale', 15),
      ('dispatch', 'delivery.senders', 15),
      ('dispatch', 'delivery.key-alert', 15),
      ('dispatch', 'delivery.digests', 15),
      ('dispatch', 'clock.context-warm', 30),
      ('dispatch', 'clock.knowledge', 30),
      ('dispatch', 'clock.homesend-archive', 30),
      ('dispatch', 'clock.homesend-tidy', 30),
      ('dispatch', 'clock.homesend-deadlines', 30),
      ('dispatch', 'clock.homebrain-sleep', 30),
      ('dispatch', 'clock.trivia-refill', 30),
      ('calendar-sync', 'calendar-sync', 45)
  )
  select
    -- A name nobody knows is always called: better one call too many than none.
    not exists (select 1 from steps s where s.job = p_job)
    or exists (
      select 1
      from steps s
      left join public.platform_job_heartbeats h on h.step = s.step and h.runner = 'github'
      where s.job = p_job
        and (
          h.last_ok_at is null
          or h.last_ok_at < now() - make_interval(mins => s.stale_after_minutes)
          or h.last_ok_at > now() + interval '5 minutes'
        )
    )
    or (
      p_job = 'dispatch'
      and (
        exists (select 1 from public.jobs j where j.status = 'pending' and j.run_after <= now())
        or exists (select 1 from public.jobs j where j.status = 'claimed' and j.claimed_until < now())
      )
    );
$$;

comment on function wh.hosting_tick_needed(text) is
  'Whether a pg_cron tick should call the site: true when GitHub has not finished one of the job''s steps lately (platform_job_heartbeats) or, for dispatch, a retry is due (jobs). HUB-65, docs/background-jobs.md.';

revoke execute on function wh.hosting_tick_needed(text) from public, anon, authenticated, service_role;

-- The same two schedules under the same names, each asking first. Scheduling a name again replaces its command.
do $schedule$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net')
     and exists (select 1 from pg_namespace where nspname = 'vault') then
    perform cron.schedule(
      'wonderhome-notification-dispatch',
      '*/5 * * * *',
      $job$
        select net.http_post(
          url := 'https://home.wonderapps.biz/api/v1/notifications/dispatch',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret' limit 1)
          ),
          body := '{}'::jsonb,
          timeout_milliseconds := 20000
        )
        where wh.hosting_tick_needed('dispatch')
          and exists (select 1 from vault.decrypted_secrets where name = 'cron_secret');
      $job$
    );
    perform cron.schedule(
      'wonderhome-calendar-subscription-sync',
      '*/15 * * * *',
      $job$
        select net.http_post(
          url := 'https://home.wonderapps.biz/api/v1/calendar/subscriptions/sync',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret' limit 1)
          ),
          body := '{}'::jsonb,
          timeout_milliseconds := 30000
        )
        where wh.hosting_tick_needed('calendar-sync')
          and exists (select 1 from vault.decrypted_secrets where name = 'cron_secret');
      $job$
    );
  end if;
end
$schedule$;
