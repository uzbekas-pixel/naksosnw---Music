-- ============================================================================
-- Feedback Admin Inbox — thread status (open / closed)
--
-- Run in Supabase Dashboard -> SQL Editor (or `supabase db push`). Idempotent.
--
-- Adds `status` to feedback_threads so admins can mark a conversation as
-- Open or Closed from the Admin Panel. The server API uses the service role
-- key for all reads/writes; the existing owner-read RLS policies stay intact.
-- Defensive client/server code treats a missing column as "open".
-- ============================================================================

alter table public.feedback_threads
  add column if not exists status text not null default 'open';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'feedback_threads_status_check'
  ) then
    alter table public.feedback_threads
      add constraint feedback_threads_status_check check (status in ('open', 'closed'));
  end if;
end $$;

create index if not exists feedback_threads_status_idx
  on public.feedback_threads (status, last_message_at desc);

notify pgrst, 'reload schema';
