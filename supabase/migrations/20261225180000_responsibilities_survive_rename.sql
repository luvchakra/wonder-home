-- A child's or pet's responsibilities survive a rename (02-013).
--
-- Setup writes homework, the school bag and pet care once per child and pet,
-- with the name in the key (`school.homework_done.asmi`). A rename left those
-- entries behind: reminders stopped finding them and setup offered them all
-- again. The keys stay as they are; the row remembers the name they were made
-- with, and everything that builds a key uses it (`own-outcome-key.ts`).

alter table public.household_members add column if not exists setup_name text;
alter table public.pets add column if not exists setup_name text;

comment on column public.household_members.setup_name is
  'The child''s name when it was first changed: the name inside their responsibilities'' keys. Null until a rename. Kept by wh.keep_child_setup_name.';
comment on column public.pets.setup_name is
  'The pet''s name when it was first changed: the name inside its responsibilities'' keys. Null until a rename. Kept by wh.keep_pet_setup_name.';

create or replace function wh.keep_child_setup_name() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Emptied by "Have your data deleted" (made inactive, renamed "Removed member"): the old name goes too.
  new.setup_name := case when new.status = 'inactive' then null else coalesce(old.setup_name, old.display_name) end;
  return new;
end;
$$;

create or replace function wh.keep_pet_setup_name() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.setup_name := coalesce(old.setup_name, old.name);
  return new;
end;
$$;

drop trigger if exists household_members_keep_setup_name on public.household_members;
create trigger household_members_keep_setup_name
  before update on public.household_members
  for each row when (old.member_type = 'child' and new.display_name is distinct from old.display_name)
  execute function wh.keep_child_setup_name();

drop trigger if exists pets_keep_setup_name on public.pets;
create trigger pets_keep_setup_name
  before update on public.pets
  for each row when (new.name is distinct from old.name)
  execute function wh.keep_pet_setup_name();

notify pgrst, 'reload schema';
