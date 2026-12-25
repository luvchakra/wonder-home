-- Who agreed to WonderHome's terms, which wording, and when (HOME-34).
--
-- One row per account per version. Written by the server when an account is
-- created (`legal/terms.ts`), never by a browser: a record people could write
-- themselves would show nothing. Its owner may read it; nobody changes it.
-- It goes with the account when that is deleted.
--
-- It hangs off auth.users, not profiles: a profile exists only once somebody
-- makes or joins a household, which is after they agreed.
--
-- New table only: safe in either order with the code (without it sign-up works
-- as before and the miss is logged).
--
-- Rollback: drop table public.terms_acceptances.

create table if not exists public.terms_acceptances (
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null check (version ~ '^[a-z0-9][a-z0-9.-]{2,60}$'),
  method text not null check (method in ('email', 'google', 'phone')),
  accepted_at timestamptz not null default now(),
  primary key (user_id, version)
);

comment on table public.terms_acceptances is
  'Which version of the terms an account agreed to at sign-up, how and when. Server-written, read by its owner.';

alter table public.terms_acceptances enable row level security;

drop policy if exists terms_acceptances_own_read on public.terms_acceptances;
create policy terms_acceptances_own_read on public.terms_acceptances
  for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.terms_acceptances from public, anon, authenticated, service_role;
grant select on public.terms_acceptances to authenticated;
grant select, insert on public.terms_acceptances to service_role;
