-- Our own and test accounts stay out of every figure (owner, 2026-12-28: "ensure
-- it never includes any data related to test accounts or accounts that i am
-- using for development"; story 16-021).
--
-- One rule, in one view: `wonderapps_dashboard.left_out` lists the ids of the
-- people, members and households no figure may count. The WonderApps portal's
-- read-only role is filtered by it (a script kept in the portal's project, run
-- on live), and so are the platform-admin Overview and the household totals.
--
-- Left out:
--   * a person on the platform staff list, at an address reserved for testing,
--     at an address matching `own_addresses`, or listed in `excluded_accounts`;
--   * a household listed there, or with nobody left in it who signs in and
--     counts (one whose every account was deleted included);
--   * a member row of such a person or household.
-- A household with one real member still counts, without our people's actions.
--
-- `own_addresses` is filled by hand on the live database and nowhere else: no
-- address or pattern belongs in this repository.
--
-- Still counted whole, on purpose: open support grants, billing differences, AI
-- key alerts and background jobs. They are things to act on, not analysis.
--
-- No stored value changes: a new table and views, and functions replaced with
-- the same names and answers (the two lists gain a `counted` key). Safe with the
-- code that is live now and with the new code.
--
-- Rollback: put back the functions and new_members_by_source from their earlier
--   migrations, then drop view wonderapps_dashboard.left_out, function
--   public.platform_counted_totals(uuid), table wonderapps_dashboard.own_addresses.

create table wonderapps_dashboard.own_addresses (
  pattern text primary key check (length(btrim(pattern, ' %_')) >= 6),
  added_at timestamptz not null default now()
);

comment on table wonderapps_dashboard.own_addresses is
  'LIKE patterns, compared in lower case, of the sign-in addresses we use ourselves. Filled by hand on live. No role reads it.';

alter table wonderapps_dashboard.own_addresses enable row level security;
create policy own_addresses_no_client_access on wonderapps_dashboard.own_addresses
  for all to anon, authenticated using (false) with check (false);
revoke all on wonderapps_dashboard.own_addresses from public, anon, authenticated, service_role;

-- Runs as its owner on purpose: whoever may read the ids can't read the
-- addresses and lists behind them.
create view wonderapps_dashboard.left_out as
with account as (
  select u.id
  from auth.users u
  where coalesce(u.email, '') ~* '((@|\.)example\.(com|org|net)|\.(example|test|invalid|localhost|internal))$'
     or exists (select 1 from wonderapps_dashboard.own_addresses a where lower(u.email) like lower(a.pattern))
     or exists (select 1 from public.platform_admins s where s.profile_id = u.id)
     or exists (select 1 from wonderapps_dashboard.excluded_accounts x where x.account_id = u.id::text)
),
household as (
  select h.id
  from public.households h
  where exists (select 1 from wonderapps_dashboard.excluded_accounts x where x.account_id = h.id::text)
     or not exists (
       select 1 from public.household_members m
       where m.household_id = h.id and m.profile_id is not null
         and not exists (select 1 from account a where a.id = m.profile_id)
     )
)
select a.id::text as id, 'account'::text as kind from account a
union all
select h.id::text, 'household' from household h
union all
select m.id::text, 'member'
from public.household_members m
where exists (select 1 from household h where h.id = m.household_id)
   or exists (select 1 from account a where a.id = m.profile_id);

comment on view wonderapps_dashboard.left_out is
  'Ids of the accounts, members and households no figure may count: our own and test ones. Ids only, never an address.';

revoke all on wonderapps_dashboard.left_out from public, anon, authenticated, service_role;

-- The new-member totals follow the same rule. A child's own login and an
-- unconfirmed address are left out here besides: they aren't new adult members.
create or replace view wonderapps_dashboard.new_members_by_source as
select
  (p.created_at at time zone 'Asia/Kolkata')::date as day,
  coalesce(s.source, 'unknown') as source,
  coalesce(s.medium, '') as medium,
  coalesce(s.campaign, '') as campaign,
  coalesce(s.landing, '') as landing,
  count(*)::integer as members
from public.profiles p
join auth.users u on u.id = p.id
left join public.member_sources s on s.user_id = p.id
where (u.email_confirmed_at is not null or u.phone_confirmed_at is not null)
  and not exists (select 1 from public.household_members m where m.profile_id = p.id and m.member_type = 'child')
  and p.id::text not in (select o.id from wonderapps_dashboard.left_out o)
group by 1, 2, 3, 4, 5;

-- The platform-admin Overview -------------------------------------------------

create or replace function public.platform_overview(p_staff_profile_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_from timestamptz := now() - interval '60 days';
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_result jsonb;
  v_migrations jsonb := null;
begin
  if p_staff_profile_id is null or not exists (
    select 1 from public.platform_admins a
    where a.profile_id = p_staff_profile_id and a.status = 'active'
  ) then
    raise exception 'platform staff only' using errcode = '42501';
  end if;

  -- The migration history lives in the CLI's own schema; a database without it answers null.
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute 'select jsonb_build_object(''latest'', max(version), ''count'', count(*)) from supabase_migrations.schema_migrations'
      into v_migrations;
  end if;

  with
  -- Our own and test accounts, their members and their households: in no figure below.
  left_ids as materialized (
    select id from wonderapps_dashboard.left_out
  ),
  days as (
    select d::date as day from generate_series((v_today - 59)::timestamp, v_today::timestamp, interval '1 day') d
  ),
  -- Who did something, and when: a recorded change, or a HomeTalk turn of their own.
  activity as materialized (
    select (a.created_at at time zone 'Asia/Kolkata')::date as day, a.created_at as at, a.household_id, a.actor_profile_id as profile_id
    from public.audit_events a
    where a.created_at >= v_from and a.household_id is not null and a.actor_profile_id is not null
      and coalesce(a.household_id::text, '') not in (select o.id from left_ids o) and coalesce(a.actor_profile_id::text, '') not in (select o.id from left_ids o)
    union all
    select (m.created_at at time zone 'Asia/Kolkata')::date, m.created_at, m.household_id, hm.profile_id
    from public.conversation_messages m
    join public.conversation_sessions s on s.id = m.session_id
    join public.household_members hm on hm.id = s.member_id
    where m.created_at >= v_from and m.role = 'member' and hm.profile_id is not null
      and coalesce(m.household_id::text, '') not in (select o.id from left_ids o) and coalesce(s.member_id::text, '') not in (select o.id from left_ids o)
  ),
  -- Each source read once, grouped by day, then laid on the calendar.
  events as (
    select (h.created_at at time zone 'Asia/Kolkata')::date as day, 'newHouseholds' as k from public.households h
    where h.created_at >= v_from and coalesce(h.id::text, '') not in (select o.id from left_ids o)
    union all
    select (hm.created_at at time zone 'Asia/Kolkata')::date, 'newPeople' from public.household_members hm
    where hm.created_at >= v_from and coalesce(hm.id::text, '') not in (select o.id from left_ids o)
    union all
    select (m.created_at at time zone 'Asia/Kolkata')::date, 'turns' from public.conversation_messages m
    join public.conversation_sessions s on s.id = m.session_id
    where m.created_at >= v_from and m.role = 'member' and coalesce(m.household_id::text, '') not in (select o.id from left_ids o) and coalesce(s.member_id::text, '') not in (select o.id from left_ids o)
    union all
    select (i.created_at at time zone 'Asia/Kolkata')::date, case when i.status = 'failed' then 'homesendFailed' else 'homesendOk' end
    from public.home_send_items i
    where i.created_at >= v_from and coalesce(i.household_id::text, '') not in (select o.id from left_ids o) and coalesce(i.created_by_member_id::text, '') not in (select o.id from left_ids o)
    union all
    select (e.created_at at time zone 'Asia/Kolkata')::date, case when e.event_type = 'delivery_failed' then 'deliveryFailed' else 'remindersDelivered' end
    from public.notification_events e
    join public.notifications n on n.id = e.notification_id
    where e.created_at >= v_from and e.event_type in ('sent', 'delivered', 'delivery_failed')
      and coalesce(e.household_id::text, '') not in (select o.id from left_ids o) and coalesce(n.recipient_member_id::text, '') not in (select o.id from left_ids o)
  ),
  event_days as (
    select day,
      count(*) filter (where k = 'newHouseholds') as new_households,
      count(*) filter (where k = 'newPeople') as new_people,
      count(*) filter (where k = 'turns') as turns,
      count(*) filter (where k in ('homesendOk', 'homesendFailed')) as homesend_items,
      count(*) filter (where k = 'homesendFailed') as homesend_failed,
      count(*) filter (where k = 'remindersDelivered') as reminders_delivered,
      count(*) filter (where k = 'deliveryFailed') as delivery_failed
    from events group by day
  ),
  active_days as (
    select day, count(distinct household_id) as active_households, count(distinct profile_id) as active_people
    from activity group by day
  ),
  daily as (
    select d.day,
      coalesce(e.new_households, 0) as new_households, coalesce(e.new_people, 0) as new_people,
      coalesce(a.active_households, 0) as active_households, coalesce(a.active_people, 0) as active_people,
      coalesce(e.turns, 0) as turns, coalesce(e.homesend_items, 0) as homesend_items, coalesce(e.homesend_failed, 0) as homesend_failed,
      coalesce(e.reminders_delivered, 0) as reminders_delivered, coalesce(e.delivery_failed, 0) as delivery_failed
    from days d
    left join event_days e on e.day = d.day
    left join active_days a on a.day = d.day
  ),
  windows as (
    select w.name, w.since, w.until from (values
      ('last7', v_now - interval '7 days', v_now),
      ('prev7', v_now - interval '14 days', v_now - interval '7 days'),
      ('last30', v_now - interval '30 days', v_now),
      ('prev30', v_now - interval '60 days', v_now - interval '30 days')
    ) as w(name, since, until)
  ),
  plan_of as (
    select coalesce(s.plan_key, 'free') as plan_key
    from public.households h
    left join public.household_subscriptions s on s.household_id = h.id
    where coalesce(h.id::text, '') not in (select o.id from left_ids o)
  ),
  last_sign_in as (
    select hm.household_id, max(u.last_sign_in_at) as at
    from public.household_members hm
    join auth.users u on u.id = hm.profile_id
    group by hm.household_id
  )
  select jsonb_build_object(
    'takenAt', v_now,
    'totals', jsonb_build_object(
      'households', (select count(*) from public.households h where coalesce(h.id::text, '') not in (select o.id from left_ids o)),
      'people', (select count(*) from public.household_members hm where coalesce(hm.id::text, '') not in (select o.id from left_ids o)),
      'supportGrantsOpen', (select count(*) from public.support_access_grants g where g.revoked_at is null and g.expires_at > v_now)
    ),
    'byPlan', coalesce((select jsonb_agg(jsonb_build_object('plan', p.plan_key, 'households', p.n) order by p.n desc, p.plan_key)
      from (select plan_key, count(*) as n from plan_of group by plan_key) p), '[]'::jsonb),
    'daily', coalesce((select jsonb_agg(jsonb_build_object(
        'day', x.day, 'newHouseholds', x.new_households, 'newPeople', x.new_people,
        'activeHouseholds', x.active_households, 'activePeople', x.active_people,
        'turns', x.turns, 'homesendItems', x.homesend_items, 'homesendFailed', x.homesend_failed,
        'remindersDelivered', x.reminders_delivered, 'deliveryFailed', x.delivery_failed) order by x.day)
      from daily x), '[]'::jsonb),
    'active', (select jsonb_object_agg(w.name, jsonb_build_object(
        'households', (select count(distinct a.household_id) from activity a where a.at >= w.since and a.at < w.until),
        'people', (select count(distinct a.profile_id) from activity a where a.at >= w.since and a.at < w.until)))
      from windows w),
    'homesendAdded', (select jsonb_object_agg(w.name, jsonb_build_object(
        'confirmed', (select count(*) from public.homesend_changes c where coalesce(c.household_id::text, '') not in (select o.id from left_ids o) and coalesce(c.created_by_member_id::text, '') not in (select o.id from left_ids o) and c.created_at >= w.since and c.created_at < w.until and c.change_type = 'created' and c.undone_at is null and c.confirmation_state = 'confirmed'),
        'checking', (select count(*) from public.homesend_changes c where coalesce(c.household_id::text, '') not in (select o.id from left_ids o) and coalesce(c.created_by_member_id::text, '') not in (select o.id from left_ids o) and c.created_at >= w.since and c.created_at < w.until and c.change_type = 'created' and c.undone_at is null and c.confirmation_state = 'unconfirmed')))
      from windows w),
    'last24h', jsonb_build_object(
      'homesendFailed', (select count(*) from public.home_send_items i where coalesce(i.household_id::text, '') not in (select o.id from left_ids o) and coalesce(i.created_by_member_id::text, '') not in (select o.id from left_ids o) and i.created_at >= v_now - interval '24 hours' and i.status = 'failed'),
      'homesendItems', (select count(*) from public.home_send_items i where coalesce(i.household_id::text, '') not in (select o.id from left_ids o) and coalesce(i.created_by_member_id::text, '') not in (select o.id from left_ids o) and i.created_at >= v_now - interval '24 hours'),
      'deliveryFailed', (select count(*) from public.notification_events e join public.notifications n on n.id = e.notification_id where coalesce(e.household_id::text, '') not in (select o.id from left_ids o) and coalesce(n.recipient_member_id::text, '') not in (select o.id from left_ids o) and e.created_at >= v_now - interval '24 hours' and e.event_type = 'delivery_failed'),
      'delivered', (select count(*) from public.notification_events e join public.notifications n on n.id = e.notification_id where coalesce(e.household_id::text, '') not in (select o.id from left_ids o) and coalesce(n.recipient_member_id::text, '') not in (select o.id from left_ids o) and e.created_at >= v_now - interval '24 hours' and e.event_type in ('sent', 'delivered')),
      'hometalkTurns', (select count(*) from public.hometalk_channel_events t where coalesce(t.household_id::text, '') not in (select o.id from left_ids o) and t.created_at >= v_now - interval '24 hours' and not t.replayed),
      'hometalkFailed', (select count(*) from public.hometalk_channel_events t where coalesce(t.household_id::text, '') not in (select o.id from left_ids o) and t.created_at >= v_now - interval '24 hours' and not t.replayed and t.outcome in ('failed', 'provider_error'))
    ),
    'hometalk7d', (select jsonb_build_object(
        'turns', count(*),
        'failed', count(*) filter (where t.outcome in ('failed', 'provider_error')),
        'p95Ms', percentile_disc(0.95) within group (order by t.latency_ms))
      from public.hometalk_channel_events t
      where t.created_at >= v_now - interval '7 days' and not t.replayed and coalesce(t.household_id::text, '') not in (select o.id from left_ids o)),
    -- Households a few days old where nobody has signed in since the day they were set up.
    'quietSetups', (select count(*) from public.households h
      left join last_sign_in l on l.household_id = h.id
      where h.status = 'active' and coalesce(h.id::text, '') not in (select o.id from left_ids o) and h.created_at < v_now - interval '3 days'
        and (l.at is null or l.at < h.created_at + interval '1 day')),
    'aiKeyAlerts', coalesce((select jsonb_agg(jsonb_build_object('provider', k.provider, 'kind', k.kind, 'failures', k.failures, 'lastSeenAt', k.last_seen_at) order by k.last_seen_at desc)
      from (select * from public.ai_key_alerts where resolved_at is null order by last_seen_at desc limit 10) k), '[]'::jsonb),
    'billing', jsonb_build_object(
      'openFindings', (select count(*) from public.billing_reconciliation_findings f where f.resolved_at is null),
      'failedPayments7d', (select count(*) from public.payments p where coalesce(p.household_id::text, '') not in (select o.id from left_ids o) and p.created_at >= v_now - interval '7 days' and p.status = 'failed'),
      'lastRun', (select jsonb_build_object('outcome', r.outcome, 'at', coalesce(r.finished_at, r.started_at))
        from public.billing_reconciliation_runs r order by r.started_at desc limit 1)
    ),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object('step', j.step, 'runner', j.runner, 'lastOkAt', j.last_ok_at,
        'lastErrorAt', j.last_error_at, 'lastError', j.last_error, 'runUrl', j.run_url) order by j.step)
      from public.platform_job_heartbeats j), '[]'::jsonb),
    'migrations', v_migrations
  ) into v_result;

  return v_result;
end;
$$;

create or replace function public.platform_nothing_waits(p_staff_profile_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_result jsonb;
begin
  if p_staff_profile_id is null or not exists (
    select 1 from public.platform_admins a
    where a.profile_id = p_staff_profile_id and a.status = 'active'
  ) then
    raise exception 'platform staff only' using errcode = '42501';
  end if;

  with
  -- Our own and test accounts, their members and their households: in no figure below.
  left_ids as materialized (
    select id from wonderapps_dashboard.left_out
  ),
  sent as (
    select i.id, i.status, i.review_decision
    from public.home_send_items i
    where i.created_at >= v_now - interval '30 days'
      and coalesce(i.household_id::text, '') not in (select o.id from left_ids o) and coalesce(i.created_by_member_id::text, '') not in (select o.id from left_ids o)
  ),
  open_needs as (
    select n.household_id, count(*) as open, extract(epoch from (v_now - min(n.created_at))) / 3600 as oldest_hours
    from public.needs_you_items n
    where n.status = 'open'
      and coalesce(n.household_id::text, '') not in (select o.id from left_ids o) and coalesce(n.recipient_member_id::text, '') not in (select o.id from left_ids o)
    group by n.household_id
  ),
  added as (
    select c.intake_id, c.created_at, c.undone_at, c.confirmation_state, c.confirmed_basis, c.confirmed_by_member_id, c.confirmed_at
    from public.homesend_changes c
    where c.created_at >= v_now - interval '30 days' and c.change_type = 'created'
      and coalesce(c.household_id::text, '') not in (select o.id from left_ids o) and coalesce(c.created_by_member_id::text, '') not in (select o.id from left_ids o)
  ),
  asked as (
    select n.status
    from public.needs_you_items n
    where n.created_at >= v_now - interval '30 days'
      and coalesce(n.household_id::text, '') not in (select o.id from left_ids o) and coalesce(n.recipient_member_id::text, '') not in (select o.id from left_ids o)
  )
  select jsonb_build_object(
    -- Sends that needed a person, out of every send in the last 30 days: a person's review, a question a person answered, or still waiting.
    'neededPerson', jsonb_build_object(
      'count', (select count(*) from sent s where s.status in ('received', 'classified', 'failed')
        or s.review_decision in ('added', 'updated', 'cancelled', 'kept_existing', 'dismissed')
        or exists (select 1 from public.needs_you_items n where n.subject_id = s.id and n.status = 'answered')),
      'of', (select count(*) from sent)),
    -- Open "Needs you" items, per household (anonymous), oldest first.
    'openByHousehold', coalesce((select jsonb_agg(jsonb_build_object('open', o.open, 'oldestHours', floor(o.oldest_hours)) order by o.oldest_hours desc)
      from (select * from open_needs order by oldest_hours desc limit 20) o), '[]'::jsonb),
    'openTotal', (select coalesce(sum(o.open), 0) from open_needs o),
    -- Entries still Checking more than 7 days after they were added with no stated reason; and those kept
    -- Checking on purpose (a money or health entry whose question closed: "check before paying").
    'checkingOver7d', (select count(*) from public.homesend_changes c
      where coalesce(c.household_id::text, '') not in (select o.id from left_ids o) and coalesce(c.created_by_member_id::text, '') not in (select o.id from left_ids o)
        and c.confirmation_state = 'unconfirmed' and c.undone_at is null and c.created_at < v_now - interval '7 days'
        and not exists (select 1 from public.needs_you_items n where n.subject_id = c.intake_id and n.source in ('homesend_check', 'homesend_amount') and n.status <> 'open' and coalesce(n.answer, n.default_answer) = 'keep_checking')),
    'checkingKept', (select count(*) from public.homesend_changes c
      where coalesce(c.household_id::text, '') not in (select o.id from left_ids o) and coalesce(c.created_by_member_id::text, '') not in (select o.id from left_ids o)
        and c.confirmation_state = 'unconfirmed' and c.undone_at is null and c.created_at < v_now - interval '7 days'
        and exists (select 1 from public.needs_you_items n where n.subject_id = c.intake_id and n.source in ('homesend_check', 'homesend_amount') and n.status <> 'open' and coalesce(n.answer, n.default_answer) = 'keep_checking')),
    -- Entries undone (a "Not right" included) within 7 days of being added, out of those added in the last 30 days.
    'undoneWithin7d', jsonb_build_object(
      'count', (select count(*) from added a where a.undone_at is not null and a.undone_at < a.created_at + interval '7 days'),
      'of', (select count(*) from added)),
    -- 2026-11-20 ("as autonomous as possible, with minimum inputs"): questions asked per send; the share a person
    -- answered (withdrawn ones left out: nobody could answer them); entries confirmed without a tap, by basis
    -- (null: a question's default); and entries undone or corrected within 7 days of being added.
    'questionsAsked', jsonb_build_object(
      'count', (select count(*) from asked),
      'of', (select count(*) from sent)),
    'answeredByPerson', jsonb_build_object(
      'count', (select count(*) from asked q where q.status = 'answered'),
      'of', (select count(*) from asked q where q.status in ('answered', 'defaulted', 'expired'))),
    'confirmedWithoutTap', coalesce((select jsonb_agg(jsonb_build_object('basis', b.basis, 'count', b.n) order by b.n desc)
      from (select coalesce(a.confirmed_basis, 'default') as basis, count(*) as n
            from added a
            where a.confirmation_state = 'confirmed' and a.confirmed_at is not null and a.undone_at is null
              and a.confirmed_by_member_id is null and coalesce(a.confirmed_basis, '') <> 'person'
            group by 1) b), '[]'::jsonb),
    'undoneOrCorrectedWithin7d', jsonb_build_object(
      'count', (select count(*) from added a
        where (a.undone_at is not null and a.undone_at < a.created_at + interval '7 days')
           or exists (select 1 from public.ai_corrections k
                      where k.source_type = 'home_send_item' and k.source_id = a.intake_id
                        and k.created_at >= a.created_at and k.created_at < a.created_at + interval '7 days')),
      'of', (select count(*) from added))
  ) into v_result;

  return v_result;
end;
$$;

create or replace function public.platform_homesend_decisions(p_staff_profile_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_since timestamptz := now() - interval '30 days';
  v_result jsonb;
begin
  if p_staff_profile_id is null or not exists (
    select 1 from public.platform_admins a
    where a.profile_id = p_staff_profile_id and a.status = 'active'
  ) then
    raise exception 'platform staff only' using errcode = '42501';
  end if;

  with
  -- Our own and test accounts, their members and their households: in no figure below.
  left_ids as materialized (
    select id from wonderapps_dashboard.left_out
  ),
  decided as (
    select m.household_id, m.source, lower(trim(m.new_kind)) as new_kind
    from public.homesend_decision_memories m
    where m.created_at >= v_since
      and coalesce(m.household_id::text, '') not in (select o.id from left_ids o) and coalesce(m.sender_member_id::text, '') not in (select o.id from left_ids o)
  ),
  kinds as (
    select d.new_kind, count(*) as items, count(distinct d.household_id) as households
    from decided d
    where d.new_kind is not null and d.new_kind <> ''
    group by d.new_kind
  ),
  named as (
    select case when k.households >= 2 then k.new_kind else 'other' end as kind, sum(k.items) as items, sum(k.households) as households
    from kinds k
    group by 1
  )
  select jsonb_build_object(
    'decidedByAi', jsonb_build_object(
      'count', (select count(*) from decided where source in ('model', 'learned_rule')),
      'of', (select count(*) from decided)),
    'learnedRuleApplied', (select count(*) from decided where source = 'learned_rule'),
    'newKindItems', (select count(*) from decided where new_kind is not null and new_kind <> ''),
    'newKinds', coalesce((
      select jsonb_agg(jsonb_build_object('kind', n.kind, 'items', n.items, 'households', n.households) order by n.items desc, n.kind)
      from (select * from named order by items desc, kind limit 12) n
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- Platform admin → Households & people ---------------------------------------

create or replace function public.platform_plan_breakdown(p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform wh.platform_owner_guard(p_actor);
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', p.key, 'name', p.name,
      'count', (select count(*) from public.households h
                 left join public.household_subscriptions s on s.household_id = h.id
                where coalesce(s.plan_key, 'free') = p.key
                  and h.id::text not in (select o.id from wonderapps_dashboard.left_out o)),
      'noRecord', case when p.key = 'free' then
                 (select count(*) from public.households h
                   where not exists (select 1 from public.household_subscriptions s where s.household_id = h.id)
                     and h.id::text not in (select o.id from wonderapps_dashboard.left_out o))
                 else 0 end
    ) order by p.sort_order), '[]'::jsonb)
    from public.plans p
  );
end $$;

-- The lists still show every account, and say which ones no total counts.

create or replace function public.platform_directory_households(
  p_actor uuid, p_plan text, p_search text, p_limit int, p_offset int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 25), 1), 25);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_search text := nullif(trim(coalesce(p_search, '')), '');
  v_plan text := nullif(trim(coalesce(p_plan, '')), '');
  v_total bigint;
  v_rows jsonb;
begin
  perform wh.platform_owner_guard(p_actor);

  select count(*) into v_total
    from public.households h
    left join public.household_subscriptions s on s.household_id = h.id
   where (v_plan is null or coalesce(s.plan_key, 'free') = v_plan)
     and (v_search is null or h.name ilike '%' || replace(replace(v_search, '%', ''), '_', '') || '%');

  select coalesce(jsonb_agg(r order by r.created_at desc), '[]'::jsonb) into v_rows from (
    select h.id, h.name, h.status, h.created_at,
           coalesce(s.plan_key, 'free') as plan_key,
           coalesce(pl.name, 'Free') as plan_name,
           (select count(*) from public.household_members m where m.household_id = h.id) as members,
           (select max(u.last_sign_in_at) from public.household_members m
              join auth.users u on u.id = m.profile_id where m.household_id = h.id) as last_active,
           h.id::text not in (select o.id from wonderapps_dashboard.left_out o) as counted
      from public.households h
      left join public.household_subscriptions s on s.household_id = h.id
      left join public.plans pl on pl.key = coalesce(s.plan_key, 'free')
     where (v_plan is null or coalesce(s.plan_key, 'free') = v_plan)
       and (v_search is null or h.name ilike '%' || replace(replace(v_search, '%', ''), '_', '') || '%')
     order by h.created_at desc, h.id
     limit v_limit offset v_offset
  ) r;

  perform wh.platform_directory_audit(p_actor, 'platform.households_viewed',
    jsonb_build_object('plan', v_plan, 'hasSearch', v_search is not null, 'offset', v_offset, 'returned', jsonb_array_length(v_rows)));
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

create or replace function public.platform_directory_people(
  p_actor uuid, p_search text, p_limit int, p_offset int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 25), 1), 25);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_search text := nullif(replace(replace(trim(coalesce(p_search, '')), '%', ''), '_', ''), '');
  v_total bigint;
  v_rows jsonb;
begin
  perform wh.platform_owner_guard(p_actor);

  select count(*) into v_total
    from public.household_members m
    left join auth.users u on u.id = m.profile_id
   where v_search is null or m.display_name ilike '%' || v_search || '%' or u.email ilike '%' || v_search || '%';

  select coalesce(jsonb_agg(r order by r.created_at desc), '[]'::jsonb) into v_rows from (
    select m.id, m.display_name as name, m.member_type as type, m.created_at,
           u.email, u.last_sign_in_at as last_sign_in,
           (u.last_sign_in_at is not null) as has_signed_in,
           exists (select 1 from public.household_roles r where r.member_id = m.id and r.role in ('head', 'administrator')) as admin,
           h.id as household_id, h.name as household_name,
           m.id::text not in (select o.id from wonderapps_dashboard.left_out o) as counted
      from public.household_members m
      join public.households h on h.id = m.household_id
      left join auth.users u on u.id = m.profile_id
     where v_search is null or m.display_name ilike '%' || v_search || '%' or u.email ilike '%' || v_search || '%'
     order by m.created_at desc, m.id
     limit v_limit offset v_offset
  ) r;

  perform wh.platform_directory_audit(p_actor, 'platform.people_viewed',
    jsonb_build_object('hasSearch', v_search is not null, 'offset', v_offset, 'returned', jsonb_array_length(v_rows)));
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

create function public.platform_counted_totals(p_staff_profile_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_staff_profile_id is null or not exists (
    select 1 from public.platform_admins a
    where a.profile_id = p_staff_profile_id and a.status = 'active'
  ) then
    raise exception 'platform staff only' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'households', (select count(*) from public.households h where h.id::text not in (select o.id from wonderapps_dashboard.left_out o)),
    'people', (select count(*) from public.household_members m where m.id::text not in (select o.id from wonderapps_dashboard.left_out o)));
end;
$$;

comment on function public.platform_counted_totals(uuid) is
  'Households and people for platform staff, our own and test accounts left out. service_role only; counts only.';

revoke all on function public.platform_counted_totals(uuid) from public, anon, authenticated;
grant execute on function public.platform_counted_totals(uuid) to service_role;

notify pgrst, 'reload schema';
