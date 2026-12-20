-- ============================================================================
-- Admin Panel improvements: profile avatars backfill + audio upload bucket
--
-- Run in Supabase Dashboard -> SQL Editor (or `supabase db push`). Idempotent.
--
--   1. Backfill profiles.avatar_url / display_name from auth.users metadata so
--      existing accounts show their photo (Google `avatar_url` / `picture`,
--      or the in-app `custom_avatar_url`) in the Admin Panel user list.
--   2. Create the public `track-audio` storage bucket and admin-only upload
--      policies used by the "Add track -> pick audio file" button.
--
-- Admin access stays strictly `profiles.role = 'admin'` through is_app_admin().
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Backfill avatars / display names from auth metadata (never overwrites)
-- ---------------------------------------------------------------------------
update public.profiles p
set
  avatar_url = coalesce(
    nullif(u.raw_user_meta_data->>'custom_avatar_url', ''),
    nullif(u.raw_user_meta_data->>'avatar_url', ''),
    nullif(u.raw_user_meta_data->>'picture', '')
  ),
  updated_at = now()
from auth.users u
where u.id = p.id
  and (p.avatar_url is null or p.avatar_url = '')
  and coalesce(
    nullif(u.raw_user_meta_data->>'custom_avatar_url', ''),
    nullif(u.raw_user_meta_data->>'avatar_url', ''),
    nullif(u.raw_user_meta_data->>'picture', '')
  ) is not null;

update public.profiles p
set
  display_name = coalesce(
    nullif(u.raw_user_meta_data->>'custom_display_name', ''),
    nullif(u.raw_user_meta_data->>'full_name', ''),
    nullif(u.raw_user_meta_data->>'name', '')
  ),
  updated_at = now()
from auth.users u
where u.id = p.id
  and (p.display_name is null or p.display_name = '')
  and coalesce(
    nullif(u.raw_user_meta_data->>'custom_display_name', ''),
    nullif(u.raw_user_meta_data->>'full_name', ''),
    nullif(u.raw_user_meta_data->>'name', '')
  ) is not null;

-- ---------------------------------------------------------------------------
-- 2. Storage: public `track-audio` bucket for admin audio uploads
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('track-audio', 'track-audio', true, 26214400, array['audio/*'])
on conflict (id) do update
set
  public = true,
  file_size_limit = 26214400,
  allowed_mime_types = array['audio/*'];

drop policy if exists "track-audio - public read" on storage.objects;
create policy "track-audio - public read"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'track-audio');

drop policy if exists "track-audio - admin insert" on storage.objects;
create policy "track-audio - admin insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'track-audio' and public.is_app_admin());

drop policy if exists "track-audio - admin update" on storage.objects;
create policy "track-audio - admin update"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'track-audio' and public.is_app_admin())
  with check (bucket_id = 'track-audio' and public.is_app_admin());

drop policy if exists "track-audio - admin delete" on storage.objects;
create policy "track-audio - admin delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'track-audio' and public.is_app_admin());

notify pgrst, 'reload schema';
