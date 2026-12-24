-- "The whole household" shares when someone is unavailable, never the details
-- (gap 3 of the 2026-12-24 review; stories 21-001 and 21-002).
--
-- The screen's own words for that choice are "for things like 'unavailable
-- 5-6pm', not the details". Every health table's SELECT policy nevertheless
-- handed the whole row (label, notes, provider, readings, the report file) to
-- every member once privacy_scope was 'household_operational'.
--
-- Now a health row is read only by its person, a guardian of the child it is
-- about, and, for 'selected_family', the people its person chose. What
-- 'household_operational' still gives everyone is wh.shared_health_busy():
-- who is unavailable and when, for appointments, and nothing about why.
--
-- Also closed, because each held a piece of the same detail:
--   * storage: the attached report's file;
--   * health_record_readings: what the report says;
--   * homesend_changes: what HomeSend filed or changed on a health record;
--   * storage: the original file sent to HomeSend, once it is read as a health
--     document (its row was already its sender's alone);
--   * homesend_decision_memories: that document's title;
--   * audit_events: an Admin read the kind of appointment, record or reading
--     of every other member. health.* entries are now their own actor's.
--
-- health_profiles keeps its policy: it holds a person's settings, no health
-- information. No stored row is changed. Safe in either order with the code:
-- the old code reads fewer rows, and the new code treats a missing function
-- as nobody being unavailable.
--
-- Rollback: put `or privacy_scope = 'household_operational'` back into the
-- policies below, and drop wh.others_health_uploads and the two
-- shared_health_busy functions.

-- 1. The health tables. Set forms, evaluated once per statement.
do $$
declare
  t text;
begin
  foreach t in array array[
    'health_appointments', 'health_issues', 'health_checkups', 'health_records', 'health_vitals',
    'health_measurement_routines', 'health_fitness_goals', 'health_fitness_sessions'
  ]
  loop
    execute format($policy$
      alter policy %I on public.%I using (
        household_id in (select wh.member_households())
        and (
          (household_id, member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
          or (household_id, member_id) in (select g.household_id, g.child_member_id from wh.my_guarded_children() g)
          or (
            privacy_scope = 'selected_family'
            and (household_id, member_id) in (select c.household_id, c.subject_member_id from wh.my_health_consents() c)
          )
        )
      )
    $policy$, t || '_select_visible', t);
  end loop;
end;
$$;

-- 2. What a report says, and the report itself: exactly as visible as the
-- record they belong to, by asking for the record through its own policy.
alter policy health_record_readings_select_visible on public.health_record_readings using (
  household_id in (select wh.member_households())
  and exists (
    select 1 from public.health_records r
    where r.id = health_record_readings.record_id
      and r.household_id = health_record_readings.household_id
  )
);

alter policy "health_records_select_visible" on storage.objects using (
  bucket_id = 'health-records'
  and exists (select 1 from public.health_records r where r.file_path = storage.objects.name)
);

-- 3. HomeSend's note of what it did to a health record: for whoever sent it,
-- and whoever may see the record.
alter policy homesend_changes_select_member on public.homesend_changes using (
  household_id in (select wh.member_households())
  and (
    domain <> 'health_document'
    or (household_id, created_by_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
    or exists (select 1 from public.health_records r where r.id = homesend_changes.entity_id)
  )
);

-- The original sent in. The row is its sender's alone (20260922150000), so the
-- file is too; the record's own copy lives in health-records, above.
create function wh.others_health_uploads()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select i.file_path
  from public.home_send_items i
  where i.classified_kind = 'health_document'
    and i.file_path is not null
    and i.household_id in (select wh.member_households())
    and not exists (
      select 1 from wh.my_memberships() m
      where m.household_id = i.household_id and m.member_id = i.created_by_member_id
    );
$$;

comment on function wh.others_health_uploads is
  'Paths of files sent to HomeSend that were read as somebody else''s health document: never the caller''s to open.';

revoke all on function wh.others_health_uploads() from public, anon;
grant execute on function wh.others_health_uploads() to authenticated;

create index home_send_items_health_idx on public.home_send_items (household_id) where classified_kind = 'health_document';

alter policy "home_send_select_household_member" on storage.objects using (
  bucket_id = 'home-send'
  and ((storage.foldername(name))[1])::uuid in (select wh.member_households())
  and name not in (select wh.others_health_uploads())
);

alter policy homesend_decision_memories_select_member on public.homesend_decision_memories using (
  household_id in (select wh.member_households())
  and (
    not (nearest_kind = 'health_record' or decision @> '[{"capability": "health_record"}]'::jsonb)
    or (household_id, sender_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
  )
);

-- 4. The activity list: an Admin sees their own health entries, not others'.
alter policy audit_events_select_admin on public.audit_events using (
  household_id is not null
  and household_id in (select wh.admin_households())
  and (
    event_type not like 'health.%'
    or (household_id, actor_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
  )
);

-- 5. The helper, for any caller that asks it directly.
create or replace function wh.may_see_health(p_household_id uuid, p_subject_member_id uuid, p_privacy_scope text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_household_id in (select wh.member_households())
    and (
      (p_household_id, p_subject_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
      or (p_household_id, p_subject_member_id) in (select g.household_id, g.child_member_id from wh.my_guarded_children() g)
      or (
        p_privacy_scope = 'selected_family'
        and (p_household_id, p_subject_member_id) in (select c.household_id, c.subject_member_id from wh.my_health_consents() c)
      )
    );
$$;

comment on function wh.may_see_health is
  'Whether the caller may read the details of a health row: its person, a guardian of the child, or someone its person chose. household_operational shares only wh.shared_health_busy.';

-- 6. What "The whole household" does share: who is unavailable, and when.
-- Rows the caller reads in full anyway are left out. The id is opaque; the
-- family event is there so an appointment already on the calendar shows once.
create function wh.shared_health_busy(p_household_id uuid, p_from timestamptz, p_to timestamptz)
returns table (id uuid, member_id uuid, busy_from timestamptz, busy_to timestamptz, family_event_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.member_id, a.starts_at, a.ends_at, a.family_event_id
  from public.health_appointments a
  where a.household_id = p_household_id
    and p_household_id in (select wh.member_households())
    and a.privacy_scope = 'household_operational'
    and a.status in ('proposed', 'confirmed')
    and a.starts_at >= p_from
    and a.starts_at < p_to
    and (a.household_id, a.member_id) not in (select m.household_id, m.member_id from wh.my_memberships() m)
    and (a.household_id, a.member_id) not in (select g.household_id, g.child_member_id from wh.my_guarded_children() g)
  order by a.starts_at
  limit 500;
$$;

comment on function wh.shared_health_busy is
  'When a member is unavailable for an appointment they shared with the whole household, and nothing about why.';

create function public.shared_health_busy(p_household_id uuid, p_from timestamptz, p_to timestamptz)
returns table (id uuid, member_id uuid, busy_from timestamptz, busy_to timestamptz, family_event_id uuid)
language sql
stable
security invoker
set search_path = ''
as $$
  select b.id, b.member_id, b.busy_from, b.busy_to, b.family_event_id from wh.shared_health_busy(p_household_id, p_from, p_to) b;
$$;

revoke all on function wh.shared_health_busy(uuid, timestamptz, timestamptz) from public, anon;
revoke all on function public.shared_health_busy(uuid, timestamptz, timestamptz) from public, anon, service_role;
grant execute on function wh.shared_health_busy(uuid, timestamptz, timestamptz) to authenticated;
grant execute on function public.shared_health_busy(uuid, timestamptz, timestamptz) to authenticated;

notify pgrst, 'reload schema';
