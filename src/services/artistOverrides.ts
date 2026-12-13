import { supabase } from '@/lib/supabase'
import { useAdmin, type ArtistOverride } from '@/store/admin'
import { useAuth } from '@/store/auth'

/**
 * Shared, durable store for admin artist edits (portrait / display name / bio), backed by the
 * Supabase table `artist_overrides` and the `artist-images` storage bucket (see
 * `supabase/schema.sql`).
 *
 * The table is *not* per user: one row per artist is read by everyone and merged into the local
 * `useAdmin` store, so an edit made once appears for every user on every device. Portraits are
 * uploaded to storage and referenced by their public URL — never a `data:`/`blob:` URL, which only
 * ever existed on the editor's device and could not be seen (or cache-busted) anywhere else.
 */

const TABLE = 'artist_overrides'
const BUCKET = 'artist-images'

/** A row of `public.artist_overrides`. */
interface ArtistOverrideRow {
  artist_key: string
  display_name: string | null
  image_url: string | null
  bio: string | null
  updated_at: number | null
}

/** Map a database row to the in-app override shape (empty fields are dropped, not stored as ''). */
function rowToOverride(row: ArtistOverrideRow): ArtistOverride {
  const override: ArtistOverride = {}
  if (row.display_name) override.displayName = row.display_name
  if (row.image_url) override.imageUrl = row.image_url
  if (row.bio) override.bio = row.bio
  if (typeof row.updated_at === 'number') override.updatedAt = row.updated_at
  return override
}

/**
 * Pull every shared override and merge it into the local store. Called on startup, on sign-in and
 * whenever the app regains focus, so a user always sees the latest admin edits without a reload.
 */
export async function pullArtistOverrides(): Promise<void> {
  const client = supabase
  if (!client) return
  try {
    const { data, error } = await client.from(TABLE).select('*')
    if (error) {
      console.warn('[artists] pull overrides failed', error.message)
      return
    }
    const merged: Record<string, ArtistOverride> = {}
    for (const row of (data ?? []) as ArtistOverrideRow[]) merged[row.artist_key] = rowToOverride(row)
    useAdmin.getState().mergeArtistOverrides(merged)
  } catch (err) {
    console.warn('[artists] pull overrides failed', err)
  }
}

/** Persist one override to the shared table so it becomes visible to every other user. */
export async function pushArtistOverride(key: string, override: ArtistOverride): Promise<void> {
  const client = supabase
  if (!client || !key) return
  try {
    const { error } = await client.from(TABLE).upsert(
      {
        artist_key: key,
        display_name: override.displayName ?? null,
        image_url: override.imageUrl ?? null,
        bio: override.bio ?? null,
        updated_at: override.updatedAt ?? Date.now(),
        updated_by: useAuth.getState().userId,
      },
      { onConflict: 'artist_key' },
    )
    if (error) console.warn('[artists] save override failed', error.message)
  } catch (err) {
    console.warn('[artists] save override failed', err)
  }
}

/** Remove an override from the shared table (restores the automatic image / bio for everyone). */
export async function deleteArtistOverride(key: string): Promise<void> {
  const client = supabase
  if (!client || !key) return
  try {
    const { error } = await client.from(TABLE).delete().eq('artist_key', key)
    if (error) console.warn('[artists] delete override failed', error.message)
  } catch (err) {
    console.warn('[artists] delete override failed', err)
  }
}

/** A safe, unique object name for the uploaded portrait (the artist key is already URL-safe text). */
function imagePath(key: string): string {
  const slug = key.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'artist'
  return `${slug}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
}

/**
 * Upload a freshly picked portrait to the public `artist-images` bucket and return its durable
 * public URL, or `null` when storage is unavailable (local-only mode / a failed upload) — in which
 * case the caller keeps the existing image rather than falling back to a device-local data URL.
 */
export async function uploadArtistImage(key: string, blob: Blob): Promise<string | null> {
  const client = supabase
  if (!client) return null
  try {
    const path = imagePath(key)
    const { error } = await client.storage
      .from(BUCKET)
      .upload(path, blob, { contentType: 'image/jpeg', upsert: false, cacheControl: '31536000' })
    if (error) {
      console.warn('[artists] image upload failed', error.message)
      return null
    }
    const { data } = client.storage.from(BUCKET).getPublicUrl(path)
    return data.publicUrl || null
  } catch (err) {
    console.warn('[artists] image upload failed', err)
    return null
  }
}

let started = false

/**
 * Start keeping the shared overrides in step with the backend: an initial pull, a pull on every
 * sign-in / sign-out, and a pull whenever the app is brought back to the foreground — so edits made
 * by the admin show up for everyone promptly. A no-op without a configured Supabase backend.
 */
export function startArtistOverridesSync(): void {
  if (started || !supabase) return
  started = true
  void pullArtistOverrides()
  useAuth.subscribe((state, prev) => {
    if (state.userId !== prev.userId) void pullArtistOverrides()
  })
  const onResume = () => {
    if (document.visibilityState === 'visible') void pullArtistOverrides()
  }
  document.addEventListener('visibilitychange', onResume)
  window.addEventListener('focus', onResume)
}
