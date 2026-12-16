# Admin Panel and shared artist images

The Admin Panel at `/admin` edits shared artist photos and metadata. There is no build-time
`VITE_ENABLE_ADMIN` switch anymore. Access is controlled by Supabase:

- `/admin` requires a signed-in Supabase account listed in `public.app_admins`.
- The same check (`public.is_app_admin()`) protects the database rows and the public
  `catalog-images` bucket through Row Level Security.
- Uploaded photos go to Supabase Storage. The public URL and an `updated_at` version are stored in
  `public.artist_overrides`, so every account and device reads the same image without a new
  deployment.

## One-time Supabase setup

Run `supabase/schema.sql`, or run the latest migration
`supabase/migrations/20261216120000_shared_artist_avatars.sql`, in Supabase Dashboard -> SQL
Editor. It creates or confirms:

- `public.app_admins`
- `public.artist_overrides` with public read and admin-only write policies
- `public.is_app_admin()`
- the public `catalog-images` storage bucket
- public read and admin-only insert/update/delete policies on `storage.objects`
- the `artist_overrides` Realtime publication entry (optional; the app also sends a Realtime
  broadcast after every save)

Grant admin access to your signed-in account (use the email of the account you sign in with):

```sql
insert into public.app_admins (user_id)
select id from auth.users where email = 'you@example.com'
on conflict do nothing;
```

Check the result while signed in as that account:

```sql
select public.is_app_admin();
```

## Vercel environment variables

Add the same Supabase project URL and anon key to the Vercel project for Production (and Preview if
needed):

- `VITE_SUPABASE_URL` — same value as local `.env`
- `VITE_SUPABASE_ANON_KEY` — same value as local `.env`

`VITE_*` values are baked into the build, so redeploy after changing them. Do not put the
`SUPABASE_SERVICE_ROLE_KEY` in a `VITE_` variable; it is only for the server feedback endpoints.
Local `.env` and Vercel must point at the same Supabase project, or local and production will show
different shared images.
