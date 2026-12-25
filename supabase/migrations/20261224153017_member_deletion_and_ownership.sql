-- "Have your data deleted" removes what is the person's, and an owner can hand
-- over ownership (story 15-007 / 16-007 follow-up, 2026-12-24).
--
-- Until now a matured deletion request blanked the member row, languages and
-- roles and nothing else: the person's phone, email, health records, chats
-- with HomeTalk and everything else about them stayed. And the owner was told
-- to hand over ownership first, with no way to do it.
--
--   wh.member_deletion_removed()          the table.column pairs whose rows go with
--                                         the person. Mirrored in
--                                         packages/core/src/privacy/member-deletion.json;
--                                         scripts/test-member-deletion-rls.mjs fails when
--                                         a new reference to a member is classified nowhere.
--   public.fulfill_member_deletion()      one matured request, one transaction.
--   public.privacy_file_removals          uploaded files still to be removed from Storage
--                                         (Storage is not in the transaction).
--   public.transfer_household_ownership() the owner hands the home to another adult.
--   households_guard_owner                only that function changes the owner.
--
-- Nothing here deletes anything when it is applied. Safe in either order with
-- the code: until this runs, a matured request stays pending and is retried,
-- and handing over answers "not available yet".

-- 1. Files waiting to be removed ---------------------------------------------

create table public.privacy_file_removals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  bucket text not null check (bucket in ('avatars', 'home-send', 'health-records')),
  path text not null check (length(path) between 1 and 1000),
  created_at timestamptz not null default now(),
  unique (bucket, path)
);

comment on table public.privacy_file_removals is
  'Uploaded files of a person whose data was deleted, until Storage confirms they are gone. Server-only.';

create index privacy_file_removals_household_idx on public.privacy_file_removals (household_id);

alter table public.privacy_file_removals enable row level security;
revoke all on public.privacy_file_removals from anon, authenticated;
grant select, insert, update, delete on public.privacy_file_removals to service_role;
-- Only the household column, and the policy below still hides every row: it
-- lets the tenant-isolation test query this table like any other.
grant select (household_id) on public.privacy_file_removals to authenticated;

create policy privacy_file_removals_no_client_access
  on public.privacy_file_removals for all
  to anon, authenticated
  using (false)
  with check (false);

-- 2. What goes with the person -------------------------------------------------

create or replace function wh.member_deletion_removed()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    -- How to reach them, where they are, how they sign in to a channel.
    'household_member_contacts.member_id',
    'household_member_emails.member_id',
    'household_member_phones.member_id',
    'whatsapp_messages.member_id',
    'whatsapp_link_requests.member_id',
    'whatsapp_identities.member_id',
    'external_voice_identities.member_id',
    'integration_identities.member_id',
    'instamart_connections.member_id',
    'instamart_oauth_states.member_id',
    'instamart_tokens.member_id',
    'push_subscriptions.member_id',
    'member_location_sharing.member_id',
    'member_locations.member_id',
    'member_work_places.member_id',
    'household_invitations.member_id',
    'household_invitations.accepted_member_id',
    -- Health.
    'health_appointments.member_id',
    'health_checkups.member_id',
    'health_consents.subject_member_id',
    'health_consents.viewer_member_id',
    'health_fitness_goals.member_id',
    'health_fitness_sessions.member_id',
    'health_issues.member_id',
    'health_measurement_routines.member_id',
    'health_profiles.member_id',
    'health_records.member_id',
    'health_vitals.member_id',
    -- Who they are, and what WonderHome learned about them.
    'amaf_answers.member_id',
    'certification_items.member_id',
    'food_preferences.member_id',
    'helper_profiles.member_id',
    'homesend_decision_memories.sender_member_id',
    'homesend_learned_defaults.value_member_id',
    'laundry_needs.for_member_id',
    'member_guardians.child_member_id',
    'member_guardians.guardian_member_id',
    'member_languages.member_id',
    'member_relationships.member_id',
    'member_relationships.related_member_id',
    'memories.member_id',
    'ai_corrections.corrected_by_member_id',
    -- What they said, and what was said to them.
    'agent_runs.initiating_member_id',
    'chat_message_reactions.member_id',
    'chat_messages.author_member_id',
    'chat_participants.member_id',
    'conversation_sessions.member_id',
    'needs_you_items.recipient_member_id',
    'notifications.recipient_member_id',
    -- Their time, settings and roles.
    'availability_exceptions.member_id',
    'calendar_preferences.member_id',
    'calendar_subscriptions.owner_member_id',
    'event_participants.member_id',
    'household_roles.member_id',
    'member_availability.member_id',
    'notification_channel_mutes.member_id',
    'notification_preferences.member_id',
    'reminder_preferences.member_id',
    'step_up_verifications.member_id',
    -- School, activities, goals and play.
    'child_activities.child_member_id',
    'child_companions.member_id',
    'child_goal_checkins.child_member_id',
    'child_goals.child_member_id',
    'companion_sayings_heard.member_id',
    'portal_scrape_urls.child_member_id',
    'school_channels.child_member_id',
    'school_communications.child_member_id',
    'school_documents.child_member_id',
    'school_enrolments.child_member_id',
    'school_exams.child_member_id',
    'school_items.child_member_id',
    'school_teachers.child_member_id',
    'school_timetable_periods.child_member_id',
    'study_sessions.child_member_id',
    'trivia_profiles.member_id',
    'trivia_rejections.member_id',
    'trivia_shown.member_id',
    'trivia_topics.member_id'
  ]::text[]
$$;

comment on function wh.member_deletion_removed() is
  'table.column pairs whose rows go when a person''s data is deleted. Mirrored in packages/core/src/privacy/member-deletion.json; scripts/test-member-deletion-rls.mjs fails if they differ.';

-- Shared things the person was in charge of: the thing stays, with nobody in charge.
create or replace function wh.member_deletion_unassigned()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'family_events.owner_member_id',
    'gift_plans.responsible_member_id',
    'home_assets.responsible_member_id',
    'households.key_member_id',
    'meals.cook_member_id',
    'obligations.responsible_member_id',
    'outcomes.owner_member_id',
    'pet_care_needs.responsible_member_id',
    'responsibilities.backup_member_id',
    'responsibilities.primary_member_id'
  ]::text[]
$$;

comment on function wh.member_deletion_unassigned() is
  'table.column pairs emptied when a person''s data is deleted: the shared record stays, unassigned. Mirrored in packages/core/src/privacy/member-deletion.json.';

grant execute on function wh.member_deletion_removed() to service_role;
grant execute on function wh.member_deletion_unassigned() to service_role;

-- 3. Fulfilling one matured request ---------------------------------------------
--
-- One transaction: a failure part-way leaves everything as it was and the
-- request pending. The member row stays, emptied ("Removed member"), so what
-- the household keeps (what was paid, who added what to a list, the audit
-- trail) still points at a row, one that no longer names anybody.
--
-- The request is the authority: it must be a deletion, still pending and past
-- its date, and the household's owner is refused. Nothing takes a member id.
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

  -- The lock keeps a handover from making them the owner while this runs.
  perform 1 from public.households where id = v_household for update;
  if exists (select 1 from public.households where id = v_household and owner_member_id = v_person) then
    raise exception 'is_owner' using errcode = '42501';
  end if;

  v_profile := v_member.profile_id;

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

  update public.privacy_requests set status = 'completed', completed_at = now() where id = p_request_id;

  -- That it happened, never what was in it.
  insert into public.audit_events (household_id, event_type, target_table, target_id, metadata)
  values (v_household, 'privacy.deletion_fulfilled', 'household_members', v_person,
          jsonb_build_object('requestId', p_request_id, 'rowsRemoved', v_rows, 'accountDeleted', v_account));

  return jsonb_build_object('member_id', v_person, 'rows_removed', v_rows, 'account_deleted', v_account);
end;
$$;

comment on function public.fulfill_member_deletion(uuid) is
  'Carries out one matured deletion request in one transaction: the person''s own rows go, shared records stay unassigned, their sign-in goes when this was their only home. Refuses the owner. Service role only.';

revoke all on function public.fulfill_member_deletion(uuid) from public, anon, authenticated;
grant execute on function public.fulfill_member_deletion(uuid) to service_role;

-- 4. Handing over ownership ------------------------------------------------------
--
-- Service role only, like the reset: the server proves the owner's identity
-- with a fresh step-up first. It checks the owner again, itself.
create or replace function public.transfer_household_ownership(
  p_household_id uuid,
  p_actor_profile_id uuid,
  p_new_owner_member_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household public.households%rowtype;
  v_owner_profile uuid;
  v_target public.household_members%rowtype;
  v_old_since timestamptz;
  v_new_since timestamptz;
begin
  if p_household_id is null or p_actor_profile_id is null or p_new_owner_member_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  select * into v_household from public.households where id = p_household_id for update;
  if not found then
    raise exception 'household_not_found' using errcode = 'P0002';
  end if;

  select m.profile_id into v_owner_profile
  from public.household_members m
  where m.id = v_household.owner_member_id and m.household_id = p_household_id and m.status = 'active';
  if v_owner_profile is null or v_owner_profile <> p_actor_profile_id then
    raise exception 'not_owner' using errcode = '42501';
  end if;

  -- An adult who can sign in, still here, not already the owner, not leaving.
  select * into v_target from public.household_members
  where id = p_new_owner_member_id and household_id = p_household_id
  for update;
  if not found or v_target.id = v_household.owner_member_id or v_target.status <> 'active'
     or v_target.member_type <> 'adult' or v_target.profile_id is null
     or exists (
       select 1 from public.privacy_requests r
       where r.household_id = p_household_id and r.subject_member_id = v_target.id
         and r.kind = 'deletion' and r.status in ('pending', 'ready')
     )
  then
    raise exception 'not_eligible' using errcode = '22023';
  end if;

  -- When each became an Admin is kept: a handover does not restart setup week.
  select min(created_at) into v_old_since from public.household_roles
  where household_id = p_household_id and member_id = v_household.owner_member_id and role in ('head', 'administrator');
  select min(created_at) into v_new_since from public.household_roles
  where household_id = p_household_id and member_id = v_target.id and role = 'administrator';

  update public.households set owner_member_id = v_target.id, updated_at = now() where id = p_household_id;

  delete from public.household_roles where household_id = p_household_id and role = 'head';
  delete from public.household_roles where household_id = p_household_id and member_id = v_target.id and role = 'administrator';
  insert into public.household_roles (household_id, member_id, role, created_at)
  values
    (p_household_id, v_target.id, 'head', coalesce(v_new_since, now())),
    (p_household_id, v_household.owner_member_id, 'administrator', coalesce(v_old_since, now()))
  on conflict (household_id, member_id, role) do nothing;

  insert into public.audit_events (household_id, actor_member_id, actor_profile_id, event_type, target_table, target_id, metadata)
  values (p_household_id, v_household.owner_member_id, p_actor_profile_id, 'household.ownership_transferred',
          'household_members', v_target.id, '{}'::jsonb);

  return jsonb_build_object('owner_member_id', v_target.id, 'previous_owner_member_id', v_household.owner_member_id);
end;
$$;

comment on function public.transfer_household_ownership(uuid, uuid, uuid) is
  'The owner hands the home to another adult who can sign in, and stays an Admin. Service role only; the server checks step-up first.';

revoke all on function public.transfer_household_ownership(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.transfer_household_ownership(uuid, uuid, uuid) to service_role;

-- Any Admin may edit the household row (its name, its region), and that policy
-- also let one name themselves the owner through the API. Only the handover
-- above, the reset and household creation may touch it.
create or replace function wh.guard_household_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.owner_member_id is distinct from old.owner_member_id and current_user in ('authenticated', 'anon') then
    raise exception 'Ownership is handed over by the owner, not edited.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger households_guard_owner
  before update of owner_member_id on public.households
  for each row execute function wh.guard_household_owner();

notify pgrst, 'reload schema';
