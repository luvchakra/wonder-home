-- The ways round 20261226070000 that a second look found (HOME-55, HOME-73).
--
-- 1. An adult could still be made a child in two steps (helper first), or
--    their sign-in taken off or swapped for another, by an Admin writing to
--    the database directly, which opens that person's private health.
-- 2. A child who is made an adult stayed readable by their guardians.
-- 3. A report put away (archived) stayed open to people it had been shared
--    with, and a report whose record was gone had no record to protect it, so
--    whoever kept the file's path could name it on their own.
--
-- Safe before or after the code: no screen does any of these.

create or replace function wh.keep_signed_in_adult()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Only what a person writes themselves: removing a member runs in its own function, which clears the sign-in and the health records together.
  if current_user = 'authenticated' and auth.uid() is distinct from old.profile_id then
    if new.profile_id is distinct from old.profile_id then
      raise exception 'Nobody can change the sign-in on another person''s place in the home'
        using errcode = 'insufficient_privilege';
    end if;
    raise exception 'Somebody with their own sign-in can''t be made a child by somebody else'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

drop trigger if exists household_members_keep_signed_in_adult on public.household_members;
create trigger household_members_keep_signed_in_adult
  before update of member_type, profile_id on public.household_members
  for each row when (
    old.profile_id is not null
    and (new.profile_id is distinct from old.profile_id or (old.member_type <> 'child' and new.member_type = 'child'))
  )
  execute function wh.keep_signed_in_adult();

create or replace function wh.my_guarded_children()
returns table (household_id uuid, child_member_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select m.household_id, g.child_member_id
  from public.member_guardians g
  join public.household_members m on m.id = g.guardian_member_id
  join public.household_members c on c.id = g.child_member_id
  where m.profile_id = auth.uid()
    and m.status = 'active'
    and c.member_type = 'child';
$$;

drop policy if exists health_records_select_visible on public.health_records;
create policy health_records_select_visible on public.health_records for select
  to authenticated
  using (
    household_id in (select wh.member_households())
    and (
      (household_id, member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
      or (household_id, member_id) in (select g.household_id, g.child_member_id from wh.my_guarded_children() g)
      or (
        privacy_scope = 'selected_family'
        and status = 'active'
        and (household_id, member_id) in (select c.household_id, c.subject_member_id from wh.my_health_consents() c)
      )
    )
  );

create or replace function wh.refuse_anothers_file()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_taken boolean;
begin
  -- The server's own writes (email, WhatsApp, HomeSend's filing) are not a person's.
  if auth.uid() is null or new.file_path is null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.file_path is not distinct from old.file_path then return new; end if;
  end if;

  if tg_table_name = 'health_records' then
    select exists (
      select 1 from public.health_records r
      where r.file_path = new.file_path and r.id <> new.id and r.member_id <> new.member_id
    )
    -- A file no record of this person's carries is theirs to name only if they put it there themselves.
    or (
      exists (
        select 1 from storage.objects o
        where o.bucket_id = 'health-records' and o.name = new.file_path and o.owner is distinct from auth.uid()
      )
      and not exists (
        select 1 from public.health_records r
        where r.file_path = new.file_path and r.id <> new.id and r.member_id = new.member_id
      )
    ) into v_taken;
  else
    select exists (
      select 1 from public.home_send_items i
      where i.file_path = new.file_path and i.id <> new.id
        and i.created_by_member_id is distinct from new.created_by_member_id
        and (i.classified_kind = 'health_document' or i.household_id not in (select wh.grown_up_households()))
    ) into v_taken;
  end if;
  if v_taken then
    raise exception 'That file belongs to somebody else''s record' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

revoke all on function wh.refuse_anothers_file() from public;
revoke all on function wh.keep_signed_in_adult() from public;

notify pgrst, 'reload schema';
