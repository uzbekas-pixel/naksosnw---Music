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
-- user_artist_likes
-- ---------------------------------------------------------------------------
create table if not exists public.user_artist_likes (
  user_id    uuid not null references auth.users (id) on delete cascade,
  artist_key text not null,
  name       text not null,
  liked_at   bigint not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, artist_key)
);

create index if not exists user_artist_likes_user_liked_idx
  on public.user_artist_likes (user_id, liked_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.user_tracks       enable row level security;
alter table public.user_playlists    enable row level security;
alter table public.user_artist_likes enable row level security;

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

drop policy if exists "user_artist_likes — owner access" on public.user_artist_likes;
create policy "user_artist_likes — owner access"
  on public.user_artist_likes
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
  attachment          jsonb,
  telegram_message_id bigint,
  read_by_user        boolean not null default true,
  edited_at           timestamptz,
  deleted_at          timestamptz,
  reactions           jsonb not null default '[]'::jsonb,
  created_at          timestamptz not null default now()
);

alter table public.feedback_messages
  add column if not exists attachment jsonb;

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

-- ============================================================================
-- Unique usernames, admin user management, and account change history
--
-- Run in Supabase Dashboard -> SQL Editor (or `supabase db push`). Idempotent.
--
--   profiles              - public nickname / profile row; username is unique
--                           case-insensitively through an index on lower(username)
--   account_activity_log  - audit trail with JSON snapshots for restore
--
-- Admin access is decided by `public.app_admins` or `profiles.role = 'admin'`
-- through `public.is_app_admin()`, which also backs every RLS policy below.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  username     text,
  display_name text,
  bio          text,
  avatar_url   text,
  role         text not null default 'user' check (role in ('user', 'admin')),
  premium_until bigint,
  badge_id     text,
  badge_custom text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.profiles add column if not exists username text;
alter table public.profiles add column if not exists display_name text;
alter table public.profiles add column if not exists bio text;
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists role text not null default 'user';
alter table public.profiles add column if not exists premium_until bigint;
alter table public.profiles add column if not exists badge_id text;
alter table public.profiles add column if not exists badge_custom text;
alter table public.profiles add column if not exists created_at timestamptz not null default now();
alter table public.profiles add column if not exists updated_at timestamptz not null default now();

-- Case-insensitive uniqueness: "Alice" and "alice" are the same nickname.
create unique index if not exists profiles_username_lower_unique
  on public.profiles (lower(username))
  where username is not null;

-- Backfill existing accounts with a display name and a unique username taken from their
-- metadata or email local part. Duplicates get a numeric suffix, already-claimed rows are skipped.
with src as (
  select
    u.id,
    coalesce(
      nullif(u.raw_user_meta_data->>'custom_display_name', ''),
      nullif(u.raw_user_meta_data->>'full_name', ''),
      nullif(u.raw_user_meta_data->>'name', ''),
      split_part(coalesce(u.email, 'user'), '@', 1)
    ) as display_name,
    lower(regexp_replace(
      coalesce(nullif(u.raw_user_meta_data->>'username', ''), split_part(coalesce(u.email, 'user'), '@', 1)),
      '[^a-zA-Z0-9_]', '', 'g'
    )) as base
  from auth.users u
), keyed as (
  select
    id,
    display_name,
    case
      when base is null or base = '' then 'user' || substr(replace(id::text, '-', ''), 1, 8)
      else left(base, 20)
    end as base
  from src
)
insert into public.profiles (id, username, display_name)
select
  id,
  case when rn = 1 then base else base || rn::text end,
  display_name
from (
  select k.*, row_number() over (partition by base order by id) as rn
  from keyed k
) ranked
on conflict do nothing;

-- Existing app_admins also become profile admins, and both sources grant admin rights.
update public.profiles p
set role = 'admin'
where exists (select 1 from public.app_admins a where a.user_id = p.id);

create or replace function public.is_app_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

revoke all on function public.is_app_admin() from public;
grant execute on function public.is_app_admin() to anon, authenticated;

-- Signed-in users may edit their own profile row but must never promote themselves to admin.
create or replace function public.protect_profile_role()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role and not public.is_app_admin() then
    new.role := old.role;
  end if;
  new.id := old.id;
  return new;
end;
$$;

drop trigger if exists profiles_protect_role on public.profiles;
create trigger profiles_protect_role
  before update on public.profiles
  for each row execute function public.protect_profile_role();

alter table public.profiles enable row level security;

drop policy if exists "profiles - read own or admin" on public.profiles;
create policy "profiles - read own or admin"
  on public.profiles for select
  to authenticated
  using (id = auth.uid() or public.is_app_admin());

drop policy if exists "profiles - read directory" on public.profiles;
create policy "profiles - read directory"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "profiles - insert own or admin" on public.profiles;
create policy "profiles - insert own or admin"
  on public.profiles for insert
  to authenticated
  with check ((id = auth.uid() and role = 'user') or public.is_app_admin());

drop policy if exists "profiles - update own or admin" on public.profiles;
create policy "profiles - update own or admin"
  on public.profiles for update
  to authenticated
  using (id = auth.uid() or public.is_app_admin())
  with check (id = auth.uid() or public.is_app_admin());

drop policy if exists "profiles - admin delete" on public.profiles;
create policy "profiles - admin delete"
  on public.profiles for delete
  to authenticated
  using (public.is_app_admin());

-- ---------------------------------------------------------------------------
-- Admin access to every user's saved tracks and playlists (RLS enforced).
-- ---------------------------------------------------------------------------
drop policy if exists "user_tracks - admin access" on public.user_tracks;
create policy "user_tracks - admin access"
  on public.user_tracks for all
  to authenticated
  using (public.is_app_admin())
  with check (public.is_app_admin());

drop policy if exists "user_playlists - admin access" on public.user_playlists;
create policy "user_playlists - admin access"
  on public.user_playlists for all
  to authenticated
  using (public.is_app_admin())
  with check (public.is_app_admin());

-- ---------------------------------------------------------------------------
-- account_activity_log - recent account changes with snapshots for restore
-- ---------------------------------------------------------------------------
create table if not exists public.account_activity_log (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  actor_id      uuid default auth.uid() references auth.users (id) on delete set null,
  actor_role    text not null default 'user',
  action        text not null,
  entity_type   text not null,
  entity_id     text not null,
  previous_data jsonb,
  new_data      jsonb,
  created_at    timestamptz not null default now()
);

create index if not exists account_activity_log_user_idx
  on public.account_activity_log (user_id, created_at desc);

alter table public.account_activity_log enable row level security;

drop policy if exists "account_activity_log - read own or admin" on public.account_activity_log;
create policy "account_activity_log - read own or admin"
  on public.account_activity_log for select
  to authenticated
  using (user_id = auth.uid() or public.is_app_admin());

drop policy if exists "account_activity_log - insert own or admin" on public.account_activity_log;
create policy "account_activity_log - insert own or admin"
  on public.account_activity_log for insert
  to authenticated
  with check (
    public.is_app_admin()
    or (user_id = auth.uid() and (actor_id is null or actor_id = auth.uid()))
  );

-- The log is append-only from clients: no update or delete policies are granted.

-- ---------------------------------------------------------------------------
-- Direct Premium chat — server-backed messages, receipts, reactions and presence
-- (mirrors supabase/migrations/20261231000000_direct_chat_messages_presence.sql)
-- ---------------------------------------------------------------------------
create table if not exists public.chat_messages (
  id           text primary key,
  sender_id    uuid not null references auth.users (id) on delete cascade,
  recipient_id uuid not null references auth.users (id) on delete cascade,
  kind         text not null default 'text' check (kind in ('text', 'track', 'image', 'voice')),
  body         text,
  track        jsonb,
  image        text,
  voice        jsonb,
  reply_to     text,
  edited_at    timestamptz,
  pinned       boolean not null default false,
  read_at      timestamptz,
  reactions    jsonb not null default '[]'::jsonb,
  created_at   timestamptz not null default now(),
  constraint chat_messages_distinct_participants check (sender_id <> recipient_id)
);

create index if not exists chat_messages_sender_recipient_idx
  on public.chat_messages (sender_id, recipient_id, created_at asc);
create index if not exists chat_messages_recipient_sender_idx
  on public.chat_messages (recipient_id, sender_id, created_at asc);

alter table public.chat_messages replica identity full;
alter table public.chat_messages enable row level security;

drop policy if exists "chat_messages - participant read" on public.chat_messages;
create policy "chat_messages - participant read"
  on public.chat_messages for select
  to authenticated
  using (auth.uid() = sender_id or auth.uid() = recipient_id);

drop policy if exists "chat_messages - sender insert" on public.chat_messages;
create policy "chat_messages - sender insert"
  on public.chat_messages for insert
  to authenticated
  with check (auth.uid() = sender_id);

drop policy if exists "chat_messages - participant update" on public.chat_messages;
create policy "chat_messages - participant update"
  on public.chat_messages for update
  to authenticated
  using (auth.uid() = sender_id or auth.uid() = recipient_id)
  with check (auth.uid() = sender_id or auth.uid() = recipient_id);

drop policy if exists "chat_messages - participant delete" on public.chat_messages;
create policy "chat_messages - participant delete"
  on public.chat_messages for delete
  to authenticated
  using (auth.uid() = sender_id or auth.uid() = recipient_id);

grant select, insert, update, delete on public.chat_messages to authenticated;
revoke all on public.chat_messages from anon;

create table if not exists public.chat_presence (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  is_online    boolean not null default false,
  last_seen_at timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.chat_presence replica identity full;
alter table public.chat_presence enable row level security;

drop policy if exists "chat_presence - signed in read" on public.chat_presence;
create policy "chat_presence - signed in read"
  on public.chat_presence for select
  to authenticated
  using (true);

drop policy if exists "chat_presence - insert own" on public.chat_presence;
create policy "chat_presence - insert own"
  on public.chat_presence for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "chat_presence - update own" on public.chat_presence;
create policy "chat_presence - update own"
  on public.chat_presence for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "chat_presence - delete own" on public.chat_presence;
create policy "chat_presence - delete own"
  on public.chat_presence for delete
  to authenticated
  using (auth.uid() = user_id);

grant select, insert, update, delete on public.chat_presence to authenticated;
revoke all on public.chat_presence from anon;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_messages'
    ) then
      alter publication supabase_realtime add table public.chat_messages;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_presence'
    ) then
      alter publication supabase_realtime add table public.chat_presence;
    end if;
  end if;
end $$;
