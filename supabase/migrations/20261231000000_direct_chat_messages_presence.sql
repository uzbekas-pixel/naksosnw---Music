-- ============================================================================
-- Direct Premium chat: real server-backed messages, read receipts, reactions,
-- edits, hard deletes and real heartbeat presence.
--
-- Run in Supabase Dashboard -> SQL Editor (or `supabase db push`). Idempotent.
-- Clients use the anon key with the signed-in user's JWT. RLS limits every
-- message row to its sender and recipient, so Realtime only delivers rows the
-- current user is allowed to read.
-- ============================================================================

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

-- Realtime DELETE events need the old row columns (not only the primary key) so
-- Supabase can check the RLS policy and deliver the delete to the other side.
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

-- Delete for everyone: either participant removes the row; Realtime broadcasts
-- the DELETE to the other participant and their client drops it right away.
drop policy if exists "chat_messages - participant delete" on public.chat_messages;
create policy "chat_messages - participant delete"
  on public.chat_messages for delete
  to authenticated
  using (auth.uid() = sender_id or auth.uid() = recipient_id);

grant select, insert, update, delete on public.chat_messages to authenticated;
revoke all on public.chat_messages from anon;

-- ----------------------------------------------------------------------------
-- Presence: one row per account, written only by that account's own client.
-- `is_online` plus a fresh `last_seen_at` heartbeat (TTL checked on the client)
-- is the only source of truth for Online / Last seen.
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- Realtime publication (idempotent): add both tables to supabase_realtime.
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'chat_messages'
    ) then
      alter publication supabase_realtime add table public.chat_messages;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'chat_presence'
    ) then
      alter publication supabase_realtime add table public.chat_presence;
    end if;
  end if;
end $$;

notify pgrst, 'reload schema';
