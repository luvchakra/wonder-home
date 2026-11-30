-- Story 25-052: remember which of a member's Swiggy addresses their Instamart
-- orders go to, so the next order starts there (rule 20: picked, not typed).
-- Only Swiggy's opaque address id is kept, never the address itself; the
-- member reads their own row (existing policy), only the server writes it.
-- Safe in either order: the app reads this column with a fallback and writes
-- it best effort.
--
-- Rollback: alter table public.instamart_connections drop column preferred_address_id;

alter table public.instamart_connections
  add column if not exists preferred_address_id text
  check (preferred_address_id is null or char_length(preferred_address_id) <= 200);

comment on column public.instamart_connections.preferred_address_id is
  'Swiggy''s id for the saved address this member last ordered to. An id only; no address text is stored.';
