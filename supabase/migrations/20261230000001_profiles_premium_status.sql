-- ============================================================================
-- Premium-only chat directory: store each account's Premium expiry on its public profile row.
--
-- `premium_until` is epoch milliseconds (matching the client's `Date.now()` timestamps).
-- The app mirrors the signed-in account's Premium state into this column; the chat people
-- search only returns rows where `premium_until > now`. Run in Supabase Dashboard -> SQL Editor
-- (or `supabase db push`). Idempotent.
-- ============================================================================

alter table public.profiles add column if not exists premium_until bigint;

create index if not exists profiles_premium_until_idx
  on public.profiles (premium_until desc)
  where premium_until is not null;

notify pgrst, 'reload schema';
