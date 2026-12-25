-- HOME-30: everyone invited to a family event is reminded, so someone added to
-- it, taken off it or declining is a change the household's reminders follow at
-- once (the trigger 20261022100000 put on the other records), not at the next
-- six-hourly look. Adds one trigger; no stored value changes.
--
-- Down: drop trigger event_participants_marks_reminders_due on public.event_participants;

create or replace trigger event_participants_marks_reminders_due
  after insert or update or delete on public.event_participants
  for each row execute function wh.mark_reminders_due();
