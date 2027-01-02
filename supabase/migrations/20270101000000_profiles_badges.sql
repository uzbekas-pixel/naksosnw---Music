-- ============================================================================
-- Public name badges on profile rows so chat partners and other users can see
-- the badge a user selected. The client mirrors the active Premium badge here;
-- existing "profiles - read directory" and "profiles - update own or admin"
-- policies already cover these columns. Run in Supabase Dashboard -> SQL Editor
-- (or `supabase db push`). Idempotent.
-- ============================================================================

alter table public.profiles add column if not exists badge_id text;
alter table public.profiles add column if not exists badge_custom text;

notify pgrst, 'reload schema';
