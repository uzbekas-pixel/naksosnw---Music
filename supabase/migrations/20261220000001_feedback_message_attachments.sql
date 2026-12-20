-- ===========================================================================
-- Feedback Developer Chat — image attachments on messages
--
-- Stores the screenshot sent with a feedback message so it can be shown again
-- in the chat history, including after a reload.
--   attachment jsonb = { dataUrl, name, mime, size } or null
-- Run in Supabase Dashboard -> SQL Editor (or `supabase db push`). Idempotent.
-- ===========================================================================

alter table public.feedback_messages
  add column if not exists attachment jsonb;

-- Reload the PostgREST schema cache so the new column is visible right away.
notify pgrst, 'reload schema';
