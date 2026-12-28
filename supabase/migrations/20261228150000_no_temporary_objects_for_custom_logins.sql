-- Temporary objects are for Supabase's own roles (HOME-105).
--
-- PostgreSQL lets every login make temporary objects. Here the right is given by
-- name to the roles Supabase runs, and not to logins made by hand, which don't
-- use it. No stored data and no other right changes. Safe with the code that is
-- live now and with the new code.
--
-- Rollback: grant temporary on database <name> to public.
do $$
declare
  v_role name;
begin
  for v_role in
    select r.rolname from pg_catalog.pg_roles r
    where r.rolname in ('postgres', 'authenticator', 'anon', 'authenticated', 'service_role', 'dashboard_user', 'pgbouncer')
       or r.rolname like 'supabase\_%'
  loop
    execute format('grant temporary on database %I to %I', current_database(), v_role);
  end loop;
  execute format('revoke temporary on database %I from public', current_database());
end
$$;
