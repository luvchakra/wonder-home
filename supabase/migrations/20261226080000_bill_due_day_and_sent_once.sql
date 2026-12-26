-- Two bill faults (HOME-57, HOME-59 / story 11-017).
--
-- 1. The day a bill really falls on. A monthly bill due on the 31st is due on
--    28 February, and the next month was counted from the 28th, so it stayed
--    there for good. `due_day` keeps the 31. The database keeps it itself, so
--    every way a bill is written is covered and none has to remember to.
-- 2. The same bill sent twice at once. Two copies arriving together each
--    checked for the other before either was written. `sent_key` says what was
--    sent (payee, day and amount), and two live bills can't share one.
--
-- Additive, and safe before or after the code that reads it.

alter table public.obligations add column if not exists due_day smallint check (due_day between 1 and 31);
alter table public.obligations add column if not exists sent_key text check (char_length(sent_key) <= 400);

comment on column public.obligations.due_day is 'Day of the month the bill falls on; kept while a shorter month has due_on earlier. Written by the trigger.';
comment on column public.obligations.sent_key is 'What HomeSend read (payee, due day, amount), so two copies arriving together add one bill.';

update public.obligations set due_day = extract(day from due_on)::smallint where due_on is not null and due_day is null;

create or replace function wh.keep_bill_due_day()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_day smallint := extract(day from new.due_on)::smallint;
begin
  if new.due_on is null then
    new.due_day := null;
  elsif tg_op = 'UPDATE'
    and old.due_day is not null
    and old.due_day > v_day
    and new.recurrence is distinct from 'one_off'
    and date_trunc('month', new.due_on) <> date_trunc('month', old.due_on)
    and new.due_on = (date_trunc('month', new.due_on) + interval '1 month - 1 day')::date
  then
    -- Another month, on its last day, short of the kept day: the same bill in a shorter month.
    new.due_day := old.due_day;
  else
    new.due_day := v_day;
  end if;
  return new;
end;
$$;

revoke all on function wh.keep_bill_due_day() from public;

drop trigger if exists obligations_keep_due_day on public.obligations;
create trigger obligations_keep_due_day
  before insert or update of due_on on public.obligations
  for each row execute function wh.keep_bill_due_day();

create unique index if not exists obligations_sent_once_idx
  on public.obligations (household_id, sent_key)
  where sent_key is not null and status <> 'cancelled';
