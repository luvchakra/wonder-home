-- The list of people the WonderApps portal's Users page reads (story 16-022).
--
-- One row per account, with account facts and counts only: never a password,
-- token, code or IP address, never anything written or kept in the app, never a
-- health entry, not even a count of them. The portal reads it live, keeps no
-- copy, and may read nothing behind it.
--
-- Not in it: our own and test accounts (`left_out`), a deleted account, and any
-- account that is, or may be, a child's. That is an account linked to a child's
-- place in any household (past ones too), one with an age under 18 recorded, or
-- one whose email or phone a household recorded, or invited, for a child. An
-- adult who shares such an address is left out with it, on purpose. Somebody
-- under 18 whom no household has recorded can't be told from an adult.
--
-- `security_barrier`: a reader's own conditions run only on rows the view has
-- already let through, so an error message can't show one that was left out.
-- It runs as its owner on purpose, like the other views here.
--
-- Adds one view: safe in either order with the code.
--
-- Rollback: drop view wonderapps_dashboard.users_list;

create view wonderapps_dashboard.users_list with (security_barrier = true) as
select
  u.id::text as id,
  p.display_name as name,
  nullif(u.email, '')::text as email,
  u.created_at as joined_at,
  -- The latest of what they did, the app being open, and signing in.
  greatest(
    (select max(a.created_at) from public.audit_events a where a.actor_profile_id = u.id),
    (select max(c.created_at)
       from public.household_members me
       join public.conversation_sessions s on s.member_id = me.id
       join public.conversation_messages c on c.session_id = s.id and c.role = 'member'
      where me.profile_id = u.id),
    (select max(greatest(z.created_at, z.refreshed_at at time zone 'UTC')) from auth.sessions z where z.user_id = u.id),
    u.last_sign_in_at
  ) as last_seen_at,
  (select string_agg(distinct case i.provider when 'email' then 'Email' when 'google' then 'Google' when 'phone' then 'Phone' else i.provider end, ', ')
     from auth.identities i where i.user_id = u.id) as sign_in_method,
  coalesce(f.source, 'unknown') as source,
  case when h.id is not null then coalesce(l.name, 'Free') end as plan,
  case
    when u.banned_until > now() then 'Blocked'
    when u.email_confirmed_at is null and u.phone_confirmed_at is null then 'Not confirmed'
    when h.id is null then 'No household'
    else 'Active'
  end as status,
  jsonb_strip_nulls(jsonb_build_object(
    'Role', case
      when h.owner_member_id = m.id then 'Owner'
      when m.member_type = 'helper' then 'Helper'
      when exists (select 1 from public.household_roles r where r.member_id = m.id and r.role in ('head', 'administrator')) then 'Admin'
      when m.id is not null then 'Adult'
    end,
    'Household', h.name,
    'Adults and helpers in household', case when h.id is not null then
      (select count(*) from public.household_members o where o.household_id = h.id and o.status = 'active' and o.member_type <> 'child') end,
    'Households', (select count(*) from public.household_members o where o.profile_id = u.id and o.status = 'active'),
    'Country', h.region,
    'Language', coalesce(m.language, h.default_language),
    'Time zone', coalesce(h.timezone, p.timezone),
    'Currency', h.currency,
    'Email confirmed', case when nullif(u.email, '') is not null then case when u.email_confirmed_at is not null then 'Yes' else 'No' end end,
    'Phone confirmed', case when nullif(u.phone, '') is not null then case when u.phone_confirmed_at is not null then 'Yes' else 'No' end end,
    'Setup finished', case when h.id is not null then
      case when exists (select 1 from public.household_onboarding b where b.household_id = h.id and b.status = 'completed') then 'Yes' else 'No' end end,
    'Signed-in devices', (select count(*) from auth.sessions z where z.user_id = u.id and (z.not_after is null or z.not_after > now())),
    'Last sign-in', to_char(u.last_sign_in_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD'),
    'Terms accepted', (select to_char(max(t.accepted_at) at time zone 'Asia/Kolkata', 'YYYY-MM-DD') from public.terms_acceptances t where t.user_id = u.id),
    'Reminder emails', case when m.id is not null then coalesce(
      (select case when n.enabled then 'On' else 'Off' end from public.notification_preferences n where n.member_id = m.id and n.channel = 'email' limit 1), 'Not chosen') end,
    'Devices with notifications', (select count(*) from public.household_members me join public.push_subscriptions d on d.member_id = me.id where me.profile_id = u.id),
    'WhatsApp linked', case when m.id is not null then
      case when exists (select 1 from public.whatsapp_identities w where w.member_id = m.id and w.status = 'active') then 'Yes' else 'No' end end,
    'Came by', nullif(f.medium, ''),
    'Campaign', nullif(f.campaign, ''),
    'First page', nullif(f.landing, ''),
    'HomeTalk messages', (select count(*)
       from public.household_members me
       join public.conversation_sessions s on s.member_id = me.id
       join public.conversation_messages c on c.session_id = s.id and c.role = 'member'
      where me.profile_id = u.id),
    'Items sent to HomeSend', (select count(*) from public.household_members me join public.home_send_items x on x.created_by_member_id = me.id where me.profile_id = u.id),
    'Events added', (select count(*) from public.household_members me join public.family_events e on e.owner_member_id = me.id where me.profile_id = u.id and e.soft_deleted_at is null),
    'Bills in household', case when h.id is not null then (select count(*) from public.obligations b where b.household_id = h.id) end,
    'Recipes in household', case when h.id is not null then (select count(*) from public.recipes r where r.household_id = h.id) end,
    'Feedback sent', (select count(*) from public.app_feedback b where b.profile_id = u.id),
    'Actions recorded', (select count(*) from public.audit_events a where a.actor_profile_id = u.id)
  )) as details
from auth.users u
left join public.profiles p on p.id = u.id
left join public.member_sources f on f.user_id = u.id
-- The household they own, else the first one they joined.
left join lateral (
  select k.id, k.household_id, k.member_type, k.language
  from public.household_members k
  join public.households g on g.id = k.household_id
  where k.profile_id = u.id and k.status = 'active'
  order by (g.owner_member_id = k.id) desc nulls last, k.created_at, k.id
  limit 1
) m on true
left join public.households h on h.id = m.household_id
left join public.household_subscriptions y on y.household_id = h.id
left join public.plans l on l.key = coalesce(y.plan_key, 'free')
where u.deleted_at is null
  and not exists (select 1 from wonderapps_dashboard.left_out o where o.id = u.id::text)
  and not exists (
    select 1 from public.household_members k
    where k.profile_id = u.id and (
      k.member_type = 'child'
      or k.date_of_birth > current_date - interval '18 years'
      or k.age_years + extract(year from age(current_date, k.age_recorded_on)) < 18
      or exists (select 1 from public.household_roles r where r.member_id = k.id and r.role = 'child')
    )
  )
  and not exists (
    select 1 from public.household_member_emails e join public.household_members k on k.id = e.member_id
    where k.member_type = 'child' and lower(btrim(e.email)) = lower(btrim(u.email))
  )
  and not exists (
    select 1 from public.household_member_phones e join public.household_members k on k.id = e.member_id
    where k.member_type = 'child' and u.phone <> ''
      and regexp_replace(e.phone, '[^0-9]', '', 'g') = regexp_replace(u.phone, '[^0-9]', '', 'g')
  )
  and not exists (
    select 1 from public.household_invitations i
    where i.member_type = 'child' and lower(btrim(i.email)) = lower(btrim(u.email))
  );

comment on view wonderapps_dashboard.users_list is
  'One row per adult account for the WonderApps portal''s Users page. Personal details: only the portal''s role reads it. Never a child, a test account, a secret or anything written in the app.';

revoke all on wonderapps_dashboard.users_list from public, anon, authenticated, service_role;

-- The portal's role is made outside this repository; where it doesn't exist, nothing is granted.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'wonderapps_dashboard') then
    execute 'grant usage on schema wonderapps_dashboard to wonderapps_dashboard';
    execute 'grant select on wonderapps_dashboard.users_list to wonderapps_dashboard';
  end if;
end
$$;
