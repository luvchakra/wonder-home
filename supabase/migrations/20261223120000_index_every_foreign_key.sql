-- Every foreign key gets an index, as the project's own rule says (CLAUDE.md,
-- "Performance"). These had none: deleting or resetting a household, removing a
-- member and row-level security's household filter each read the whole table.
-- A nullable column is indexed only where it is filled, which is all a lookup
-- by value or a cascade needs.
--
-- Also gives "Reset home" a minute: it clears every household table in one
-- transaction, and a busy database could pass the ordinary statement limit.
--
-- Safe in either order: only adds indexes and one setting.
-- scripts/test-foreign-key-indexes-rls.mjs keeps it so.

create index if not exists approvals_household_id_fk_idx on public.approvals (household_id);
create index if not exists certification_items_household_id_fk_idx on public.certification_items (household_id);
create index if not exists chat_threads_household_id_fk_idx on public.chat_threads (household_id);
create index if not exists child_activities_household_id_fk_idx on public.child_activities (household_id);
create index if not exists child_activity_notes_activity_id_fk_idx on public.child_activity_notes (activity_id);
create index if not exists child_goals_household_id_fk_idx on public.child_goals (household_id);
create index if not exists consumables_household_id_fk_idx on public.consumables (household_id);
create index if not exists conversation_actions_household_id_fk_idx on public.conversation_actions (household_id);
create index if not exists health_appointments_member_id_fk_idx on public.health_appointments (member_id);
create index if not exists home_assets_household_id_fk_idx on public.home_assets (household_id);
create index if not exists integration_events_household_id_fk_idx on public.integration_events (household_id);
create index if not exists laundry_needs_household_id_fk_idx on public.laundry_needs (household_id);
create index if not exists meal_ingredient_needs_household_id_fk_idx on public.meal_ingredient_needs (household_id);
create index if not exists needs_you_items_household_id_fk_idx on public.needs_you_items (household_id);
create index if not exists notifications_household_id_fk_idx on public.notifications (household_id);
create index if not exists notifications_recipient_member_id_fk_idx on public.notifications (recipient_member_id);
create index if not exists outcome_exceptions_household_id_fk_idx on public.outcome_exceptions (household_id);
create index if not exists outcome_exceptions_outcome_id_fk_idx on public.outcome_exceptions (outcome_id);
create index if not exists outcomes_routine_id_fk_idx on public.outcomes (routine_id) where routine_id is not null;
create index if not exists payment_provider_plans_plan_price_id_fk_idx on public.payment_provider_plans (plan_price_id);
create index if not exists pets_household_id_fk_idx on public.pets (household_id);
create index if not exists plan_prices_plan_key_fk_idx on public.plan_prices (plan_key);
create index if not exists recipes_household_id_fk_idx on public.recipes (household_id);
create index if not exists school_communications_household_id_fk_idx on public.school_communications (household_id);
create index if not exists school_exam_papers_exam_id_fk_idx on public.school_exam_papers (exam_id);
create index if not exists school_exam_papers_household_id_fk_idx on public.school_exam_papers (household_id);
create index if not exists school_exam_types_household_id_fk_idx on public.school_exam_types (household_id);
create index if not exists school_exams_household_id_fk_idx on public.school_exams (household_id);
create index if not exists school_teachers_household_id_fk_idx on public.school_teachers (household_id);
create index if not exists school_timetable_periods_household_id_fk_idx on public.school_timetable_periods (household_id);
create index if not exists service_requests_household_id_fk_idx on public.service_requests (household_id);
create index if not exists spend_anomalies_household_id_fk_idx on public.spend_anomalies (household_id);
create index if not exists trivia_rejections_member_id_fk_idx on public.trivia_rejections (member_id);
create index if not exists whatsapp_identities_member_id_fk_idx on public.whatsapp_identities (member_id);

alter function public.reset_household(uuid, uuid, text) set statement_timeout = '60s';
