-- Schoolwork a child marks done waits for a grown-up, as a goal's tick does
-- (08-037; the owner, 2026-10-20: "send this to adult for verification before
-- making done").
--
-- The app keeps the child's own "Done" as `submitted` and a guardian's or an
-- Admin's yes as `done`. Both values already exist, so no stored row changes
-- and this is safe before or after the deploy that writes them (the old app's
-- child "Done" is refused until that deploy, so apply it after). What this adds
-- is the refusal: a signed-in person who may not change the child — the child
-- themselves — can neither write `done` nor alter work already agreed done.
-- Server work with no signed-in person is untouched.
--
-- Rollback: drop trigger school_items_done_needs_grown_up on public.school_items;
-- drop function wh.assert_school_work_done_by_grown_up();
-- drop index public.school_items_waiting_idx;

create or replace function wh.assert_school_work_done_by_grown_up()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status = 'done' and not wh.may_change_child(new.household_id, new.child_member_id) then
      raise exception 'Only the child''s guardians or an Admin can say school work is done.' using errcode = '42501';
    end if;
  elsif (new.status = 'done' or old.status = 'done')
    and (new.status, new.completed_at, new.completion_source) is distinct from (old.status, old.completed_at, old.completion_source)
    and not wh.may_change_child(old.household_id, old.child_member_id)
  then
    raise exception 'Only the child''s guardians or an Admin can say school work is done.' using errcode = '42501';
  end if;

  return new;
end;
$$;

comment on function wh.assert_school_work_done_by_grown_up is
  'A child''s own "Done" on school work is kept as submitted; only their guardians or an Admin make it done, or change it after.';

revoke execute on function wh.assert_school_work_done_by_grown_up() from public, anon, authenticated;

drop trigger if exists school_items_done_needs_grown_up on public.school_items;
create trigger school_items_done_needs_grown_up
  before insert or update on public.school_items
  for each row execute function wh.assert_school_work_done_by_grown_up();

-- The delivery clock asks "what was marked done since the last tick" across households.
create index if not exists school_items_waiting_idx on public.school_items (completed_at) where status = 'submitted';
