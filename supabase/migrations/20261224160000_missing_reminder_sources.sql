-- Reminders for appliances, groceries and rechecks (2026-12-24).
--
-- 1. A notification may be about a home appliance: its service, warranty or
--    service contract. The list of kinds a notification can be about gains
--    'home_asset'; every kind already allowed still is.
-- 2. A change to an appliance, a service request, what is at home or the list
--    to buy makes the household's next reminder check happen now, as a bill or
--    an event already does (wh.mark_reminders_due, 20261022100000).
--
-- No stored row is changed or deleted. Safe in either order: before it runs,
-- an appliance reminder is refused by the old check and tried again later.
--
-- Rollback: drop the four *_marks_reminders_due triggers below; delete
-- notifications with source_type 'home_asset' and put the old check back.

-- The rebuilt check is read from the live one, so no kind another migration added is lost.
do $check$
declare
  current_check text;
begin
  select pg_get_constraintdef(oid) into current_check
    from pg_constraint
   where conrelid = 'public.notifications'::regclass and conname = 'notifications_source_type_check';
  if current_check is null then
    raise exception 'notifications_source_type_check is missing';
  end if;
  if position('home_asset' in current_check) = 0 then
    execute 'alter table public.notifications drop constraint notifications_source_type_check';
    execute 'alter table public.notifications add constraint notifications_source_type_check '
      || replace(current_check, '''pet_care_need''::text', '''pet_care_need''::text, ''home_asset''::text');
  end if;
  select pg_get_constraintdef(oid) into current_check
    from pg_constraint
   where conrelid = 'public.notifications'::regclass and conname = 'notifications_source_type_check';
  if position('home_asset' in current_check) = 0 then
    raise exception 'home_asset was not added to notifications_source_type_check';
  end if;
end;
$check$;

create or replace trigger home_assets_marks_reminders_due
  after insert or update or delete on public.home_assets
  for each row execute function wh.mark_reminders_due();
create or replace trigger service_requests_marks_reminders_due
  after insert or update or delete on public.service_requests
  for each row execute function wh.mark_reminders_due();
create or replace trigger inventory_balances_marks_reminders_due
  after insert or update or delete on public.inventory_balances
  for each row execute function wh.mark_reminders_due();
create or replace trigger shopping_list_entries_marks_reminders_due
  after insert or update or delete on public.shopping_list_entries
  for each row execute function wh.mark_reminders_due();
