-- The brand's pictures (owner, 2026-12-25: "logo should be configurable in that
-- section, and the entire application, emails, etc. should take the logo from
-- there"): the logo staff uploaded in Platform admin -> Branding, and the
-- icons, email mark and share card drawn from it when it was saved.
--
-- The brand's words and colours are ordinary platform settings
-- (public.platform_config, keys WONDERHOME_BRAND_*), audited there. A picture
-- is too large for that table, so it is here, one row per file, and the
-- setting WONDERHOME_BRAND_FILES says which set is in use.
--
-- Service role only, like platform_config: the server writes it after its own
-- platform-staff check and serves the files itself at /brand/<set>/<file>.
--
-- Additive, so safe in either order: until it exists the Branding page says
-- pictures can't be saved, and every screen uses the built-in ones.
-- Rollback: drop table public.platform_brand_files;

create table if not exists public.platform_brand_files (
  name text primary key check (name ~ '^[a-z0-9-]{1,40}\.png$'),
  -- PNG bytes as base64 (the emails need them that way); about 1.5 MB at most.
  png text not null check (char_length(png) between 40 and 2000000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

comment on table public.platform_brand_files is
  'The logo saved in Platform admin -> Branding and the icons drawn from it. Service role only; served at /brand/<set>/<file>.';

create index if not exists platform_brand_files_updated_by_idx on public.platform_brand_files (updated_by);

alter table public.platform_brand_files enable row level security;

drop policy if exists platform_brand_files_no_client_read on public.platform_brand_files;
create policy platform_brand_files_no_client_read on public.platform_brand_files for select to authenticated using (false);
-- No insert, update or delete policy: only the service role writes.

revoke all on public.platform_brand_files from anon, authenticated;
grant select, insert, update, delete on public.platform_brand_files to service_role;
