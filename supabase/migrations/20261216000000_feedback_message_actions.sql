-- ===========================================================================
-- Feedback Developer Chat — message actions
--
-- Adds edit, soft-delete and reaction storage to feedback_messages.
-- Run in Supabase Dashboard → SQL Editor (or `supabase db push`). Idempotent.
-- ===========================================================================

alter table public.feedback_messages
  add column if not exists edited_at timestamptz;

alter table public.feedback_messages
  add column if not exists deleted_at timestamptz;

alter table public.feedback_messages
  add column if not exists reactions jsonb not null default '[]'::jsonb;
