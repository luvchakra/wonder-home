-- Customer tickets (story 16-023, the owner 2026-12-29: "once that is
-- submitted, ... create a ticket in the system").
--
-- One row per message still to be handed to the WonderApps portal, or handed
-- over already. It holds the message's own id and the ticket's number and
-- nothing a person wrote, so it can outlive the message: when the message is
-- removed, by anyone and by any path, the row says the portal must forget it.
--
-- Nothing is queued until platform staff turn "feedback.tickets" on (Platform
-- admin → Feedback / complaints), so only messages sent after that go over.
--
-- New table and triggers only: safe in either order with the code.
--
-- Rollback: drop the two triggers on app_feedback, the two functions, then the table.

create table if not exists public.feedback_tickets (
  ref uuid primary key,
  state text not null default 'waiting' check (state in ('waiting', 'sent', 'refused', 'gave_up')),
  ticket text check (char_length(ticket) between 1 and 40),
  forget boolean not null default false,
  attempts integer not null default 0 check (attempts >= 0),
  last_status integer,
  -- A minute back, so a server whose clock is a little behind takes a new one at once.
  next_try_at timestamptz not null default now() - interval '1 minute',
  created_at timestamptz not null default now()
);

comment on table public.feedback_tickets is
  'Which messages from Feedback / complaints have been handed to the WonderApps portal as customer tickets. No words and no person. Service role only.';

create index if not exists feedback_tickets_due_idx on public.feedback_tickets (next_try_at) where state = 'waiting' or forget;

alter table public.feedback_tickets enable row level security;
-- Says in words what row-level security already does: no session reads or writes here.
drop policy if exists feedback_tickets_no_client_read on public.feedback_tickets;
create policy feedback_tickets_no_client_read on public.feedback_tickets for select to authenticated using (false);
revoke all on public.feedback_tickets from anon, authenticated;
grant select, insert, update, delete on public.feedback_tickets to service_role;

create or replace function wh.queue_feedback_ticket()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if exists (select 1 from public.platform_settings s where s.key = 'feedback.tickets' and s.value = 'on') then
    insert into public.feedback_tickets (ref) values (new.id) on conflict (ref) do nothing;
  end if;
  return null;
end;
$$;

create or replace function wh.forget_feedback_ticket()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  -- Never tried: the portal has nothing to forget.
  delete from public.feedback_tickets t where t.ref = old.id and t.attempts = 0;
  -- A try under way keeps its turn (next_try_at), so "forget" always follows it.
  update public.feedback_tickets t set forget = true where t.ref = old.id;
  return null;
end;
$$;

revoke all on function wh.queue_feedback_ticket() from public, anon, authenticated;
revoke all on function wh.forget_feedback_ticket() from public, anon, authenticated;

create or replace trigger app_feedback_queue_ticket
  after insert on public.app_feedback
  for each row execute function wh.queue_feedback_ticket();

create or replace trigger app_feedback_forget_ticket
  after delete on public.app_feedback
  for each row execute function wh.forget_feedback_ticket();

notify pgrst, 'reload schema';
