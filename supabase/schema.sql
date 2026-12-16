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
  -- Milliseconds since epoch, matching the client's `Date.now()` timestamps.
  updated_at   bigint not null default (extract(epoch from now()) * 1000)::bigint,
  updated_by   uuid default auth.uid() references auth.users (id) on delete set null
);

-- ---------------------------------------------------------------------------
-- track_overrides — title / artist / artwork for catalogue and online tracks
-- ---------------------------------------------------------------------------
create table if not exists public.track_overrides (
  track_key  text primary key,
  title      text,
  artist     text,
  artwork    text,
  hidden     boolean not null default false,
  featured   boolean not null default false,
  -- Milliseconds since epoch, matching the client's `Date.now()` timestamps.
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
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

-- Live artist override updates for open clients (safe to run more than once).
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

-- ===========================================================================
-- Feedback Developer Chat — two-way support threads
--
-- Run in Supabase Dashboard → SQL Editor (or `supabase db push`). Idempotent.
--
--   feedback_threads  — one conversation per signed-in user or guest device
--   feedback_messages — user messages and developer replies, plus the Telegram
--                       message id used to map a Telegram Reply back to the thread
--
-- Clients never write these tables directly: the server API uses the service
-- role key, so secrets stay on the server. The policies below only allow a
-- signed-in user to read their own thread if they query Supabase directly;
-- guests go through the server API with their device id.
-- ===========================================================================

create table if not exists public.feedback_threads (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid references auth.users (id) on delete set null,
  device_id       text,
  display_name    text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  constraint feedback_threads_identity check (user_id is not null or device_id is not null)
);

create unique index if not exists feedback_threads_user_unique
  on public.feedback_threads (user_id)
  where user_id is not null;

create unique index if not exists feedback_threads_device_unique
  on public.feedback_threads (device_id)
  where device_id is not null;

create index if not exists feedback_threads_last_message_idx
  on public.feedback_threads (last_message_at desc);

create table if not exists public.feedback_messages (
  id                  uuid primary key default gen_random_uuid(),
  thread_id           uuid not null references public.feedback_threads (id) on delete cascade,
  sender_role         text not null check (sender_role in ('user', 'developer')),
  body                text not null,
  telegram_message_id bigint,
  read_by_user        boolean not null default true,
  edited_at           timestamptz,
  deleted_at          timestamptz,
  reactions           jsonb not null default '[]'::jsonb,
  created_at          timestamptz not null default now()
);

create index if not exists feedback_messages_thread_idx
  on public.feedback_messages (thread_id, created_at asc);

create index if not exists feedback_messages_telegram_idx
  on public.feedback_messages (telegram_message_id)
  where telegram_message_id is not null;

alter table public.feedback_threads  enable row level security;
alter table public.feedback_messages enable row level security;

-- Signed-in users may read their own thread and messages (optional direct access).
drop policy if exists "feedback_threads — owner read" on public.feedback_threads;
create policy "feedback_threads — owner read"
  on public.feedback_threads for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "feedback_messages — owner read" on public.feedback_messages;
create policy "feedback_messages — owner read"
  on public.feedback_messages for select
  to authenticated
  using (
    exists (
      select 1 from public.feedback_threads t
      where t.id = feedback_messages.thread_id and t.user_id = auth.uid()
    )
  );

-- Writes happen only from the server API / webhook with the service role key.
-- No insert/update/delete policies are granted to anon or authenticated clients.
