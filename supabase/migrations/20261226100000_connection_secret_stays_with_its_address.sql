-- A saved password or key is only ever sent to the address it was given for
-- (HOME-71). Any adult of the household may edit a connection's web address,
-- through the app or straight through the API, and the saved secret went along
-- to wherever it then pointed. Changing the address now drops the saved secret;
-- the app asks for it again and writes it after the address.

create or replace function wh.address_of(p_params jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  -- Scheme, host and port. An address this cannot read is compared as a whole, so any change to it counts.
  select coalesce(lower(substring(a.address from '^([A-Za-z][A-Za-z0-9+.-]*://[^/?#\\[:space:]]+)([/?#]|$)')), a.address)
  from (select btrim(coalesce(p_params ->> 'url', p_params ->> 'baseUrl', ''))) as a (address)
$$;

create or replace function wh.drop_secret_of_moved_connection()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if wh.address_of(old.params) is distinct from wh.address_of(new.params)
     or old.connector_type is distinct from new.connector_type then
    delete from public.connection_secrets s where s.connection_id = new.id;
  end if;
  return new;
end;
$$;

revoke all on function wh.address_of(jsonb) from public, anon, authenticated;
revoke all on function wh.drop_secret_of_moved_connection() from public, anon, authenticated;

create trigger connections_secret_stays_with_its_address
  before update of params, connector_type on public.connections
  for each row execute function wh.drop_secret_of_moved_connection();
