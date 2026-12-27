-- A WhatsApp message is read by the person who sent it, and nobody else
-- (HOME-81; the owner, 2026-12-27: "No, only the sender"). An Admin could read
-- every adult's messages to WonderHome through the database, and the full
-- download, which runs as the person asking, put them in the file. HomeTalk
-- chats in the app were already private to each person.
--
-- Only who may read changes. No row is touched, nobody could write from a
-- session before or after, and what a message added is its own record with its
-- own rules. No screen reads this table; the intake uses the server's key, so
-- this is safe before or after the code.

drop policy if exists whatsapp_messages_select_own_or_admin on public.whatsapp_messages;
drop policy if exists whatsapp_messages_select_own on public.whatsapp_messages;

create policy whatsapp_messages_select_own
  on public.whatsapp_messages for select
  to authenticated
  using ((household_id, member_id) in (select mm.household_id, mm.member_id from wh.my_memberships() mm));
