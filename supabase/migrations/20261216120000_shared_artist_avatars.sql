-- ============================================================================
-- Shared artist avatars / metadata for every visitor
--
-- Run in Supabase Dashboard -> SQL Editor (or `supabase db push`). Idempotent.
--
--   app_admins        — accounts allowed to publish shared edits
--   artist_overrides  — one shared row per artist, including the custom image URL
--   catalog-images    — public storage bucket for uploaded artist photos
--
-- Every visitor can read the shared rows and public image URLs. Only a verified
-- admin can write them, enforced by Row Level Security.
-- ============================================================================

create table if not exists public.app_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.app_admins enable row level security;

create or replace function public.is_app_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.app_admins where user_id = auth.uid());
$$;

revoke all on function public.is_app_admin() from public;
grant execute on function public.is_app_admin() to anon, authenticated;

create table if not exists public.artist_overrides (
  artist_key   text primary key,
  display_name text,
  image_url    text,
  bio          text,
  updated_at   bigint not null default (extract(epoch from now()) * 1000)::bigint,
  updated_by   uuid default auth.uid() references auth.users (id) on delete set null
);

alter table public.artist_overrides enable row level security;

drop policy if exists "artist_overrides — public read" on public.artist_overrides;
create policy "artist_overrides — public read"
  on public.artist_overrides for select
  to anon, authenticated
  using (true);

drop policy if exists "artist_overrides — admin write" on public.artist_overrides;
create policy "artist_overrides — admin write"
  on public.artist_overrides for all
  to authenticated
  using (public.is_app_admin())
  with check (public.is_app_admin());

-- Public bucket for uploaded artist photos.
insert into storage.buckets (id, name, public)
values ('catalog-images', 'catalog-images', true)
on conflict (id) do nothing;

drop policy if exists "catalog-images — public read" on storage.objects;
create policy "catalog-images — public read"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'catalog-images');

drop policy if exists "catalog-images — admin insert" on storage.objects;
create policy "catalog-images — admin insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'catalog-images' and public.is_app_admin());

drop policy if exists "catalog-images — admin update" on storage.objects;
create policy "catalog-images — admin update"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'catalog-images' and public.is_app_admin())
  with check (bucket_id = 'catalog-images' and public.is_app_admin());

drop policy if exists "catalog-images — admin delete" on storage.objects;
create policy "catalog-images — admin delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'catalog-images' and public.is_app_admin());

-- Stream live artist override changes to open clients (safe to run more than once).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'artist_overrides'
    ) then
    alter publication supabase_realtime add table public.artist_overrides;
  end if;
end $$;
