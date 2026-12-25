-- What the household sends to HomeSend is for its grown-ups (HOME-25; gap 3 of
-- the second 2026-12-24 review).
--
-- Bills & Finance is closed to househelpers and children, yet every member
-- could read every HomeSend item (bills, bank messages, receipts, amounts),
-- what became of it, and open its file. Now a grown-up of the household reads
-- it as before (another person's health document still stays its sender's
-- alone), and a househelper or a child reads and changes only what they sent.
--
-- The same for what else named a bill to them: the titles HomeSend remembers,
-- which addresses write to the household, a bill's attachments, its split,
-- skips and autopay.
--
-- No stored row is changed. Safe in either order with the code: the code reads
-- through these policies and simply receives fewer rows for a helper or child.
--
-- Rollback: put `household_id in (select wh.member_households())` back in the
-- policies below, and drop wh.grown_up_households and wh.my_home_send_files.

-- 1. Who counts as a grown-up: an active adult, and nobody given a child's or helper's role.
create function wh.grown_up_households()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.household_id
  from public.household_members m
  where m.profile_id = auth.uid()
    and m.status = 'active'
    and m.member_type = 'adult'
    and not exists (
      select 1 from public.household_roles r
      where r.household_id = m.household_id and r.member_id = m.id and r.role in ('child', 'helper')
    );
$$;

comment on function wh.grown_up_households is
  'Households the caller is an adult of: never those where they are a child or a househelper.';

-- The files the caller sent in themselves.
create function wh.my_home_send_files()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select i.file_path
  from public.home_send_items i
  join wh.my_memberships() m on m.household_id = i.household_id and m.member_id = i.created_by_member_id
  where i.file_path is not null;
$$;

comment on function wh.my_home_send_files is
  'Paths of the files the caller sent to HomeSend themselves.';

revoke all on function wh.grown_up_households() from public, anon;
revoke all on function wh.my_home_send_files() from public, anon;
grant execute on function wh.grown_up_households() to authenticated;
grant execute on function wh.my_home_send_files() to authenticated;

-- 2. The items.
alter policy home_send_items_select_member on public.home_send_items using (
  (household_id, created_by_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
  or (
    household_id in (select wh.grown_up_households())
    and classified_kind is distinct from 'health_document'
  )
);

alter policy home_send_items_update_member on public.home_send_items
using (
  household_id in (select wh.grown_up_households())
  or (household_id, created_by_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
)
with check (
  household_id in (select wh.grown_up_households())
  or (household_id, created_by_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
);

-- 3. What they became.
alter policy homesend_changes_select_member on public.homesend_changes using (
  (household_id, created_by_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
  or (
    household_id in (select wh.grown_up_households())
    and (
      domain <> 'health_document'
      or exists (select 1 from public.health_records r where r.id = homesend_changes.entity_id)
    )
  )
);

alter policy homesend_changes_update_member on public.homesend_changes using (
  undone_at is null
  and (
    household_id in (select wh.grown_up_households())
    or (household_id, created_by_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
  )
);

-- 4. The files, and removing them. A bill's own attachments live in the same bucket.
alter policy "home_send_select_household_member" on storage.objects using (
  bucket_id = 'home-send'
  and (
    name in (select wh.my_home_send_files())
    or (
      ((storage.foldername(name))[1])::uuid in (select wh.grown_up_households())
      and name not in (select wh.others_health_uploads())
    )
  )
);

alter policy "home_send_delete_member" on storage.objects using (
  bucket_id = 'home-send'
  and (
    name in (select wh.my_home_send_files())
    or ((storage.foldername(name))[1])::uuid in (select wh.grown_up_households())
  )
);

-- 5. The titles HomeSend remembers.
alter policy homesend_decision_memories_select_member on public.homesend_decision_memories using (
  (household_id, sender_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
  or (
    household_id in (select wh.grown_up_households())
    and not (nearest_kind = 'health_record' or decision @> '[{"capability": "health_record"}]'::jsonb)
  )
);

alter policy homesend_decision_memories_update_member on public.homesend_decision_memories
using (
  household_id in (select wh.grown_up_households())
  or (household_id, sender_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
)
with check (
  household_id in (select wh.grown_up_households())
  or (household_id, sender_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
);

-- 6. Who writes to the household: banks and billers are named here.
alter policy homesend_email_senders_select_member on public.homesend_email_senders using (household_id in (select wh.grown_up_households()));
alter policy homesend_email_allowlist_select_member on public.homesend_email_allowlist using (household_id in (select wh.grown_up_households()));

-- 7. A bill's own details, for whoever may see the bill (obligations_select).
do $$
declare
  t text;
begin
  foreach t in array array['bill_attachments', 'obligation_shares', 'obligation_skips', 'obligation_autopay', 'obligation_autopay_runs']
  loop
    execute format('alter policy %I on public.%I using (household_id in (select wh.finance_households()))', t || '_select', t);
  end loop;
end;
$$;

notify pgrst, 'reload schema';
