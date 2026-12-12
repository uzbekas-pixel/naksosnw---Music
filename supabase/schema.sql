-- ===========================================================================
-- naksosnw — Music · cloud library schema
-- Run this whole file in the Supabase Dashboard → SQL Editor → New query.
--
-- Two tables back the sync layer in `src/services/cloudSync.ts`:
--   • user_tracks     — saved / imported (online) tracks, plus liked songs
--   • user_playlists   — custom playlists (ordered list of track ids)
-- Every row is owned by exactly one user; Row Level Security restricts each
-- user to `auth.uid() = user_id`, so a client can only read/write its own rows.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- user_tracks
-- ---------------------------------------------------------------------------
create table if not exists public.user_tracks (
  user_id    uuid  not null references auth.users (id) on delete cascade,
  track_id   text  not null,
  title      text  not null default '',
  artist     text  not null default '',
  album_id   text,
  src        text  not null default '',
  artwork    text,
  duration   double precision,
  online     boolean  not null default false,
  liked      boolean  not null default false,
  liked_at   bigint,
  added_at   bigint,
  updated_at timestamptz not null default now(),
  primary key (user_id, track_id)
);

-- "Recently liked" ordering and the by-user scan both hit this index.
create index if not exists user_tracks_user_liked_idx
  on public.user_tracks (user_id, liked_at desc);

-- ---------------------------------------------------------------------------
-- user_playlists
-- ---------------------------------------------------------------------------
create table if not exists public.user_playlists (
  user_id     uuid  not null references auth.users (id) on delete cascade,
  playlist_id text  not null,
  name        text  not null default 'Untitled playlist',
  description text,
  artwork     text,
  track_ids   jsonb not null default '[]'::jsonb,
  created_at  bigint,
  updated_at  bigint not null default 0,
  primary key (user_id, playlist_id)
);

create index if not exists user_playlists_user_updated_idx
  on public.user_playlists (user_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.user_tracks    enable row level security;
alter table public.user_playlists enable row level security;

drop policy if exists "user_tracks — owner access" on public.user_tracks;
create policy "user_tracks — owner access"
  on public.user_tracks
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_playlists — owner access" on public.user_playlists;
create policy "user_playlists — owner access"
  on public.user_playlists
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ===========================================================================
-- Admin Panel · global artist / track overrides
--
-- Every user can READ these rows (they are applied for everyone), but only an
-- account listed in `public.app_admins` can WRITE them. The client-side Admin
-- Panel is hidden, but these policies are the actual security boundary.
--
-- Grant admin rights to your account (run once, with your own email):
--   insert into public.app_admins (user_id)
--   select id from auth.users where email = 'you@example.com'
--   on conflict do nothing;
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- app_admins — managed only from the dashboard / SQL editor (no client policies)
-- ---------------------------------------------------------------------------
create table if not exists public.app_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.app_admins enable row level security;

-- True when the calling user is a listed admin. SECURITY DEFINER so it can read
-- `app_admins` even though clients have no policy on that table.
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

-- ---------------------------------------------------------------------------
-- artist_overrides — photo / biography / display name, keyed by artistKey(name)
-- ---------------------------------------------------------------------------
create table if not exists public.artist_overrides (
  artist_key   text primary key,
  display_name text,
  image_url    text,
  bio          text,
  updated_at   timestamptz not null default now(),
  updated_by   uuid default auth.uid() references auth.users (id) on delete set null
);

-- ---------------------------------------------------------------------------
-- track_overrides — title / artist / cover for catalogue and online tracks
-- ---------------------------------------------------------------------------
create table if not exists public.track_overrides (
  track_id   text primary key,
  title      text,
  artist     text,
  cover      text,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references auth.users (id) on delete set null
);

alter table public.artist_overrides enable row level security;
alter table public.track_overrides  enable row level security;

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

drop policy if exists "track_overrides — public read" on public.track_overrides;
create policy "track_overrides — public read"
  on public.track_overrides for select
  to anon, authenticated
  using (true);

drop policy if exists "track_overrides — admin write" on public.track_overrides;
create policy "track_overrides — admin write"
  on public.track_overrides for all
  to authenticated
  using (public.is_app_admin())
  with check (public.is_app_admin());

-- ---------------------------------------------------------------------------
-- Storage: public `catalog-images` bucket for artist photos, admin-only uploads. Each upload gets
-- a unique, timestamped path, so a replaced photo is a new URL and no CDN /
-- service-worker cache can keep serving the old image.
-- ---------------------------------------------------------------------------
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
