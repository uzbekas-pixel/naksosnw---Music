import { supabase } from '@/lib/supabase'
import type { Track } from '@/data/types'
import { useAuth } from '@/store/auth'
import { useLibrary } from '@/store/library'
import { useLikes } from '@/store/likes'
import { useOnlineTracks } from '@/store/onlineTracks'
import { useUserPlaylists, type UserPlaylist } from '@/store/userPlaylists'

/**
 * Cloud sync of the portable parts of a user's library: saved/imported (online) tracks, liked
 * songs and custom playlists, stored per user in the Supabase tables `user_tracks` /
 * `user_playlists` (see `supabase/schema.sql`).
 *
 * On sign-in the cloud rows are pulled and merged into the local stores without duplicates; from
 * then on every local add / like / delete / playlist edit is pushed back in the background on a
 * short debounce. Device-local imported files are intentionally NOT uploaded: their audio lives in
 * IndexedDB on one device, so only their metadata + likes travel.
 */

/** A row of `public.user_tracks`. */
interface TrackRow {
  user_id: string
  track_id: string
  title: string
  artist: string
  album_id: string | null
  src: string
  artwork: string | null
  duration: number | null
  online: boolean
  liked: boolean
  liked_at: number | null
  added_at: number | null
  updated_at: string
}

/** A row of `public.user_playlists`. */
interface PlaylistRow {
  user_id: string
  playlist_id: string
  name: string
  description: string | null
  artwork: string | null
  track_ids: string[]
  created_at: number | null
  updated_at: number
}

/** Only a track whose audio is reachable from any device (an http URL) can be restored. */
const PORTABLE_SRC = /^https?:\/\//i

/** Coalesce bursts of edits into a single round-trip. */
const FLUSH_DELAY_MS = 700

let started = false
let attached = false
let userId: string | null = null
let flushTimer: number | null = null
let authUnsub: (() => void) | null = null
const storeUnsubs: Array<() => void> = []

const trackUpserts = new Set<string>()
const trackDeletes = new Set<string>()
const playlistUpserts = new Set<string>()
const playlistDeletes = new Set<string>()

// ---------------------------------------------------------------------------
// Row builders (read the current store state, so the latest values always win)
// ---------------------------------------------------------------------------

function buildTrackRow(id: string): TrackRow | null {
  const uid = userId
  if (!uid) return null
  const onlineTrack = useOnlineTracks.getState().tracks.find((t) => t.id === id)
  const track = onlineTrack ?? useLibrary.getState().tracksById[id]
  const likedAt = useLikes.getState().likedAt[id] ?? null
  if (!track && likedAt === null) return null
  return {
    user_id: uid,
    track_id: id,
    title: track?.title ?? '',
    artist: track?.artist ?? '',
    album_id: track?.albumId ?? null,
    src: track?.src ?? '',
    artwork: track?.artwork ?? null,
    duration: track?.duration ?? null,
    online: onlineTrack != null || track?.online === true,
    liked: likedAt !== null,
    liked_at: likedAt,
    added_at: track?.addedAt ?? null,
    updated_at: new Date().toISOString(),
  }
}

function buildPlaylistRow(id: string): PlaylistRow | null {
  const uid = userId
  if (!uid) return null
  const p = useUserPlaylists.getState().playlists.find((x) => x.id === id)
  if (!p) return null
  return {
    user_id: uid,
    playlist_id: p.id,
    name: p.name,
    description: p.description ?? null,
    artwork: p.artwork ?? null,
    track_ids: p.trackIds,
    created_at: p.createdAt,
    updated_at: p.updatedAt,
  }
}

// ---------------------------------------------------------------------------
// Push (debounced)
// ---------------------------------------------------------------------------

function schedule(): void {
  if (flushTimer !== null) return
  flushTimer = window.setTimeout(() => {
    flushTimer = null
    void flush()
  }, FLUSH_DELAY_MS)
}

async function flush(): Promise<void> {
  const client = supabase
  const uid = userId
  if (!client || !uid) return

  const trackIds = [...trackUpserts]
  const trackRemove = [...trackDeletes]
  const playlistIds = [...playlistUpserts]
  const playlistRemove = [...playlistDeletes]
  trackUpserts.clear()
  trackDeletes.clear()
  playlistUpserts.clear()
  playlistDeletes.clear()

  try {
    if (trackIds.length > 0) {
      const rows = trackIds.map(buildTrackRow).filter((r): r is TrackRow => r !== null)
      if (rows.length > 0) {
        const { error } = await client.from('user_tracks').upsert(rows, { onConflict: 'user_id,track_id' })
        if (error) console.warn('[cloud] save tracks failed', error.message)
      }
    }
    if (trackRemove.length > 0) {
      const { error } = await client.from('user_tracks').delete().eq('user_id', uid).in('track_id', trackRemove)
      if (error) console.warn('[cloud] delete tracks failed', error.message)
    }
    if (playlistIds.length > 0) {
      const rows = playlistIds.map(buildPlaylistRow).filter((r): r is PlaylistRow => r !== null)
      if (rows.length > 0) {
        const { error } = await client.from('user_playlists').upsert(rows, { onConflict: 'user_id,playlist_id' })
        if (error) console.warn('[cloud] save playlists failed', error.message)
      }
    }
    if (playlistRemove.length > 0) {
      const { error } = await client.from('user_playlists').delete().eq('user_id', uid).in('playlist_id', playlistRemove)
      if (error) console.warn('[cloud] delete playlists failed', error.message)
      // The rows are gone: drop the matching tombstones so they don't keep being re-sent forever.
      else useUserPlaylists.getState().clearDeleted(playlistRemove)
    }
  } catch (err) {
    console.warn('[cloud] sync failed', err)
  }
}

/** Queue every currently known track / like / playlist, e.g. right after a sign-in merge. */
function pushAll(): void {
  for (const track of useOnlineTracks.getState().tracks) trackUpserts.add(track.id)
  for (const id of Object.keys(useLikes.getState().likedAt)) trackUpserts.add(id)
  for (const playlist of useUserPlaylists.getState().playlists) playlistUpserts.add(playlist.id)
  // Re-send deletions that a previous session never confirmed (e.g. the tab closed inside the
  // debounce window): the local tombstones outlive the reload, the cloud delete does not.
  for (const id of Object.keys(useUserPlaylists.getState().deletedIds)) playlistDeletes.add(id)
  schedule()
}

/**
 * Push the entire local library right now and resolve once the round-trip has settled. Used by the
 * one-time first sign-in migration, which needs a confirmed push before it marks itself complete.
 * A no-op when there is no active session.
 */
export async function syncAllToCloud(): Promise<void> {
  if (!supabase || !userId) return
  pushAll()
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer)
    flushTimer = null
  }
  await flush()
}

// ---------------------------------------------------------------------------
// Diff → queue
// ---------------------------------------------------------------------------

function diffTracks(prev: Track[], next: Track[]): void {
  if (prev === next) return
  const prevById = new Map(prev.map((t) => [t.id, t]))
  const nextIds = new Set(next.map((t) => t.id))
  let changed = false

  for (const track of next) {
    const before = prevById.get(track.id)
    if (
      !before ||
      before.title !== track.title ||
      before.artist !== track.artist ||
      before.artwork !== track.artwork ||
      before.addedAt !== track.addedAt
    ) {
      trackUpserts.add(track.id)
      trackDeletes.delete(track.id)
      changed = true
    }
  }
  for (const track of prev) {
    if (nextIds.has(track.id)) continue
    // A removed track stays in the cloud only while it is still liked.
    if (useLikes.getState().likedAt[track.id] !== undefined) trackUpserts.add(track.id)
    else trackDeletes.add(track.id)
    changed = true
  }
  if (changed) schedule()
}

function diffLikes(prev: Record<string, number>, next: Record<string, number>): void {
  if (prev === next) return
  const ids = new Set([...Object.keys(prev), ...Object.keys(next)])
  let changed = false
  for (const id of ids) {
    if (prev[id] === next[id]) continue
    changed = true
    if (next[id] === undefined) {
      // Unliked: drop the row entirely unless the track itself is saved online.
      const stillOnline = useOnlineTracks.getState().tracks.some((t) => t.id === id)
      if (stillOnline) {
        trackUpserts.add(id)
        trackDeletes.delete(id)
      } else {
        trackUpserts.delete(id)
        trackDeletes.add(id)
      }
    } else {
      trackUpserts.add(id)
      trackDeletes.delete(id)
    }
  }
  if (changed) schedule()
}

function diffPlaylists(prev: UserPlaylist[], next: UserPlaylist[]): void {
  if (prev === next) return
  const prevById = new Map(prev.map((p) => [p.id, p]))
  const nextIds = new Set(next.map((p) => p.id))
  let changed = false

  for (const playlist of next) {
    const before = prevById.get(playlist.id)
    if (
      !before ||
      before.updatedAt !== playlist.updatedAt ||
      before.name !== playlist.name ||
      before.artwork !== playlist.artwork ||
      before.trackIds !== playlist.trackIds
    ) {
      playlistUpserts.add(playlist.id)
      playlistDeletes.delete(playlist.id)
      changed = true
    }
  }
  for (const playlist of prev) {
    if (nextIds.has(playlist.id)) continue
    playlistDeletes.add(playlist.id)
    changed = true
  }
  if (changed) schedule()
}

// ---------------------------------------------------------------------------
// Pull + merge
// ---------------------------------------------------------------------------

function mergeTracks(rows: TrackRow[]): void {
  const likes: Record<string, number> = {}
  const portable: Track[] = []
  for (const row of rows) {
    if (row.liked && typeof row.liked_at === 'number') likes[row.track_id] = row.liked_at
    if (row.online && PORTABLE_SRC.test(row.src ?? '')) {
      portable.push({
        id: row.track_id,
        title: row.title,
        artist: row.artist,
        albumId: row.album_id ?? undefined,
        duration: row.duration ?? undefined,
        src: row.src,
        artwork: row.artwork ?? undefined,
        online: true,
        addedAt: row.added_at ?? undefined,
      })
    }
  }
  useLikes.getState().merge(likes)
  // `add` skips ids already present locally, so a sign-in never duplicates a track.
  if (portable.length > 0) useOnlineTracks.getState().add(portable)
}

function mergePlaylists(rows: PlaylistRow[]): void {
  const playlists: UserPlaylist[] = rows.map((row) => ({
    id: row.playlist_id,
    name: row.name,
    description: row.description ?? undefined,
    artwork: row.artwork ?? undefined,
    trackIds: Array.isArray(row.track_ids) ? row.track_ids : [],
    createdAt: row.created_at ?? Date.now(),
    updatedAt: row.updated_at ?? Date.now(),
  }))
  // A cloud copy that shares its name with a playlist already here is folded into the local one
  // instead of being added as a duplicate. Delete the now-redundant rows from the account too, so
  // another device cannot pull them in and create the same duplicate there.
  const absorbed = useUserPlaylists.getState().mergeFromCloud(playlists)
  if (absorbed.length > 0) {
    for (const id of absorbed) playlistDeletes.add(id)
    schedule()
  }
}

// ---------------------------------------------------------------------------
// Session lifecycle
// ---------------------------------------------------------------------------

function attachListeners(): void {
  if (attached) return
  attached = true
  storeUnsubs.push(useOnlineTracks.subscribe((s, p) => diffTracks(p.tracks, s.tracks)))
  storeUnsubs.push(useLikes.subscribe((s, p) => diffLikes(p.likedAt, s.likedAt)))
  storeUnsubs.push(useUserPlaylists.subscribe((s, p) => diffPlaylists(p.playlists, s.playlists)))
}

function detachListeners(): void {
  if (!attached) return
  attached = false
  for (const off of storeUnsubs) off()
  storeUnsubs.length = 0
}

function stop(): void {
  userId = null
  detachListeners()
  trackUpserts.clear()
  trackDeletes.clear()
  playlistUpserts.clear()
  playlistDeletes.clear()
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer)
    flushTimer = null
  }
}

async function begin(uid: string): Promise<void> {
  userId = uid
  attachListeners()
  try {
    const client = supabase
    if (!client) return
    const [tracksRes, playlistsRes] = await Promise.all([
      client.from('user_tracks').select('*').eq('user_id', uid),
      client.from('user_playlists').select('*').eq('user_id', uid),
    ])
    // Signed out or switched account while the request was in flight.
    if (userId !== uid) return
    if (tracksRes.error) console.warn('[cloud] load tracks failed', tracksRes.error.message)
    else mergeTracks((tracksRes.data ?? []) as TrackRow[])
    if (playlistsRes.error) console.warn('[cloud] load playlists failed', playlistsRes.error.message)
    else mergePlaylists((playlistsRes.data ?? []) as PlaylistRow[])
  } catch (err) {
    console.warn('[cloud] pull failed', err)
  }
  if (userId === uid) pushAll()
}

/**
 * Start cloud sync: react to sign-in / sign-out and, while a session exists, keep the local
 * library and the cloud in step. A no-op when Supabase is not configured. Call once at startup.
 */
export function startCloudSync(): void {
  if (started || !supabase) return
  started = true
  authUnsub = useAuth.subscribe((s, prev) => {
    if (s.userId === prev.userId) return
    if (s.userId) void begin(s.userId)
    else stop()
  })
  // A session restored before the subscription was attached still needs a first pull.
  const uid = useAuth.getState().userId
  if (uid) void begin(uid)
}

/** Stop cloud sync and drop the active session (used on sign-out / teardown). */
export function stopCloudSync(): void {
  authUnsub?.()
  authUnsub = null
  stop()
  started = false
}
