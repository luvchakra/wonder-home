-- Feedback about WonderHome itself (story 16-015, the owner 2026-12-23:
-- "create option for users to provide feedback on the features,
-- functionalities, idea, issues, comments of the application").
--
-- One table. A signed-in member writes to the WonderHome team; platform staff
-- read it in Platform admin and may set where it stands and write a reply.
--
-- Who sees: only the person who wrote it. Not the rest of the household, not
-- its Admins: what somebody thinks of the app is theirs. Staff read and answer
-- through the service role after requirePlatformAdmin (`feedback.manage`).
-- Who changes: the writer edits their words while the team has not picked it
-- up yet (status 'new'), and removes it whenever they like. Status and reply
-- have no session grant at all, so nobody can answer themselves.
--
-- At most 20 a day per person, enforced here so no path steps round it.
--
-- New table only: safe in either order with the code (without it the screen
-- says feedback isn't available yet and nothing else changes).
--
-- Rollback: drop table public.app_feedback; drop function wh.app_feedback_guard().

create table if not exists public.app_feedback (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('feature', 'idea', 'issue', 'comment')),
  area text not null default 'app' check (area ~ '^[a-z]{2,30}$'),
  message text not null check (char_length(btrim(message)) between 3 and 2000),
  status text not null default 'new' check (status in ('new', 'reviewing', 'planned', 'done', 'declined')),
  reply text check (char_length(btrim(reply)) between 1 and 2000),
  handled_by uuid references public.profiles(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.app_feedback is
  'What a member told the WonderHome team about the app. Read by its writer alone and by platform staff (service role); status and reply are staff-only.';

create index if not exists app_feedback_profile_idx on public.app_feedback (profile_id, created_at desc);
create index if not exists app_feedback_household_idx on public.app_feedback (household_id);
create index if not exists app_feedback_status_idx on public.app_feedback (status, created_at desc);
create index if not exists app_feedback_handled_by_idx on public.app_feedback (handled_by);

create or replace function wh.app_feedback_guard()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  -- One person's sends queue behind each other, so two at once cannot both be the 20th.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('app_feedback:' || new.profile_id::text, 0));
  if (
    select count(*) from public.app_feedback f
    where f.profile_id = new.profile_id and f.created_at > now() - interval '1 day'
  ) >= 20 then
    raise exception 'too much feedback today' using errcode = 'WH429';
  end if;
  return new;
end;
$$;

revoke all on function wh.app_feedback_guard() from public, anon, authenticated;

create or replace trigger app_feedback_guard
  before insert on public.app_feedback
  for each row execute function wh.app_feedback_guard();

create or replace trigger app_feedback_set_updated_at
  before update on public.app_feedback
  for each row execute function wh.set_updated_at();

alter table public.app_feedback enable row level security;

revoke all on public.app_feedback from anon, authenticated;
grant select, delete on public.app_feedback to authenticated;
grant insert (household_id, profile_id, kind, area, message) on public.app_feedback to authenticated;
grant update (kind, area, message) on public.app_feedback to authenticated;
grant select, insert, update, delete on public.app_feedback to service_role;

drop policy if exists app_feedback_select_own on public.app_feedback;
create policy app_feedback_select_own on public.app_feedback
  for select to authenticated
  using (profile_id = (select auth.uid()));

drop policy if exists app_feedback_insert_own on public.app_feedback;
create policy app_feedback_insert_own on public.app_feedback
  for insert to authenticated
  with check (profile_id = (select auth.uid()) and household_id in (select wh.member_households()));

drop policy if exists app_feedback_update_own_new on public.app_feedback;
create policy app_feedback_update_own_new on public.app_feedback
  for update to authenticated
  using (profile_id = (select auth.uid()) and status = 'new')
  with check (profile_id = (select auth.uid()) and status = 'new');

drop policy if exists app_feedback_delete_own on public.app_feedback;
create policy app_feedback_delete_own on public.app_feedback
  for delete to authenticated
  using (profile_id = (select auth.uid()));

notify pgrst, 'reload schema';
