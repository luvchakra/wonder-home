-- Three access faults found on 2026-12-26 (docs/progress/2026-12-26-issues-fixed-without-input.md).
--
-- 1. `idempotency_keys` keeps the whole answer of a request for a retry, and
--    any member could read, change or delete every row of the household: a
--    child could read what HomeTalk told a parent. A row is now its maker's.
--    Rows from before have no maker, so only the server reaches them.
-- 2. `member_guardians` accepted any two members, so an Admin could name
--    themselves the guardian of another adult and read their private health.
--    Only an adult can be the guardian of a child, and another person can't
--    turn a signed-in adult into a child to get round it.
-- 3. A health report or a HomeSend file opens to whoever has a record that
--    names it, and the name was free text: somebody whose access was withdrawn
--    could make their own record with the old path. A path already on somebody
--    else's record is refused.
--
-- Safe in either order with the code: the app names no new column. A request
-- begun just before this runs loses only its replay protection.
-- Rollback: restore the policies of 20261029160000, drop the triggers below.

alter table public.idempotency_keys add column if not exists created_by uuid default auth.uid();
comment on column public.idempotency_keys.created_by is
  'Whose request it was (auth.uid()). Null for the server''s own and for rows from before 2026-12-26: no member reads those.';
-- No foreign key: the rows are short-lived, and closing an account must not wait on them.
create index if not exists idempotency_keys_created_by_idx on public.idempotency_keys (created_by);

alter policy idempotency_keys_select_member on public.idempotency_keys
  using (created_by = (select auth.uid()) and household_id in (select wh.member_households()));
alter policy idempotency_keys_insert_member on public.idempotency_keys
  with check (created_by = (select auth.uid()) and household_id in (select wh.member_households()));
alter policy idempotency_keys_update_member on public.idempotency_keys
  using (created_by = (select auth.uid()) and household_id in (select wh.member_households()))
  with check (created_by = (select auth.uid()) and household_id in (select wh.member_households()));
alter policy idempotency_keys_delete_member on public.idempotency_keys
  using (created_by = (select auth.uid()) and household_id in (select wh.member_households()));

create or replace function wh.assert_guardian_pair_same_household()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_child record;
  v_guardian record;
begin
  select household_id, member_type into v_child from public.household_members where id = new.child_member_id;
  select household_id, member_type into v_guardian from public.household_members where id = new.guardian_member_id;

  if v_child.household_id is distinct from new.household_id or v_guardian.household_id is distinct from new.household_id then
    raise exception 'Guardian and child must belong to household %', new.household_id
      using errcode = 'foreign_key_violation';
  end if;
  if v_child.member_type is distinct from 'child' or v_guardian.member_type is distinct from 'adult' then
    raise exception 'Only an adult can be the guardian of a child'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

create or replace function wh.keep_signed_in_adult()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null and auth.uid() is distinct from old.profile_id then
    raise exception 'An adult with their own sign-in can''t be made a child by somebody else'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

drop trigger if exists household_members_keep_signed_in_adult on public.household_members;
create trigger household_members_keep_signed_in_adult
  before update of member_type on public.household_members
  for each row when (old.member_type = 'adult' and new.member_type = 'child' and old.profile_id is not null)
  execute function wh.keep_signed_in_adult();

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

create index if not exists health_records_file_path_idx on public.health_records (file_path) where file_path is not null;
create index if not exists home_send_items_file_path_idx on public.home_send_items (file_path) where file_path is not null;

drop trigger if exists health_records_refuse_anothers_file on public.health_records;
create trigger health_records_refuse_anothers_file
  before insert or update of file_path on public.health_records
  for each row execute function wh.refuse_anothers_file();

drop trigger if exists home_send_items_refuse_anothers_file on public.home_send_items;
create trigger home_send_items_refuse_anothers_file
  before insert or update of file_path on public.home_send_items
  for each row execute function wh.refuse_anothers_file();

notify pgrst, 'reload schema';
