-- Global admin-managed artist catalogue: admin-created tracks and global deletion tombstones.
-- One row per artistKey(name), readable by everyone, writable only by admins through is_app_admin().

create table if not exists public.artist_catalog (
  artist_key text primary key,
  tracks     jsonb not null default '[]'::jsonb,
  deleted    boolean not null default false,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  updated_by uuid default auth.uid() references auth.users (id) on delete set null
);

alter table public.artist_catalog enable row level security;

drop policy if exists "artist_catalog — public read" on public.artist_catalog;
create policy "artist_catalog — public read"
  on public.artist_catalog for select
  to anon, authenticated
  using (true);

drop policy if exists "artist_catalog — admin write" on public.artist_catalog;
create policy "artist_catalog — admin write"
  on public.artist_catalog for all
  to authenticated
  using (public.is_app_admin())
  with check (public.is_app_admin());

-- Optional Realtime publication entry; the client also uses a Realtime broadcast signal.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'artist_catalog'
     ) then
    alter publication supabase_realtime add table public.artist_catalog;
  end if;
end $$;
