-- ===========================================================================
-- naksosnw — Music · cloud library schema
-- Run this whole file in the Supabase Dashboard → SQL Editor → New query.
--
-- Two tables back the per-user sync layer in `src/services/cloudSync.ts`:
--   • user_tracks     — saved / imported (online) tracks, plus liked songs
--   • user_playlists   — custom playlists (ordered list of track ids)
-- Every row is owned by exactly one user; Row Level Security restricts each
-- user to `auth.uid() = user_id`, so a client can only read/write its own rows.
--
-- Two shared tables back the admin's global edits (`src/services/artistOverrides.ts`,
-- `src/services/trackOverrides.ts`), read by everyone so an admin's edit appears for all
-- users and devices:
--   • artist_overrides — one row per artist (portrait / display name / bio)
--   • track_overrides  — one row per track (title / artist / artwork / hidden / featured)
--
-- Global artist/track writes are admin-only. The allowlist lives in `admin_users` and
-- is checked server-side by `public.is_admin()`, so a regular signed-in user can read
-- but never write these shared rows — the client-side panel gate is only a convenience.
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

-- ---------------------------------------------------------------------------
-- admin_users + is_admin() — the server-side write gate for global content
--
-- Only accounts listed here may write shared artist/track data, regardless of what
-- the client claims. Add the app owner's account after signing in once, e.g.:
--     insert into public.admin_users (email) values ('owner@example.com');
-- Matching is case-insensitive by storing the address lowercase.
-- ---------------------------------------------------------------------------
create table if not exists public.admin_users (
  email      text primary key,
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;

-- No client access at all: the allowlist is managed from the SQL editor / service role.
drop policy if exists "admin_users — no client access" on public.admin_users;

-- SECURITY DEFINER so the check works even though `admin_users` has no client policies.
create or replace function public.is_admin()
  returns boolean
  language sql
  stable
  security definer
  set search_path = public
as $$
  select exists (
    select 1
    from public.admin_users a
    where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ---------------------------------------------------------------------------
-- artist_overrides (shared across all users)
--
-- One row per artist, keyed by the canonical `artistKey(name)` used everywhere in
-- the app. An admin edit is written once here and merged into every user's local
-- store, so the portrait / display name / bio is visible on all devices instead of
-- living only on the editor's machine. `updated_at` (epoch ms) both resolves which
-- side is newer and cache-busts the portrait URL (`?v=`).
--
-- Reads are public (every user renders the admin's edit); writes are restricted to
-- the `admin_users` allowlist via `public.is_admin()`.
-- ---------------------------------------------------------------------------
create table if not exists public.artist_overrides (
  artist_key   text primary key,
  display_name text,
  image_url    text,
  bio          text,
  updated_at   bigint not null default 0,
  updated_by   uuid references auth.users (id) on delete set null
);

create index if not exists artist_overrides_updated_idx
  on public.artist_overrides (updated_at desc);

alter table public.artist_overrides enable row level security;

drop policy if exists "artist_overrides — public read" on public.artist_overrides;
create policy "artist_overrides — public read"
  on public.artist_overrides
  for select
  using (true);

drop policy if exists "artist_overrides — public write" on public.artist_overrides;
drop policy if exists "artist_overrides — admin write" on public.artist_overrides;
create policy "artist_overrides — admin write"
  on public.artist_overrides
  for all
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- track_overrides (shared across all users)
--
-- One row per track, keyed by the track id used everywhere in the app. An admin edit is
-- written once here and merged into every user's local store, so the title / artist /
-- artwork (or a hide / feature flag) is visible on all devices instead of living only on
-- the editor's machine. `updated_at` (epoch ms) both resolves which side is newer and
-- cache-busts the artwork URL (`?v=`).
--
-- Reads are public (every user renders the admin's edit); writes are restricted to the
-- `admin_users` allowlist via `public.is_admin()`.
-- ---------------------------------------------------------------------------
create table if not exists public.track_overrides (
  track_key  text primary key,
  title      text,
  artist     text,
  artwork    text,
  hidden     boolean not null default false,
  featured   boolean not null default false,
  updated_at bigint not null default 0,
  updated_by uuid references auth.users (id) on delete set null
);

create index if not exists track_overrides_updated_idx
  on public.track_overrides (updated_at desc);

alter table public.track_overrides enable row level security;

drop policy if exists "track_overrides — public read" on public.track_overrides;
create policy "track_overrides — public read"
  on public.track_overrides
  for select
  using (true);

drop policy if exists "track_overrides — admin write" on public.track_overrides;
create policy "track_overrides — admin write"
  on public.track_overrides
  for all
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- artist-images storage bucket
--
-- Portraits uploaded from the admin edit dialog are stored here and referenced by
-- their public URL (never a device-local `data:` URL), so every user loads the same
-- image. Public read keeps the CDN URL usable without a signed request; writes are
-- restricted to the `admin_users` allowlist via `public.is_admin()`.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('artist-images', 'artist-images', true)
on conflict (id) do nothing;

drop policy if exists "artist-images — public read" on storage.objects;
create policy "artist-images — public read"
  on storage.objects
  for select
  using (bucket_id = 'artist-images');

drop policy if exists "artist-images — public write" on storage.objects;
drop policy if exists "artist-images — admin write" on storage.objects;
create policy "artist-images — admin write"
  on storage.objects
  for all
  using (bucket_id = 'artist-images' and public.is_admin())
  with check (bucket_id = 'artist-images' and public.is_admin());
