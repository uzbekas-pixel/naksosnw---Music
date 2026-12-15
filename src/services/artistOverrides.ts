import { supabase } from '@/lib/supabase'
import {
  fetchArtistOverrides,
  formatOverrideError,
  publishArtistOverride,
  uploadArtistAvatar,
} from '@/services/globalOverrides'
import { useArtistOverrides, type ArtistOverride } from '@/store/artistOverrides'
import { useAuth } from '@/store/auth'
import { useOverrideStatus } from '@/store/overrideStatus'

/**
 * Shared, durable store for admin artist edits (portrait / display name / bio), backed by the
 * Supabase table `artist_overrides` and the storage bucket handled by `globalOverrides.ts`.
 *
 * The table is *not* per user: one row per artist is read by everyone and merged into the shared
 * cloud layer of `useArtistOverrides`, so an edit made once appears for every user on every
 * device. Portraits are uploaded to storage and referenced by their public URL.
 */

/** Pull every shared override into the cloud layer of the artist override store. */
export async function pullArtistOverrides(): Promise<void> {
  try {
    const all = await fetchArtistOverrides()
    useArtistOverrides.getState().setCloud(all)
  } catch (err) {
    console.warn('[artists] pull overrides failed', err)
    useOverrideStatus.getState().setError(`Artist overrides: ${formatOverrideError(err)}`)
  }
}

/** Persist one override to the shared table so it becomes visible to every other user. */
export async function pushArtistOverride(key: string, override: ArtistOverride | null): Promise<void> {
  if (!key) return
  try {
    await publishArtistOverride(key, override)
  } catch (err) {
    console.warn('[artists] save override failed', err)
    throw err
  }
}

/** Remove an override from the shared table (restores the automatic image / bio for everyone). */
export async function deleteArtistOverride(key: string): Promise<void> {
  if (!key) return
  try {
    await publishArtistOverride(key, null)
  } catch (err) {
    console.warn('[artists] delete override failed', err)
    throw err
  }
}

/**
 * Upload a freshly picked portrait to public storage and return its durable public URL, or `null`
 * when storage is unavailable (local-only mode / a failed upload) — in which case the caller keeps
 * the existing image rather than falling back to a device-local data URL.
 */
export async function uploadArtistImage(key: string, blob: Blob): Promise<string | null> {
  try {
    return await uploadArtistAvatar(key, blob)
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
