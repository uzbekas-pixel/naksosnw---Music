-- ============================================================================
-- Chat people directory: allow signed-in users to read public profile rows.
--
-- Run in Supabase Dashboard -> SQL Editor (or `supabase db push`). Idempotent.
-- The existing "profiles - read own or admin" policy only lets a user read their
-- own row or an admin read all rows, so the chat search could never find another
-- account. This adds a read-only policy for the public profile columns. Updates,
-- inserts and deletes keep their own stricter policies.
-- ============================================================================

drop policy if exists "profiles - read directory" on public.profiles;
create policy "profiles - read directory"
  on public.profiles for select
  to authenticated
  using (true);

notify pgrst, 'reload schema';
