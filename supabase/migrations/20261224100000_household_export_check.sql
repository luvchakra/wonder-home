-- The full download asks about one table, not all of them (story 15-014).
--
-- public.household_export_rows() is called once for each of about 200
-- household tables in a download. Each call checked its table name against
-- wh.household_tables(), which reads the catalog for every table in the
-- schema: about 1,200 buffers and nearly all of the call's work, 200 times
-- over. On wonderhome-test it was the most expensive statement by far
-- (20,982 calls, 5,160 s between 5 and 24 December 2026).
--
-- It now asks the catalog about the one table named. The rule is the same as
-- wh.household_tables(), which the reset still uses: a plain or partitioned
-- table in public, not itself a partition, with a household_id column.
-- scripts/test-household-reset-rls.mjs holds the two together, table by table.
--
-- Nothing else changes: same signature, same answers, same refusals, still
-- security invoker, and the grants stay as they are. Safe in either order
-- with the code.

create or replace function public.household_export_rows(
  p_household_id uuid,
  p_table text,
  p_offset integer,
  p_limit integer
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_rel regclass;
  v_cols text;
  v_order text;
  v_rows jsonb;
begin
  if p_household_id is null or p_offset is null or p_offset < 0 or p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'invalid_page' using errcode = '22023';
  end if;
  select c.oid into v_rel
  from pg_catalog.pg_class c
  join pg_catalog.pg_attribute a on a.attrelid = c.oid
  where c.relnamespace = 'public'::regnamespace
    and c.relname = p_table
    and c.relkind in ('r', 'p')
    and not c.relispartition
    and a.attname = 'household_id'
    and not a.attisdropped;
  if v_rel is null then
    raise exception 'not_a_household_table' using errcode = '22023';
  end if;
  if p_household_id not in (select wh.member_households()) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;

  select string_agg(format('%I', a.attname), ', ' order by a.attnum)
    into v_cols
  from pg_catalog.pg_attribute a
  where a.attrelid = v_rel
    and a.attnum > 0
    and not a.attisdropped
    and has_column_privilege(v_rel, a.attnum, 'SELECT')
    and a.attname !~* '(token|secret|password|api_key|key_hash|credential|state_hash|request_hash)';

  if v_cols is null then
    return '[]'::jsonb;
  end if;

  select string_agg(format('%I', a.attname), ', ' order by k.ord)
    into v_order
  from pg_catalog.pg_index i
  cross join lateral unnest(i.indkey) with ordinality as k(attnum, ord)
  join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
  where i.indrelid = v_rel and i.indisprimary;

  execute format(
    'select coalesce(jsonb_agg(to_jsonb(r)), ''[]''::jsonb) from (select %s from public.%I where household_id = $1 order by %s offset $2 limit $3) r',
    v_cols, p_table, coalesce(v_order, '1')
  )
  into v_rows
  using p_household_id, p_offset, p_limit;

  return v_rows;
end;
$$;
