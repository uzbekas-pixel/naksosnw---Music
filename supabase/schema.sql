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
