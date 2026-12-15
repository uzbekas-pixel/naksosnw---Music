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
