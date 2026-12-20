-- ============================================================================
-- Unique usernames, admin user management, and account change history
--
-- Run in Supabase Dashboard -> SQL Editor (or `supabase db push`). Idempotent.
--
--   profiles              - public nickname / profile row; username is unique
--                           case-insensitively through an index on lower(username)
--   account_activity_log  - audit trail with JSON snapshots for restore
--
-- Admin access is strictly `profiles.role = 'admin'` through `public.is_app_admin()`,
-- which also backs every RLS policy below.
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
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.profiles add column if not exists username text;
alter table public.profiles add column if not exists display_name text;
alter table public.profiles add column if not exists bio text;
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists role text not null default 'user';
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

-- Existing app_admins are promoted to profile admins once; after this, only role = 'admin' grants access.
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
  with check ((user_id = auth.uid() and actor_id = auth.uid()) or public.is_app_admin());

-- The log is append-only from clients: no update or delete policies are granted.

-- Reload the PostgREST schema cache so the new tables are visible right away.
notify pgrst, 'reload schema';
