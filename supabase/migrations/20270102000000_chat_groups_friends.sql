-- ============================================================================
-- Chat upgrade: Friends (requests) + Groups (members, roles, messages).
--
-- Run in Supabase Dashboard -> SQL Editor (or `supabase db push`). Idempotent.
-- Group voice calls and group listening use Supabase Realtime broadcast only
-- (no tables); WebRTC audio uses public STUN servers, so add a TURN server in
-- production for strict NAT networks.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Friendships: one row per pair (unique unordered pair), pending or accepted.
-- ----------------------------------------------------------------------------
create table if not exists public.friendships (
  id           uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users (id) on delete cascade,
  addressee_id uuid not null references auth.users (id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at   timestamptz not null default now(),
  responded_at timestamptz,
  constraint friendships_distinct_users check (requester_id <> addressee_id)
);

create unique index if not exists friendships_pair_idx
  on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));

alter table public.friendships replica identity full;
alter table public.friendships enable row level security;

drop policy if exists "friendships - participant read" on public.friendships;
create policy "friendships - participant read"
  on public.friendships for select
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = addressee_id);

drop policy if exists "friendships - requester insert" on public.friendships;
create policy "friendships - requester insert"
  on public.friendships for insert
  to authenticated
  with check (auth.uid() = requester_id and status = 'pending');

-- Only the addressee can accept a request (the requester must not self-accept).
drop policy if exists "friendships - participant update" on public.friendships;
create policy "friendships - participant update"
  on public.friendships for update
  to authenticated
  using (auth.uid() = addressee_id)
  with check (auth.uid() = addressee_id);

drop policy if exists "friendships - participant delete" on public.friendships;
create policy "friendships - participant delete"
  on public.friendships for delete
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = addressee_id);

grant select, insert, update, delete on public.friendships to authenticated;
revoke all on public.friendships from anon;

-- ----------------------------------------------------------------------------
-- Groups, members and group messages.
-- ----------------------------------------------------------------------------
create table if not exists public.chat_groups (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(btrim(name)) between 1 and 80),
  description   text,
  avatar        text,
  owner_id      uuid not null references auth.users (id) on delete cascade,
  playback_mode text not null default 'everyone' check (playback_mode in ('admins', 'everyone')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.chat_group_members (
  group_id  uuid not null references public.chat_groups (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  role      text not null default 'member' check (role in ('owner', 'admin', 'member')),
  muted     boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index if not exists chat_group_members_user_idx
  on public.chat_group_members (user_id);

create table if not exists public.chat_group_messages (
  id         text primary key,
  group_id   uuid not null references public.chat_groups (id) on delete cascade,
  sender_id  uuid not null references auth.users (id) on delete cascade,
  kind       text not null default 'text' check (kind in ('text', 'track', 'image', 'voice')),
  body       text,
  track      jsonb,
  image      text,
  voice      jsonb,
  reply_to   text,
  edited_at  timestamptz,
  pinned     boolean not null default false,
  reactions  jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists chat_group_messages_group_idx
  on public.chat_group_messages (group_id, created_at asc);

alter table public.chat_groups replica identity full;
alter table public.chat_group_members replica identity full;
alter table public.chat_group_messages replica identity full;

-- Security-definer helpers avoid recursive RLS checks on chat_group_members.
create or replace function public.is_group_member(gid uuid, uid uuid default auth.uid())
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.chat_group_members m
    where m.group_id = gid and m.user_id = uid
  );
$$;

create or replace function public.is_group_admin(gid uuid, uid uuid default auth.uid())
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.chat_group_members m
    where m.group_id = gid and m.user_id = uid and m.role in ('owner', 'admin')
  );
$$;

create or replace function public.is_group_owner(gid uuid, uid uuid default auth.uid())
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.chat_groups g
    where g.id = gid and g.owner_id = uid
  );
$$;

grant execute on function public.is_group_member(uuid, uuid) to authenticated;
grant execute on function public.is_group_admin(uuid, uuid) to authenticated;
grant execute on function public.is_group_owner(uuid, uuid) to authenticated;

alter table public.chat_groups enable row level security;
alter table public.chat_group_members enable row level security;
alter table public.chat_group_messages enable row level security;

-- Groups: members read, creator inserts, owner/admin update, owner deletes.
drop policy if exists "chat_groups - member read" on public.chat_groups;
create policy "chat_groups - member read"
  on public.chat_groups for select
  to authenticated
  using (owner_id = auth.uid() or public.is_group_member(id));

drop policy if exists "chat_groups - owner insert" on public.chat_groups;
create policy "chat_groups - owner insert"
  on public.chat_groups for insert
  to authenticated
  with check (owner_id = auth.uid());

drop policy if exists "chat_groups - admin update" on public.chat_groups;
create policy "chat_groups - admin update"
  on public.chat_groups for update
  to authenticated
  using (owner_id = auth.uid() or public.is_group_admin(id))
  with check (owner_id = auth.uid() or public.is_group_admin(id));

drop policy if exists "chat_groups - owner delete" on public.chat_groups;
create policy "chat_groups - owner delete"
  on public.chat_groups for delete
  to authenticated
  using (owner_id = auth.uid());

-- Members: group members read; owner/creator or admins add; admins update; self/admin delete.
drop policy if exists "chat_group_members - member read" on public.chat_group_members;
create policy "chat_group_members - member read"
  on public.chat_group_members for select
  to authenticated
  using (public.is_group_member(group_id));

drop policy if exists "chat_group_members - owner or admin insert" on public.chat_group_members;
create policy "chat_group_members - owner or admin insert"
  on public.chat_group_members for insert
  to authenticated
  with check (
    (user_id = auth.uid() and public.is_group_owner(group_id))
    or public.is_group_admin(group_id)
  );

drop policy if exists "chat_group_members - admin update" on public.chat_group_members;
create policy "chat_group_members - admin update"
  on public.chat_group_members for update
  to authenticated
  using (public.is_group_owner(group_id) or public.is_group_admin(group_id))
  with check (public.is_group_owner(group_id) or public.is_group_admin(group_id));

drop policy if exists "chat_group_members - self or admin delete" on public.chat_group_members;
create policy "chat_group_members - self or admin delete"
  on public.chat_group_members for delete
  to authenticated
  using (user_id = auth.uid() or public.is_group_owner(group_id) or public.is_group_admin(group_id));

-- Group messages: members read/insert; members update reactions/pin; sender or admins delete.
drop policy if exists "chat_group_messages - member read" on public.chat_group_messages;
create policy "chat_group_messages - member read"
  on public.chat_group_messages for select
  to authenticated
  using (public.is_group_member(group_id));

drop policy if exists "chat_group_messages - member insert" on public.chat_group_messages;
create policy "chat_group_messages - member insert"
  on public.chat_group_messages for insert
  to authenticated
  with check (auth.uid() = sender_id and public.is_group_member(group_id));

drop policy if exists "chat_group_messages - member update" on public.chat_group_messages;
create policy "chat_group_messages - member update"
  on public.chat_group_messages for update
  to authenticated
  using (public.is_group_member(group_id))
  with check (public.is_group_member(group_id));

-- Delete for everyone: own message, or any message by the group owner/admin.
drop policy if exists "chat_group_messages - sender or admin delete" on public.chat_group_messages;
create policy "chat_group_messages - sender or admin delete"
  on public.chat_group_messages for delete
  to authenticated
  using (auth.uid() = sender_id or public.is_group_admin(group_id));

grant select, insert, update, delete on public.chat_groups to authenticated;
grant select, insert, update, delete on public.chat_group_members to authenticated;
grant select, insert, update, delete on public.chat_group_messages to authenticated;
revoke all on public.chat_groups from anon;
revoke all on public.chat_group_members from anon;
revoke all on public.chat_group_messages from anon;

-- Guard triggers: enforce role rules that plain RLS checks cannot compare against OLD values.
create or replace function public.chat_group_messages_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.group_id <> old.group_id or new.sender_id <> old.sender_id or new.id <> old.id then
    raise exception 'group message identity fields are immutable';
  end if;
  if new.body is distinct from old.body and auth.uid() <> old.sender_id then
    raise exception 'only the sender can edit a message';
  end if;
  if new.pinned is distinct from old.pinned and not public.is_group_admin(old.group_id, auth.uid()) then
    raise exception 'only group owner/admin can pin messages';
  end if;
  return new;
end $$;

drop trigger if exists chat_group_messages_guard_trg on public.chat_group_messages;
create trigger chat_group_messages_guard_trg
  before update on public.chat_group_messages
  for each row execute function public.chat_group_messages_guard();

create or replace function public.chat_groups_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.owner_id <> old.owner_id then
    raise exception 'group ownership cannot be transferred';
  end if;
  return new;
end $$;

drop trigger if exists chat_groups_guard_trg on public.chat_groups;
create trigger chat_groups_guard_trg
  before update on public.chat_groups
  for each row execute function public.chat_groups_guard();

create or replace function public.chat_group_members_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.role = 'owner' and new.user_id <> (select owner_id from public.chat_groups where id = new.group_id) then
      raise exception 'owner role is reserved for the group creator';
    end if;
    if new.role = 'admin' and not public.is_group_owner(new.group_id, auth.uid()) then
      raise exception 'only the owner can add admins';
    end if;
    return new;
  end if;
  if new.group_id <> old.group_id or new.user_id <> old.user_id then
    raise exception 'membership identity fields are immutable';
  end if;
  if old.role = 'owner' and new.role <> 'owner' then
    raise exception 'the owner role cannot be changed';
  end if;
  if new.role = 'owner' and old.role <> 'owner' then
    raise exception 'owner role is reserved for the group creator';
  end if;
  return new;
end $$;

drop trigger if exists chat_group_members_guard_trg on public.chat_group_members;
create trigger chat_group_members_guard_trg
  before insert or update on public.chat_group_members
  for each row execute function public.chat_group_members_guard();

-- Realtime publication (idempotent).
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['friendships', 'chat_groups', 'chat_group_members', 'chat_group_messages']
    loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- Presence: add an optional "listening now" hint used by the Friends list.
alter table public.chat_presence add column if not exists is_listening boolean not null default false;

notify pgrst, 'reload schema';
