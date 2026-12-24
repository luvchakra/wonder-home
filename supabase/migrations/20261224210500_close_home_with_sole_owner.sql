-- An owner with nobody to hand the home to can have their data deleted.
--
-- Until now `public.fulfill_member_deletion` refused every owner. When no other
-- adult in the home signs in to WonderHome there is nobody to hand it to, so
-- the owner's request, once its 30 days are over, now closes the home:
--
--   everything Reset home clears goes (`public.reset_household`, in the same
--   transaction), then the owner's own rows, profile and sign-in as for anyone
--   else, and the sign-ins of children who belong to no other home. Every
--   uploaded file under the home joins the list the server empties.
--
-- What stays: the household's row, renamed "Closed home" and marked closed, with
-- its plan and billing history, metering and audit trail, naming nobody.
--
-- It waits (`is_owner`) while another adult who signs in is in the home, and
-- (`paid_plan`) while a payment provider is still charging for the plan. The
-- function is otherwise as 20261224153017 wrote it. Running this migration
-- changes no stored row, and it is safe before or after the code.

create or replace function public.fulfill_member_deletion(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.privacy_requests%rowtype;
  v_member public.household_members%rowtype;
  v_household uuid;
  v_person uuid;
  v_profile uuid;
  v_pair text;
  v_table text;
  v_column text;
  v_ids uuid[];
  v_gone uuid[] := '{}';
  v_health uuid[] := '{}';
  v_provenance uuid[];
  v_emails text[];
  v_items uuid[];
  v_health_items uuid[];
  v_files jsonb := '[]'::jsonb;
  v_rows bigint := 0;
  v_count bigint;
  v_account boolean := false;
  v_closed boolean := false;
  v_reset jsonb;
  v_children uuid[] := '{}';
begin
  select * into v_request from public.privacy_requests where id = p_request_id for update;
  if not found or v_request.kind <> 'deletion' then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if v_request.status <> 'pending' or v_request.acts_at is null or v_request.acts_at > now() then
    raise exception 'request_not_due' using errcode = '22023';
  end if;

  v_household := v_request.household_id;
  v_person := v_request.subject_member_id;

  select * into v_member
  from public.household_members
  where id = v_person and household_id = v_household
  for update;
  if not found then
    -- The row it pointed at went some other way (a home reset, say).
    update public.privacy_requests set status = 'completed', completed_at = now() where id = p_request_id;
    return jsonb_build_object('member_id', null, 'rows_removed', 0, 'account_deleted', false);
  end if;

  -- The lock keeps a handover from making them the owner, or anyone joining, while this runs.
  perform 1 from public.households where id = v_household for update;
  if exists (select 1 from public.households where id = v_household and owner_member_id = v_person) then
    -- Another adult who signs in is still here: the owner hands over, or that person leaves, first.
    if exists (
      select 1 from public.household_members m
      where m.household_id = v_household and m.id <> v_person
        and m.member_type = 'adult' and m.status = 'active' and m.profile_id is not null
    ) then
      raise exception 'is_owner' using errcode = '42501';
    end if;
    -- A plan a provider still charges for is ended by the owner first, so nobody pays for a closed home.
    if exists (
      select 1 from public.household_subscriptions s
      where s.household_id = v_household and s.provider is not null and s.plan_key <> 'free'
        and s.status <> 'cancelled' and not s.cancel_at_period_end
    ) then
      raise exception 'paid_plan' using errcode = '42501';
    end if;
    v_closed := true;
  end if;

  v_profile := v_member.profile_id;

  -- Closing the home: the same clearing Reset home does, then the owner below like anyone else.
  if v_closed then
    select coalesce(array_agg(m.profile_id), '{}') into v_children
    from public.household_members m
    where m.household_id = v_household and m.member_type = 'child' and m.profile_id is not null;

    v_reset := public.reset_household(v_household, v_profile, (select name from public.households where id = v_household));
    v_rows := v_rows + (v_reset ->> 'rows_deleted')::bigint;

    select coalesce(jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'path', o.name)), '[]'::jsonb) into v_files
    from storage.objects o
    where o.bucket_id in ('avatars', 'home-send', 'health-records')
      and split_part(o.name, '/', 1) = v_household::text;

    update public.households
    set name = 'Closed home', status = 'closed'
    where id = v_household;
  end if;

  -- Their addresses, read before the rows holding them go.
  select coalesce(array_agg(distinct lower(btrim(e))), '{}') into v_emails
  from (
    select email as e from public.household_member_emails where household_id = v_household and member_id = v_person
    union all
    select email from public.household_member_contacts where household_id = v_household and member_id = v_person
    union all
    select u.email::text from auth.users u where u.id = v_profile
  ) s
  where e is not null and btrim(e) <> '';

  -- An address another member also uses (a shared family inbox) is not theirs alone.
  select coalesce(array_agg(e), '{}') into v_emails
  from unnest(v_emails) e
  where not exists (select 1 from public.household_member_emails o where o.household_id = v_household and o.member_id <> v_person and lower(btrim(o.email)) = e)
    and not exists (select 1 from public.household_member_contacts o where o.household_id = v_household and o.member_id <> v_person and lower(btrim(o.email)) = e);

  -- Health: ids, evidence and files, read before the records go.
  foreach v_pair in array wh.member_deletion_removed() loop
    v_table := split_part(v_pair, '.', 1);
    continue when v_table not like 'health\_%' or v_table = 'health_consents';
    execute format('select coalesce(array_agg(id), ''{}'') from public.%I where household_id = $1 and member_id = $2', v_table)
      into v_ids using v_household, v_person;
    v_health := v_health || v_ids;
  end loop;

  select coalesce(array_agg(distinct p), '{}') into v_provenance
  from (
    select provenance_id p from public.health_records where household_id = v_household and member_id = v_person
    union all select provenance_id from public.health_issues where household_id = v_household and member_id = v_person
    union all select provenance_id from public.health_vitals where household_id = v_household and member_id = v_person
    union all select provenance_id from public.health_fitness_goals where household_id = v_household and member_id = v_person
    union all select provenance_id from public.health_fitness_sessions where household_id = v_household and member_id = v_person
  ) s where p is not null;

  select v_files || coalesce(jsonb_agg(jsonb_build_object('bucket', 'health-records', 'path', f)), '[]'::jsonb) into v_files
  from (
    select file_path f from public.health_records where household_id = v_household and member_id = v_person
    union
    select g.file_path from public.health_record_readings g join public.health_records r on r.id = g.record_id
    where r.household_id = v_household and r.member_id = v_person
  ) s
  where f is not null
    and not exists (select 1 from public.health_records o where o.file_path = s.f and o.member_id <> v_person);

  -- Calendar entries that are theirs alone: private ones, the ones made from
  -- their health appointments, their birthday and special day.
  select coalesce(array_agg(id), '{}') into v_ids
  from public.family_events
  where household_id = v_household
    and (
      (owner_member_id = v_person and visibility <> 'household')
      or external_id in ('member_birthday:' || v_person::text, 'member_special_occasion:' || v_person::text)
      or id in (select family_event_id from public.health_appointments where household_id = v_household and member_id = v_person and family_event_id is not null)
    );
  v_gone := v_gone || v_ids;
  delete from public.family_events where id = any (v_ids);
  get diagnostics v_count = row_count;
  v_rows := v_rows + v_count;

  -- Approvals that quote what they asked HomeTalk for.
  delete from public.approvals a
  using public.conversation_actions c join public.conversation_sessions s on s.id = c.session_id
  where a.conversation_action_id = c.id and a.household_id = v_household and s.member_id = v_person;
  get diagnostics v_count = row_count;
  v_rows := v_rows + v_count;

  -- Every row that is about them.
  foreach v_pair in array wh.member_deletion_removed() loop
    v_table := split_part(v_pair, '.', 1);
    v_column := split_part(v_pair, '.', 2);
    if exists (
      select 1 from pg_catalog.pg_attribute
      where attrelid = format('public.%I', v_table)::regclass and attname = 'id' and not attisdropped
        and atttypid = 'uuid'::regtype
    ) then
      execute format('with gone as (delete from public.%I where household_id = $1 and %I = $2 returning id) select coalesce(array_agg(id), ''{}'') from gone', v_table, v_column)
        into v_ids using v_household, v_person;
      v_gone := v_gone || v_ids;
      v_rows := v_rows + coalesce(array_length(v_ids, 1), 0);
    else
      execute format('delete from public.%I where household_id = $1 and %I = $2', v_table, v_column) using v_household, v_person;
      get diagnostics v_count = row_count;
      v_rows := v_rows + v_count;
    end if;
  end loop;
  v_gone := v_gone || v_health;

  delete from public.health_provenance p
  where p.id = any (v_provenance)
    and not exists (select 1 from public.health_records where provenance_id = p.id)
    and not exists (select 1 from public.health_issues where provenance_id = p.id)
    and not exists (select 1 from public.health_vitals where provenance_id = p.id)
    and not exists (select 1 from public.health_fitness_goals where provenance_id = p.id)
    and not exists (select 1 from public.health_fitness_sessions where provenance_id = p.id);

  -- What they sent in (by hand, by WhatsApp, or mailed from their own address),
  -- and anything anyone sent in that became one of their health records.
  select coalesce(array_agg(distinct i), '{}') into v_health_items
  from (
    select intake_id i from public.homesend_changes where household_id = v_household and entity_id = any (v_health)
    union all
    select id from public.home_send_items where household_id = v_household and routed_id = any (v_health)
  ) s;

  with recursive theirs as (
    select id from public.home_send_items
    where household_id = v_household
      and (created_by_member_id = v_person or lower(btrim(sender_address)) = any (v_emails) or id = any (v_health_items))
    union
    select c.id from public.home_send_items c join theirs t on c.parent_item_id = t.id
  )
  select coalesce(array_agg(id), '{}') into v_items from theirs;

  -- The trail of a record that has just gone goes too.
  delete from public.homesend_changes where household_id = v_household and entity_id = any (v_gone);

  -- The document behind a shared bill or purchase stays with it; a voice note
  -- or a health document never does.
  select v_files || coalesce(jsonb_agg(jsonb_build_object('bucket', 'home-send', 'path', f)), '[]'::jsonb) into v_files
  from (
    select distinct i.file_path f from public.home_send_items i
    where i.id = any (v_items) and i.file_path is not null
      and (
        i.source = 'audio_note' or i.id = any (v_health_items)
        or not exists (select 1 from public.homesend_changes c where c.intake_id = i.id and c.domain in ('bill', 'purchase'))
      )
  ) s
  where not exists (select 1 from public.home_send_items o where o.file_path = s.f and o.id <> all (v_items))
    and not exists (select 1 from public.bill_attachments b where b.file_path = s.f);

  -- An item that became something the household still has keeps an empty shell,
  -- so that record keeps its Checking mark and Undo; the words go.
  update public.home_send_items i
  set raw_text = case when k.keep_file then null else 'Removed' end,
      file_path = case when k.keep_file then i.file_path end,
      source = case when k.keep_file then i.source when i.created_by_member_id is null then 'email' else 'pasted_text' end,
      parent_item_id = case when k.keep_file then i.parent_item_id end,
      extracted = null, understanding = null, plan = null, receipt = null,
      sender_address = null, subject = null, source_url = null, external_id = null, content_hash = null
  from (
    select x.id,
      x.file_path is not null
        and not exists (select 1 from jsonb_array_elements(v_files) f where f ->> 'path' = x.file_path)
        and x.source <> 'audio_note' and x.id <> all (v_health_items) as keep_file
    from public.home_send_items x where x.id = any (v_items)
  ) k
  where k.id = i.id
    and exists (select 1 from public.homesend_changes c where c.intake_id = i.id);

  update public.homesend_changes set evidence = null where intake_id = any (v_items) and evidence is not null;
  delete from public.homesend_decision_memories where household_id = v_household and intake_id = any (v_items);

  delete from public.home_send_items i
  where i.id = any (v_items)
    and not exists (select 1 from public.homesend_changes c where c.intake_id = i.id)
    and not exists (select 1 from public.home_send_items p where p.parent_item_id = i.id);
  get diagnostics v_count = row_count;
  v_rows := v_rows + v_count;
  -- A mail left empty only because a kept attachment hangs from it.
  update public.home_send_items i
  set raw_text = 'Removed', file_path = null, source = 'email', extracted = null, understanding = null, plan = null, receipt = null,
      sender_address = null, subject = null, source_url = null, external_id = null, content_hash = null
  where i.id = any (v_items) and i.created_by_member_id is null and i.parent_item_id is null
    and exists (select 1 from public.home_send_items p where p.parent_item_id = i.id)
    and i.raw_text is distinct from 'Removed';
  v_gone := v_gone || array(select x from unnest(v_items) x where not exists (select 1 from public.home_send_items i where i.id = x));

  -- Lists of addresses and answers that name them.
  delete from public.homesend_email_senders where household_id = v_household and lower(btrim(address)) = any (v_emails);
  delete from public.homesend_email_allowlist where household_id = v_household and lower(btrim(value)) = any (v_emails);
  delete from public.household_invitations where household_id = v_household and lower(btrim(email)) = any (v_emails);
  delete from public.amaf_answers where household_id = v_household and (subject_id = v_person::text or value::text like '%' || v_person::text || '%');

  -- Shared things they looked after: the thing stays, with nobody in charge.
  foreach v_pair in array wh.member_deletion_unassigned() loop
    v_table := split_part(v_pair, '.', 1);
    v_column := split_part(v_pair, '.', 2);
    execute format('update public.%I set %I = null where %I = $1 and %I = $2', v_table, v_column, case when v_table = 'households' then 'id' else 'household_id' end, v_column)
      using v_household, v_person;
  end loop;

  -- Copies and reminders made from what has gone, whoever they were sent to.
  delete from public.notifications where household_id = v_household and source_id = any (v_gone);
  delete from public.needs_you_items where household_id = v_household and subject_id = any (v_gone);
  delete from public.schedule_conflicts where household_id = v_household and (left_id = any (v_gone) or right_id = any (v_gone));
  delete from public.homebrain_consolidations where household_id = v_household and memory_ids && v_gone;
  delete from public.ai_corrections where household_id = v_household and source_id = any (v_gone);
  -- Facts are rebuilt from the records: drop those about them, and ask again for the ones that still have a record.
  with dropped as (
    delete from public.household_facts
    where household_id = v_household
      and (v_person = any (subjects) or source_id = any (v_gone::text[]) or item::text like '%' || v_person::text || '%')
    returning source_table, source_id
  )
  insert into public.knowledge_outbox (household_id, source_table, source_id)
  select distinct v_household, source_table, source_id from dropped
  on conflict (household_id, source_table, source_id) do update set queued_at = clock_timestamp();
  -- The household's stored picture for the assistant: made again when next needed.
  delete from public.household_context where household_id = v_household;

  if v_member.avatar_path is not null then
    v_files := v_files || jsonb_build_array(jsonb_build_object('bucket', 'avatars', 'path', v_member.avatar_path));
  end if;

  update public.household_members
  set display_name = 'Removed member',
      profile_id = null,
      status = 'inactive',
      date_of_birth = null,
      age_years = null,
      age_recorded_on = null,
      gender = null,
      nickname = null,
      nickname_preferred = false,
      relationship = null,
      occupation = null,
      school_or_work_location = null,
      special_occasion_label = null,
      special_occasion_date = null,
      avatar_path = null,
      notes = null,
      work_arrangement = null,
      work_starts_at = null,
      work_ends_at = null,
      language = null,
      date_format = null,
      time_format = null,
      measurement_system = null,
      locale_setup_status = null,
      locale_setup_step = null,
      live_engine = null
  where id = v_person;

  -- Files go to the list the server empties once Storage confirms each one.
  insert into public.privacy_file_removals (household_id, bucket, path)
  select distinct v_household, f ->> 'bucket', f ->> 'path' from jsonb_array_elements(v_files) f
  on conflict (bucket, path) do nothing;

  if v_profile is not null then
    delete from public.app_feedback where household_id = v_household and profile_id = v_profile;
    update public.audit_events set actor_profile_id = null where household_id = v_household and actor_profile_id = v_profile;

    -- The sign-in itself goes when this was their only home. Staff keep theirs.
    if not exists (select 1 from public.household_members m where m.profile_id = v_profile and m.status <> 'inactive')
       and not exists (select 1 from public.platform_admins a where a.profile_id = v_profile)
    then
      delete from auth.users where id = v_profile;
      delete from public.profiles where id = v_profile;
      v_account := true;
    end if;
  end if;

  -- A child's sign-in was made for this home and nobody is left to look after
  -- it. Any other grown-up's or helper's sign-in is their own, and stays.
  if v_closed then
    v_children := array(
      select c from unnest(v_children) c
      where not exists (select 1 from public.household_members m where m.profile_id = c and m.status <> 'inactive')
        and not exists (select 1 from public.platform_admins a where a.profile_id = c)
    );
    update public.audit_events set actor_profile_id = null where household_id = v_household and actor_profile_id = any (v_children);
    delete from auth.users where id = any (v_children);
    delete from public.profiles where id = any (v_children);
  end if;

  update public.privacy_requests set status = 'completed', completed_at = now() where id = p_request_id;

  -- That it happened, never what was in it.
  insert into public.audit_events (household_id, event_type, target_table, target_id, metadata)
  values (v_household, 'privacy.deletion_fulfilled', 'household_members', v_person,
          jsonb_build_object('requestId', p_request_id, 'rowsRemoved', v_rows, 'accountDeleted', v_account, 'homeClosed', v_closed));

  return jsonb_build_object('member_id', v_person, 'rows_removed', v_rows, 'account_deleted', v_account, 'home_closed', v_closed);
end;
$$;

comment on function public.fulfill_member_deletion(uuid) is
  'Carries out one matured deletion request in one transaction: the person''s own rows go, shared records stay unassigned, their sign-in goes when this was their only home. An owner nobody can take over from closes the home; any other owner is refused. Service role only.';

revoke all on function public.fulfill_member_deletion(uuid) from public, anon, authenticated;
grant execute on function public.fulfill_member_deletion(uuid) to service_role;
