import type { Track } from '@/data/types'
import { supabase } from '@/lib/supabase'
import { useAdmin, type TrackEdit } from '@/store/admin'
import { useAuth } from '@/store/auth'

/**
 * Title / artist / cover overrides for tracks that come from library.json.
 * Imported tracks keep their custom metadata on the record in IndexedDB instead.
 */
export interface TrackOverride {
  title?: string
  artist?: string
  /** Data URL of the custom cover, or `null` to explicitly fall back to the built-in cover. */
  cover?: string | null
}

const STORAGE_KEY = 'monolith:track-meta'

type Store = Record<string, TrackOverride>

function read(): Store {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Store) : {}
  } catch {
    return {}
  }
}

function write(store: Store): void {
  try {
    if (Object.keys(store).length === 0) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Quota exceeded / private mode: the edit still applies for this session.
  }
}

const cache: Store = read()

type Listener = () => void
const listeners = new Set<Listener>()

function notify(): void {
  for (const fn of listeners) fn()
}

/** Called after overrides change in this tab or another one. */
export function onOverridesChange(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Merge edits into the stored override. `null` removes a field; an absent key leaves it untouched. */
export function setOverride(
  id: string,
  patch: { title?: string | null; artist?: string | null; cover?: string | null },
): void {
  const next: TrackOverride = { ...cache[id] }
  if (patch.title !== undefined) {
    if (patch.title) next.title = patch.title
    else delete next.title
  }
  if (patch.artist !== undefined) {
    if (patch.artist) next.artist = patch.artist
    else delete next.artist
  }
  if (patch.cover !== undefined) next.cover = patch.cover

  if (next.title === undefined && next.artist === undefined && next.cover === undefined) delete cache[id]
  else cache[id] = next

  write(cache)
  notify()
}

/** Apply the saved override (if any) to a library.json track, before it enters the store. */
export function applyOverride(track: Track): Track {
  const override = cache[track.id]
  if (!override) return track
  const hasCover = 'cover' in override
  return {
    ...track,
    title: override.title ?? track.title,
    artist: override.artist ?? track.artist,
    artwork: hasCover ? (override.cover ?? undefined) : track.artwork,
  }
}

// Keep other tabs / the installed PWA in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return
    const fresh = read()
    for (const key of Object.keys(cache)) delete cache[key]
    Object.assign(cache, fresh)
    notify()
  })
}

/* ------------------------------------------------------------------------------------------------
 * Global (shared) track overrides
 *
 * A second, separate layer: the admin edits a track once in the Admin Panel and the change is
 * written to the shared `track_overrides` table (public read, admin-only write via
 * `public.is_admin()`) and merged from there into every user's local `useAdmin` store — so a
 * corrected title / artist / artwork — or a hide / feature flag — applies to all users and devices.
 * The per-device overrides above stay untouched; this layer is applied on top of them.
 * ---------------------------------------------------------------------------------------------- */

const TABLE = 'track_overrides'

/** A row of `public.track_overrides`. */
interface TrackOverrideRow {
  track_key: string
  title: string | null
  artist: string | null
  artwork: string | null
  hidden: boolean | null
  featured: boolean | null
  updated_at: number | null
}

/** Map a database row to the in-app edit shape (empty strings are dropped, not stored). */
function rowToEdit(row: TrackOverrideRow): TrackEdit {
  const edit: TrackEdit = {}
  if (row.title) edit.title = row.title
  if (row.artist) edit.artist = row.artist
  if (row.artwork) edit.artwork = row.artwork
  if (row.hidden) edit.hidden = true
  if (row.featured) edit.featured = true
  if (typeof row.updated_at === 'number') edit.updatedAt = row.updated_at
  return edit
}

/** Merge a global edit into a track. Title / artist / artwork override the base values when set. */
export function applyTrackEdit(track: Track, edit: TrackEdit | undefined): Track {
  if (!edit) return track
  return {
    ...track,
    title: edit.title ?? track.title,
    artist: edit.artist ?? track.artist,
    artwork: edit.artwork ?? track.artwork,
  }
}

/**
 * Pull every shared track override and merge it into the local store. Called on startup, on
 * sign-in and whenever the app regains focus, so a user always sees the latest admin edits.
 */
export async function pullTrackOverrides(): Promise<void> {
  const client = supabase
  if (!client) return
  try {
    const { data, error } = await client.from(TABLE).select('*')
    if (error) {
      console.warn('[tracks] pull overrides failed', error.message)
      return
    }
    const merged: Record<string, TrackEdit> = {}
    for (const row of (data ?? []) as TrackOverrideRow[]) merged[row.track_key] = rowToEdit(row)
    useAdmin.getState().mergeTrackOverrides(merged)
  } catch (err) {
    console.warn('[tracks] pull overrides failed', err)
  }
}

/** Persist one track override to the shared table so it becomes visible to every other user. */
export async function pushTrackOverride(key: string, edit: TrackEdit): Promise<void> {
  const client = supabase
  if (!client || !key) return
  try {
    const { error } = await client.from(TABLE).upsert(
      {
        track_key: key,
        title: edit.title ?? null,
        artist: edit.artist ?? null,
        artwork: edit.artwork ?? null,
        hidden: edit.hidden ?? false,
        featured: edit.featured ?? false,
        updated_at: edit.updatedAt ?? Date.now(),
        updated_by: useAuth.getState().userId,
      },
      { onConflict: 'track_key' },
    )
    if (error) console.warn('[tracks] save override failed', error.message)
  } catch (err) {
    console.warn('[tracks] save override failed', err)
  }
}

/** Remove a track override from the shared table (restores the automatic title / artist / artwork). */
export async function deleteTrackOverride(key: string): Promise<void> {
  const client = supabase
  if (!client || !key) return
  try {
    const { error } = await client.from(TABLE).delete().eq('track_key', key)
    if (error) console.warn('[tracks] delete override failed', error.message)
  } catch (err) {
    console.warn('[tracks] delete override failed', err)
  }
}

let sharedStarted = false

/**
 * Start keeping the shared track overrides in step with the backend — an initial pull, a pull on
 * every sign-in / sign-out, and a pull when the app returns to the foreground. A no-op without a
 * configured Supabase backend.
 */
export function startTrackOverridesSync(): void {
  if (sharedStarted || !supabase) return
  sharedStarted = true
  void pullTrackOverrides()
  useAuth.subscribe((state, prev) => {
    if (state.userId !== prev.userId) void pullTrackOverrides()
  })
  const onResume = () => {
    if (document.visibilityState === 'visible') void pullTrackOverrides()
  }
  document.addEventListener('visibilitychange', onResume)
  window.addEventListener('focus', onResume)
}
