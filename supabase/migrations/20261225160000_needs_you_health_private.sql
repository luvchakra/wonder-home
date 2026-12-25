-- "Needs you" questions about a health document are only for whoever is asked
-- (follow-up to 20261224150000; stories 21-001 and 21-005).
--
-- A question carries the document's own title and date. Every Admin could read
-- (and close) every question of the household, although the document itself is
-- its sender's alone: an Admin's tap could not file it, it only withdrew the
-- sender's question. Now a health question is read and answered by the person
-- it was asked of; one with nobody to ask is settled by its default, as today.
-- Every other question is unchanged.
--
-- A request to approve a health entry ("Asmi asks: ...") was readable by every
-- member. Now: whoever asked, whoever was asked, and the Admins, who may
-- approve it (conversation/referral.ts). Who may approve is unchanged.
--
-- No stored row is changed. Safe in either order with the code.
--
-- Rollback: restore the three USING clauses from 20261114231500 (needs you)
-- and 20260917023243 (approvals), and drop wh.others_health_items.

create function wh.others_health_items()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select i.id
  from public.home_send_items i
  where i.classified_kind = 'health_document'
    and i.household_id in (select wh.member_households())
    and not exists (
      select 1 from wh.my_memberships() m
      where m.household_id = i.household_id and m.member_id = i.created_by_member_id
    );
$$;

comment on function wh.others_health_items is
  'Items sent to HomeSend that were read as somebody else''s health document: never the caller''s to read about.';

revoke all on function wh.others_health_items() from public, anon;
grant execute on function wh.others_health_items() to authenticated;

alter policy needs_you_items_select on public.needs_you_items using (
  (household_id, recipient_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
  or (
    household_id in (select wh.admin_households())
    and source <> 'homesend_health_for'
    and coalesce(prompt ->> 'kind', '') <> 'health_document'
    and subject_id not in (select wh.others_health_items())
  )
);

alter policy needs_you_items_update on public.needs_you_items using (
  (household_id, recipient_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
  or (
    household_id in (select wh.admin_households())
    and source <> 'homesend_health_for'
    and coalesce(prompt ->> 'kind', '') <> 'health_document'
    and subject_id not in (select wh.others_health_items())
  )
);

alter policy approvals_select_member on public.approvals using (
  household_id in (select wh.member_households())
  and (
    not (
      action_type like 'health.%'
      or action_type in ('record_health_appointment', 'log_health_issue', 'resolve_health_issue', 'log_vital', 'set_fitness_goal')
    )
    or household_id in (select wh.admin_households())
    or (household_id, approver_member_id) in (select m.household_id, m.member_id from wh.my_memberships() m)
    -- Through the proposal's own policy: whoever asked for it.
    or exists (select 1 from public.conversation_actions a where a.id = approvals.conversation_action_id)
  )
);
