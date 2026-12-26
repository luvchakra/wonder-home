-- Where a new member came from (HOME-99), and the totals the WonderApps portal reads.
--
-- One row per account, written once by the server through
-- `public.record_member_source` and never changed: the kind of place (a search
-- engine, a social network, one of our own links), the link's own tags and the
-- first page opened. No IP address, device, full address or search words.
-- It goes with the account, and its owner reads it in their data download.
--
-- Nothing is kept about a child: the function refuses an account the household
-- recorded as a child, or invited as one, and a trigger removes the row if an
-- account becomes a child's later.
--
-- `wonderapps_dashboard.new_members_by_source` holds counts only. The portal's
-- read-only role may read that view and not the table behind it. The role was
-- made outside this repository, so its grants are guarded: where it doesn't
-- exist (local, CI, test) they are skipped. The schema is not one the public
-- API serves.
--
-- New objects only: safe in either order with the code.
--
-- Rollback: drop schema wonderapps_dashboard cascade;
--   drop trigger household_members_no_child_source on public.household_members;
--   drop function wh.forget_child_source(), public.record_member_source(uuid, text, text, text, text, text);
--   drop table public.member_sources.

create table public.member_sources (
  user_id uuid primary key references auth.users(id) on delete cascade,
  source text not null check (source in (
    'google', 'search', 'ai', 'youtube', 'instagram', 'facebook', 'linkedin', 'whatsapp',
    'x', 'reddit', 'email', 'wonderapps', 'share', 'other', 'direct'
  )),
  medium text not null default '' check (medium ~ '^[a-z0-9-]{0,40}$'),
  campaign text not null default '' check (campaign ~ '^[a-z0-9-]{0,40}$'),
  landing text not null default '' check (landing in ('', 'other') or landing ~ '^/[a-z-]{0,20}(/[a-z-]{1,20})?$'),
  created_at timestamptz not null default now()
);

comment on table public.member_sources is
  'What kind of place a new account came from, saved once at sign-up. Server-written, read by its owner, never kept for a child.';

alter table public.member_sources enable row level security;

create policy member_sources_own_read on public.member_sources
  for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.member_sources from public, anon, authenticated, service_role;
grant select on public.member_sources to authenticated;

-- The one way a row is written -----------------------------------------------

create function public.record_member_source(
  p_user_id uuid,
  p_source text,
  p_medium text default '',
  p_campaign text default '',
  p_landing text default '',
  p_invitation_hash text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_phone text;
  v_invited boolean;
  v_child boolean;
begin
  -- Only an account made in the last day: an older one stays 'unknown'.
  select lower(btrim(coalesce(u.email, ''))), '+' || regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g')
    into v_email, v_phone
  from auth.users u
  where u.id = p_user_id and u.created_at > now() - interval '24 hours';
  if not found then
    return false;
  end if;

  -- Whoever a household added or invited: by the invitation they opened, the
  -- email or phone recorded for them, or the membership they already hold in a
  -- home that isn't their own.
  select count(*) > 0, coalesce(bool_or(k.member_type = 'child'), false)
    into v_invited, v_child
  from (
    select i.member_type
    from public.household_invitations i
    where i.revoked_at is null and i.accepted_at is null and i.expires_at > now()
      and (i.token_hash = p_invitation_hash or (v_email <> '' and lower(btrim(i.email)) = v_email))
    union all
    select m.member_type
    from public.household_member_emails e
    join public.household_members m on m.id = e.member_id
    where v_email <> '' and e.email = v_email and m.status in ('active', 'invited')
    union all
    select m.member_type
    from public.household_member_phones n
    join public.household_members m on m.id = n.member_id
    where v_phone <> '+' and n.phone = v_phone and m.status in ('active', 'invited')
    union all
    select m.member_type
    from public.household_members m
    join public.households h on h.id = m.household_id
    where m.profile_id = p_user_id and h.owner_member_id is distinct from m.id
  ) k;

  if v_child then
    return false;
  end if;

  insert into public.member_sources (user_id, source, medium, campaign, landing)
  values (p_user_id, case when v_invited then 'share' else p_source end, p_medium, p_campaign, p_landing)
  on conflict (user_id) do nothing;
  return found;
end;
$$;

comment on function public.record_member_source(uuid, text, text, text, text, text) is
  'Saves where a new account came from, once, within a day of its sign-up. Someone a household invited is always "share"; a child is never recorded. Server only.';

revoke all on function public.record_member_source(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_member_source(uuid, text, text, text, text, text) to service_role;

-- An account that turns out to be a child's keeps nothing ---------------------

create function wh.forget_child_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.member_sources s where s.user_id = new.profile_id;
  return null;
end;
$$;

revoke all on function wh.forget_child_source() from public;

create trigger household_members_no_child_source
  after insert or update of profile_id, member_type on public.household_members
  for each row when (new.member_type = 'child' and new.profile_id is not null)
  execute function wh.forget_child_source();

-- What the portal reads: totals only ------------------------------------------

create schema if not exists wonderapps_dashboard;
revoke all on schema wonderapps_dashboard from public;

-- Accounts to leave out of the totals besides the ones the view can tell for
-- itself, such as somebody trying the app out. An id only, never an email.
create table wonderapps_dashboard.excluded_accounts (
  account_id text primary key,
  note text,
  added_at timestamptz not null default now()
);

comment on table wonderapps_dashboard.excluded_accounts is
  'Account ids left out of new_members_by_source. Never an email address. No app role reads it.';

alter table wonderapps_dashboard.excluded_accounts enable row level security;
create policy excluded_accounts_no_client_access on wonderapps_dashboard.excluded_accounts
  for all to anon, authenticated using (false) with check (false);
revoke all on wonderapps_dashboard.excluded_accounts from public, anon, authenticated, service_role;

-- Counts one adult with a usable account, once. Left out: platform staff, a
-- child's own login, an unconfirmed address, reserved test addresses, and the
-- list above. Runs as its owner on purpose: the portal's role may read the
-- totals and none of the lists and tables behind them.
create view wonderapps_dashboard.new_members_by_source as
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
  and coalesce(u.email, '') !~* '((@|\.)example\.(com|org|net)|\.(example|test|invalid|localhost))$'
  and not exists (select 1 from public.platform_admins a where a.profile_id = p.id)
  and not exists (select 1 from public.household_members m where m.profile_id = p.id and m.member_type = 'child')
  and not exists (select 1 from wonderapps_dashboard.excluded_accounts x where x.account_id = p.id::text)
group by 1, 2, 3, 4, 5;

comment on view wonderapps_dashboard.new_members_by_source is
  'New adult members per India-time day and source, for the WonderApps portal. Counts only; no saved source reads "unknown".';

revoke all on wonderapps_dashboard.new_members_by_source from public, anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'wonderapps_dashboard') then
    execute 'grant usage on schema wonderapps_dashboard to wonderapps_dashboard';
    execute 'grant select on wonderapps_dashboard.new_members_by_source to wonderapps_dashboard';
    execute 'revoke all on public.member_sources, wonderapps_dashboard.excluded_accounts from wonderapps_dashboard';
  end if;
end
$$;
