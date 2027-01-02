import { create } from 'zustand'
import { currentScope, onScopeChange } from '@/lib/accountScope'
import { supabase } from '@/lib/supabase'
import { logActivity } from '@/services/auditLog'
import type { Track } from '@/data/types'
import { useArtistLikes } from '@/store/artistLikes'
import { useAuth } from '@/store/auth'
import { useLibrary } from '@/store/library'
import { useLikes } from '@/store/likes'
import { isSafeOnlineUrl, useOnlineTracks } from '@/store/onlineTracks'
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

/** A row of `public.user_artist_likes`. */
interface ArtistLikeRow {
  user_id: string
  artist_key: string
  name: string
  liked_at: number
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

/** Coalesce bursts of edits into a single round-trip. */
const FLUSH_DELAY_MS = 700

/** Bounded retry of a failed flush: 2s, 4s, 8s, 16s, 30s, then stop until the next edit. */
const RETRY_BASE_MS = 2000
const RETRY_MAX_MS = 30000
const RETRY_MAX_ATTEMPTS = 5
/** Retries that must fail before the user sees a notice (a single blip stays quiet). */
const RETRY_NOTICE_AFTER = 2

/**
 * Sync health for the UI. `error` turns on after repeated failed saves and off on the next
 * successful flush; `dismissed` hides the notice until the next failure.
 */
interface CloudSyncStatusState {
  error: boolean
  dismissed: boolean
  dismiss: () => void
}

export const useCloudSyncStatus = create<CloudSyncStatusState>((set) => ({
  error: false,
  dismissed: false,
  dismiss: () => set({ dismissed: true }),
}))

let started = false
let attached = false
let userId: string | null = null
/** The account scope the attached listeners belong to; diffs for any other scope are ignored. */
let activeScope: string | null = null
/** Bumped whenever a sync session ends, so an in-flight pull or flush cannot outlive its account. */
let sessionSeq = 0
let flushTimer: number | null = null
let retryTimer: number | null = null
/** Consecutive failed flushes; reset by any successful one. */
let retryAttempt = 0
/** True while a cloud pull is merging rows, so pulled data is never logged as a user change. */
let suppressAudit = false
let authUnsub: (() => void) | null = null
const storeUnsubs: Array<() => void> = []

const trackUpserts = new Set<string>()
const trackDeletes = new Set<string>()
const artistUpserts = new Set<string>()
const artistDeletes = new Set<string>()
const playlistUpserts = new Set<string>()
const playlistDeletes = new Set<string>()
/** False for the session when the optional artist-likes table has not been migrated yet. */
let artistCloudAvailable = true

function missingArtistTable(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false
  const code = error.code ?? ''
  if (code === '42P01' || code === 'PGRST205') return true
  return /user_artist_likes/i.test(error.message ?? '') && /does not exist|schema cache/i.test(error.message ?? '')
}

// ---------------------------------------------------------------------------
// Row builders (read the current store state, so the latest values always win)
// ---------------------------------------------------------------------------

function buildTrackRow(id: string, uid: string): TrackRow | null {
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

function buildArtistLikeRow(key: string, uid: string): ArtistLikeRow | null {
  const entry = useArtistLikes.getState().liked[key]
  if (!entry) return null
  return {
    user_id: uid,
    artist_key: key,
    name: entry.name,
    liked_at: entry.at,
    updated_at: new Date().toISOString(),
  }
}

function buildPlaylistRow(id: string, uid: string): PlaylistRow | null {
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

/** Run the queued sync right now instead of waiting out the debounce. */
function flushNow(): void {
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer)
    flushTimer = null
  }
  void flush()
}

/** True only while the attached listeners still belong to the active signed-in account. */
function syncActive(): boolean {
  return attached && userId !== null && activeScope !== null && activeScope === currentScope()
}

/** Schedule the next automatic retry after a failed flush. */
function scheduleRetry(delayMs: number): void {
  if (retryTimer !== null) return
  retryTimer = window.setTimeout(() => {
    retryTimer = null
    void flush()
  }, delayMs)
}

/** Cancel any pending debounce or retry timer. */
function clearTimers(): void {
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer)
    flushTimer = null
  }
  if (retryTimer !== null) {
    window.clearTimeout(retryTimer)
    retryTimer = null
  }
}

async function flush(): Promise<void> {
  const client = supabase
  const uid = userId
  const session = sessionSeq
  if (!client || !uid || !syncActive()) return
  // The account changed before this flush started: drop the old account's queued work.
  if (userId !== uid || session !== sessionSeq || activeScope !== currentScope()) return
  // A flush is starting now, so any pending retry timer is redundant.
  if (retryTimer !== null) {
    window.clearTimeout(retryTimer)
    retryTimer = null
  }

  const trackIds = [...trackUpserts]
  const trackRemove = [...trackDeletes]
  const artistIds = [...artistUpserts]
  const artistRemove = [...artistDeletes]
  const playlistIds = [...playlistUpserts]
  const playlistRemove = [...playlistDeletes]
  trackUpserts.clear()
  trackDeletes.clear()
  artistUpserts.clear()
  artistDeletes.clear()
  playlistUpserts.clear()
  playlistDeletes.clear()

  let failed = false
  /**
   * Put a failed batch back in its queue. An id already queued in the opposite queue came from a
   * newer edit made while the request was in flight, so that newer edit wins and is left alone.
   */
  const requeue = (ids: string[], queue: Set<string>, opposite: Set<string>): void => {
    failed = true
    for (const id of ids) if (!opposite.has(id)) queue.add(id)
  }

  /** Stop immediately when the active account changed while a request was in flight. */
  const stillCurrent = (): boolean => userId === uid && session === sessionSeq && activeScope === currentScope()

  try {
    if (trackIds.length > 0) {
      const rows = trackIds.map((id) => buildTrackRow(id, uid)).filter((r): r is TrackRow => r !== null)
      if (rows.length > 0 && stillCurrent()) {
        const { error } = await client.from('user_tracks').upsert(rows, { onConflict: 'user_id,track_id' })
        if (error) {
          console.warn('[cloud] save tracks failed', error.message)
          requeue(trackIds, trackUpserts, trackDeletes)
        }
      }
    }
    if (trackRemove.length > 0 && stillCurrent()) {
      const { error } = await client.from('user_tracks').delete().eq('user_id', uid).in('track_id', trackRemove)
      if (error) {
        console.warn('[cloud] delete tracks failed', error.message)
        requeue(trackRemove, trackDeletes, trackUpserts)
      }
    }
    if (artistCloudAvailable && artistIds.length > 0) {
      const rows = artistIds.map((id) => buildArtistLikeRow(id, uid)).filter((r): r is ArtistLikeRow => r !== null)
      if (rows.length > 0 && stillCurrent()) {
        const { error } = await client.from('user_artist_likes').upsert(rows, { onConflict: 'user_id,artist_key' })
        if (error) {
          if (missingArtistTable(error)) artistCloudAvailable = false
          else {
            console.warn('[cloud] save artists failed', error.message)
            requeue(artistIds, artistUpserts, artistDeletes)
          }
        }
      }
    }
    if (artistCloudAvailable && artistRemove.length > 0 && stillCurrent()) {
      const { error } = await client.from('user_artist_likes').delete().eq('user_id', uid).in('artist_key', artistRemove)
      if (error) {
        if (missingArtistTable(error)) artistCloudAvailable = false
        else {
          console.warn('[cloud] delete artists failed', error.message)
          requeue(artistRemove, artistDeletes, artistUpserts)
        }
      }
    }
    if (playlistIds.length > 0) {
      const rows = playlistIds.map((id) => buildPlaylistRow(id, uid)).filter((r): r is PlaylistRow => r !== null)
      if (rows.length > 0 && stillCurrent()) {
        const { error } = await client.from('user_playlists').upsert(rows, { onConflict: 'user_id,playlist_id' })
        if (error) {
          console.warn('[cloud] save playlists failed', error.message)
          requeue(playlistIds, playlistUpserts, playlistDeletes)
        }
      }
    }
    if (playlistRemove.length > 0) {
      // Chunk the id list so a long-lived tombstone map can never build a query string too large to send.
      for (let i = 0; i < playlistRemove.length; i += 100) {
        if (!stillCurrent()) return
        const chunk = playlistRemove.slice(i, i + 100)
        const { error } = await client.from('user_playlists').delete().eq('user_id', uid).in('playlist_id', chunk)
        if (error) {
          console.warn('[cloud] delete playlists failed', error.message)
          requeue(chunk, playlistDeletes, playlistUpserts)
        }
        // Keep the local tombstones even after a successful delete: they are bounded, and they also
        // stop a cloud pull that started before the delete from restoring a stale row.
      }
    }
  } catch (err) {
    console.warn('[cloud] sync failed', err)
    // A thrown request fails every batch in this flush; keep all of them queued for the retry.
    requeue(trackIds, trackUpserts, trackDeletes)
    requeue(trackRemove, trackDeletes, trackUpserts)
    requeue(artistIds, artistUpserts, artistDeletes)
    requeue(artistRemove, artistDeletes, artistUpserts)
    requeue(playlistIds, playlistUpserts, playlistDeletes)
    requeue(playlistRemove, playlistDeletes, playlistUpserts)
  }

  // The account switched (or signed out) mid-flight: the queues were cleared by `stop()` and the
  // new account must not inherit this result.
  if (!stillCurrent()) return

  if (!failed) {
    retryAttempt = 0
    if (useCloudSyncStatus.getState().error) useCloudSyncStatus.setState({ error: false })
    // Edits that arrived while this flush was in flight are still queued; send them next.
    if (
      trackUpserts.size > 0 ||
      trackDeletes.size > 0 ||
      (artistCloudAvailable && (artistUpserts.size > 0 || artistDeletes.size > 0)) ||
      playlistUpserts.size > 0 ||
      playlistDeletes.size > 0
    ) {
      schedule()
    }
    return
  }

  retryAttempt += 1
  if (retryAttempt >= RETRY_NOTICE_AFTER) {
    useCloudSyncStatus.setState({ error: true, dismissed: false })
  }
  if (retryAttempt >= RETRY_MAX_ATTEMPTS) return
  const delay = Math.min(RETRY_BASE_MS * 2 ** (retryAttempt - 1), RETRY_MAX_MS)
  scheduleRetry(delay)
}

/** Queue every currently known track / like / playlist, e.g. right after a sign-in merge. */
function pushAll(): void {
  if (!syncActive()) return
  for (const track of useOnlineTracks.getState().tracks) trackUpserts.add(track.id)
  for (const id of Object.keys(useLikes.getState().likedAt)) trackUpserts.add(id)
  if (artistCloudAvailable) {
    for (const key of Object.keys(useArtistLikes.getState().liked)) artistUpserts.add(key)
  }
  for (const playlist of useUserPlaylists.getState().playlists) playlistUpserts.add(playlist.id)
  // Never queue an upsert for a playlist that already has a delete tombstone.
  const { deletedIds } = useUserPlaylists.getState()
  for (const id of Object.keys(deletedIds ?? {})) {
    playlistUpserts.delete(id)
    // Re-send deletions that a previous session never confirmed (e.g. the tab closed inside the
    // debounce window): the local tombstones outlive the reload, the cloud delete does not.
    playlistDeletes.add(id)
  }
  schedule()
}

/**
 * Push the entire local library right now and resolve once the round-trip has settled. Used by the
 * one-time first sign-in migration, which needs a confirmed push before it marks itself complete.
 * A no-op when there is no active session.
 */
export async function syncAllToCloud(): Promise<void> {
  if (!supabase || !userId || !syncActive()) return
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

/** JSON snapshot of a saved track, matching the `user_tracks` row shape used by Restore. */
function trackSnapshot(track: Track): Record<string, unknown> {
  const likedAt = useLikes.getState().likedAt[track.id]
  return {
    track_id: track.id,
    title: track.title,
    artist: track.artist,
    album_id: track.albumId ?? null,
    src: track.src,
    artwork: track.artwork ?? null,
    duration: track.duration ?? null,
    online: track.online === true,
    liked: likedAt !== undefined,
    liked_at: likedAt ?? null,
    added_at: track.addedAt ?? null,
  }
}

/** Snapshot of a liked/saved track with an explicit like state (for before/after log entries). */
function likedTrackSnapshot(id: string, likedAt: number | undefined): Record<string, unknown> {
  const track =
    useOnlineTracks.getState().tracks.find((t) => t.id === id) ?? useLibrary.getState().tracksById[id]
  const base = track
    ? trackSnapshot(track)
    : {
        track_id: id,
        title: '',
        artist: '',
        album_id: null,
        src: '',
        artwork: null,
        duration: null,
        online: false,
        added_at: null,
      }
  return { ...base, liked: likedAt !== undefined, liked_at: likedAt ?? null }
}

/** JSON snapshot of a playlist, matching the `user_playlists` row shape used by Restore. */
function playlistSnapshot(p: UserPlaylist): Record<string, unknown> {
  return {
    playlist_id: p.id,
    name: p.name,
    description: p.description ?? null,
    artwork: p.artwork ?? null,
    track_ids: p.trackIds,
    created_at: p.createdAt,
    updated_at: p.updatedAt,
  }
}

function auditEnabled(uid: string): boolean {
  return syncActive() && !suppressAudit && userId === uid
}

function diffTracks(prev: Track[], next: Track[]): void {
  if (!syncActive()) return
  if (prev === next) return
  const prevById = new Map(prev.map((t) => [t.id, t]))
  const nextIds = new Set(next.map((t) => t.id))
  let changed = false
  const uid = userId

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
      if (uid && auditEnabled(uid)) {
        void logActivity({
          userId: uid,
          action: before ? 'track.update' : 'track.add',
          entityType: 'track',
          entityId: track.id,
          previousData: before ? trackSnapshot(before) : null,
          newData: trackSnapshot(track),
        })
      }
    }
  }
  for (const track of prev) {
    if (nextIds.has(track.id)) continue
    // A removed track stays in the cloud only while it is still liked.
    if (useLikes.getState().likedAt[track.id] !== undefined) trackUpserts.add(track.id)
    else trackDeletes.add(track.id)
    changed = true
    if (uid && auditEnabled(uid)) {
      void logActivity({
        userId: uid,
        action: 'track.remove',
        entityType: 'track',
        entityId: track.id,
        previousData: trackSnapshot(track),
        newData: null,
      })
    }
  }
  if (changed) schedule()
}

function diffLikes(prev: Record<string, number>, next: Record<string, number>): void {
  if (!syncActive()) return
  if (prev === next) return
  const ids = new Set([...Object.keys(prev), ...Object.keys(next)])
  const uid = userId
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
    // Saving (liking) or unsaving a track is user-visible history too, including catalogue tracks
    // that are not in the online-tracks list. Logged as a track update so Restore is available.
    if (uid && auditEnabled(uid)) {
      void logActivity({
        userId: uid,
        action: 'track.update',
        entityType: 'track',
        entityId: id,
        previousData: likedTrackSnapshot(id, prev[id]),
        newData: likedTrackSnapshot(id, next[id]),
      })
    }
  }
  if (changed) schedule()
}

function diffArtistLikes(
  prev: Record<string, { name: string; at: number }>,
  next: Record<string, { name: string; at: number }>,
): void {
  if (!syncActive() || !artistCloudAvailable) return
  if (prev === next) return
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)])
  let changed = false
  for (const key of keys) {
    const before = prev[key]
    const after = next[key]
    if (before?.at === after?.at && before?.name === after?.name) continue
    changed = true
    if (!after) {
      artistUpserts.delete(key)
      artistDeletes.add(key)
    } else {
      artistUpserts.add(key)
      artistDeletes.delete(key)
    }
  }
  if (changed) schedule()
}

function diffPlaylists(prev: UserPlaylist[], next: UserPlaylist[]): void {
  if (!syncActive()) return
  if (prev === next) return
  const prevById = new Map(prev.map((p) => [p.id, p]))
  const nextIds = new Set(next.map((p) => p.id))
  let changed = false
  const uid = userId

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
      if (uid && auditEnabled(uid)) {
        void logActivity({
          userId: uid,
          action: before ? 'playlist.update' : 'playlist.add',
          entityType: 'playlist',
          entityId: playlist.id,
          previousData: before ? playlistSnapshot(before) : null,
          newData: playlistSnapshot(playlist),
        })
      }
    }
  }
  let removed = false
  for (const playlist of prev) {
    if (nextIds.has(playlist.id)) continue
    // Drop any still-queued upsert for this id so the delete always wins in the same flush.
    playlistUpserts.delete(playlist.id)
    playlistDeletes.add(playlist.id)
    removed = true
    changed = true
    if (uid && auditEnabled(uid)) {
      void logActivity({
        userId: uid,
        action: 'playlist.remove',
        entityType: 'playlist',
        entityId: playlist.id,
        previousData: playlistSnapshot(playlist),
        newData: null,
      })
    }
  }
  // A playlist deletion goes to Supabase right away instead of waiting out the debounce, so a
  // quick reload right after deleting can never find the row still in the cloud.
  if (removed && userId) flushNow()
  else if (changed) schedule()
}

// ---------------------------------------------------------------------------
// Pull + merge
// ---------------------------------------------------------------------------

function mergeTracks(rows: TrackRow[]): void {
  const likes: Record<string, number> = {}
  const portable: Track[] = []
  for (const row of rows) {
    if (row.liked && typeof row.liked_at === 'number') likes[row.track_id] = row.liked_at
    // Only a track whose audio is a safe remote URL can be restored from the cloud. Direct-link
    // rows (`web-…`) pass this check, so they survive a cloud round-trip like any other track.
    if (row.online && typeof row.track_id === 'string' && row.track_id.length > 0 && isSafeOnlineUrl(row.src)) {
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
  // Union cloud rows with local ones: no duplicates, and a custom cloud cover is kept.
  if (portable.length > 0) useOnlineTracks.getState().mergeFromCloud(portable)
}

function mergeArtistLikes(rows: ArtistLikeRow[]): void {
  const incoming: Record<string, { name: string; at: number }> = {}
  for (const row of rows) {
    if (typeof row.artist_key !== 'string' || !row.artist_key) continue
    if (typeof row.name !== 'string' || !row.name.trim()) continue
    if (typeof row.liked_at !== 'number' || !Number.isFinite(row.liked_at)) continue
    incoming[row.artist_key] = { name: row.name, at: row.liked_at }
  }
  if (Object.keys(incoming).length > 0) useArtistLikes.getState().merge(incoming)
}

function mergePlaylists(rows: PlaylistRow[]): void {
  const playlists: UserPlaylist[] = rows.map((row) => {
    // A missing timestamp must never default to "now": that would make a stale row look newer than
    // a local delete tombstone and let the deleted playlist reappear. Fall back to the creation
    // time, then to 0, so any tombstone still blocks it.
    const updatedAt = Number(row.updated_at)
    const createdAt = Number(row.created_at)
    const safeUpdatedAt = Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0
    const safeCreatedAt = Number.isFinite(createdAt) && createdAt > 0 ? createdAt : safeUpdatedAt
    return {
      id: row.playlist_id,
      name: row.name,
      description: row.description ?? undefined,
      artwork: row.artwork ?? undefined,
      trackIds: Array.isArray(row.track_ids) ? row.track_ids : [],
      createdAt: safeCreatedAt,
      updatedAt: safeUpdatedAt,
    }
  })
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
  storeUnsubs.push(useArtistLikes.subscribe((s, p) => diffArtistLikes(p.liked, s.liked)))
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
  activeScope = null
  sessionSeq++
  detachListeners()
  // Drop every queued mutation so work from the previous account can never be sent for the next.
  trackUpserts.clear()
  trackDeletes.clear()
  artistUpserts.clear()
  artistDeletes.clear()
  artistCloudAvailable = true
  playlistUpserts.clear()
  playlistDeletes.clear()
  clearTimers()
  retryAttempt = 0
  if (useCloudSyncStatus.getState().error) useCloudSyncStatus.setState({ error: false })
}

async function begin(uid: string): Promise<void> {
  // A direct account switch must clear the previous session first.
  if (attached || userId !== null) stop()
  userId = uid
  activeScope = currentScope()
  if (activeScope !== uid) {
    // The local data scope has not switched to this account yet: never mix the two.
    userId = null
    activeScope = null
    return
  }
  const session = sessionSeq
  attachListeners()
  try {
    const client = supabase
    if (!client) return
    artistCloudAvailable = true
    const [tracksRes, playlistsRes, artistsRes] = await Promise.all([
      client.from('user_tracks').select('*').eq('user_id', uid),
      client.from('user_playlists').select('*').eq('user_id', uid),
      client.from('user_artist_likes').select('*').eq('user_id', uid),
    ])
    // Signed out, switched account, or paused while the request was in flight.
    if (userId !== uid || session !== sessionSeq || activeScope !== currentScope()) return
    // Pulled rows are not user edits: keep them out of the change history.
    suppressAudit = true
    try {
      if (tracksRes.error) console.warn('[cloud] load tracks failed', tracksRes.error.message)
      else mergeTracks((tracksRes.data ?? []) as TrackRow[])
      if (playlistsRes.error) console.warn('[cloud] load playlists failed', playlistsRes.error.message)
      else mergePlaylists((playlistsRes.data ?? []) as PlaylistRow[])
      if (artistsRes.error) {
        if (missingArtistTable(artistsRes.error)) artistCloudAvailable = false
        else console.warn('[cloud] load artists failed', artistsRes.error.message)
      } else mergeArtistLikes((artistsRes.data ?? []) as ArtistLikeRow[])
    } finally {
      suppressAudit = false
    }
  } catch (err) {
    console.warn('[cloud] pull failed', err)
  }
  if (userId === uid && session === sessionSeq && activeScope === currentScope()) pushAll()
}

/**
 * Start cloud sync: react to sign-in / sign-out and, while a session exists, keep the local
 * library and the cloud in step. A no-op when Supabase is not configured. Call once at startup.
 */
export function startCloudSync(): void {
  if (started || !supabase) return
  started = true
  // Stop syncing the moment the account scope changes, before any store reload can queue work.
  onScopeChange(() => stop())
  authUnsub = useAuth.subscribe((s, prev) => {
    if (s.userId === prev.userId) return
    if (prev.userId) stop()
    if (s.userId) void begin(s.userId)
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
