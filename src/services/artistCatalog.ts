import type { Track } from '@/data/types'
import { artistKey } from '@/lib/artists'
import { canPublishGlobally } from '@/lib/adminAccess'
import { deleteArtistOverride, pushArtistOverride } from '@/services/artistOverrides'
import { clearArtistSeedCache } from '@/services/artistSeed'
import { formatOverrideError, publishArtistCatalogEntry } from '@/services/globalOverrides'
import { clearOnlineCache } from '@/services/onlineCache'
import { clearSimilarArtistCache } from '@/services/similarArtists'
import { isNonArtistName } from '@/services/trackMetadata'
import { useArtistCatalog, trackCreditsArtistKey, type ArtistCatalogEntry } from '@/store/artistCatalog'
import { useArtistImages } from '@/store/artistImages'
import { useArtistOverrides, type ArtistOverride } from '@/store/artistOverrides'
import { useHistory } from '@/store/history'
import { useLibrary } from '@/store/library'
import { useLikes } from '@/store/likes'
import { usePlayer } from '@/store/player'
import { useUserPlaylists } from '@/store/userPlaylists'

export interface AdminArtistTrackInput {
  id: string
  title: string
  src: string
  artwork?: string
  duration?: number
}

export interface CreateAdminArtistInput {
  name: string
  imageUrl?: string
  bio?: string
  tracks: AdminArtistTrackInput[]
  /** True for a verified cloud admin: writes are published for every user. */
  publish: boolean
}

/** Unique id for a track created from the Admin Panel. */
export function newCatalogTrackId(): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  return `admin-${uuid}`
}

function clearArtistCaches(name: string): void {
  clearOnlineCache()
  clearSimilarArtistCache()
  clearArtistSeedCache()
  useArtistImages.getState().clear(name)
}

/** Remove the artist's tracks in the current device's queue, likes, playlists and history. */
function purgeLocalReferences(name: string, key: string): void {
  // Player: stop a deleted track if it is the current one; otherwise squeeze them out of the queue.
  const player = usePlayer.getState()
  const currentHidden = Boolean(player.current && trackCreditsArtistKey(player.current.artist, key))
  if (currentHidden) {
    player.pause()
    usePlayer.setState({
      current: null,
      queue: [],
      order: [],
      pos: -1,
      context: null,
      status: 'idle',
      loading: false,
      error: null,
      fatal: false,
      offlinePaused: false,
    })
  } else if (player.queue.some((track) => trackCreditsArtistKey(track.artist, key))) {
    const indexMap = new Map<number, number>()
    const queue: Track[] = []
    player.queue.forEach((track, index) => {
      if (trackCreditsArtistKey(track.artist, key)) return
      indexMap.set(index, queue.length)
      queue.push(track)
    })
    const activeOld = player.order[player.pos]
    const order = player.order.filter((index) => indexMap.has(index)).map((index) => indexMap.get(index)!)
    const newPos = indexMap.has(activeOld) ? order.indexOf(indexMap.get(activeOld)!) : 0
    usePlayer.setState({ queue, order, pos: Math.max(0, newPos) })
  }

  // Collect every known track id credited to this artist, plus queue-only rows.
  const hiddenIds = new Set<string>()
  for (const track of [
    ...useLibrary.getState().tracks,
    ...useLibrary.getState().localTracks,
    ...useLibrary.getState().onlineTracks,
    ...useLibrary.getState().remoteTracks,
    ...player.queue,
  ]) {
    if (trackCreditsArtistKey(track.artist, key)) hiddenIds.add(track.id)
  }
  if (hiddenIds.size === 0) return

  // Likes.
  const likes = useLikes.getState().likedAt
  let likesChanged = false
  const nextLikes = { ...likes }
  for (const id of hiddenIds) {
    if (id in nextLikes) {
      delete nextLikes[id]
      likesChanged = true
    }
  }
  if (likesChanged) useLikes.setState({ likedAt: nextLikes })

  // User playlists.
  for (const playlist of useUserPlaylists.getState().playlists) {
    for (const id of hiddenIds) {
      if (playlist.trackIds.includes(id)) useUserPlaylists.getState().removeTrack(playlist.id, id)
    }
  }

  // Listening history entries so Recently played never points at a deleted artist.
  const history = useHistory.getState().entries
  const keptHistory = history.filter((entry) => !trackCreditsArtistKey(entry.track.artist, key))
  if (keptHistory.length !== history.length) useHistory.setState({ entries: keptHistory })

  void name
}

/**
 * Globally delete an artist: hide every track credited to them, remove custom tracks, clear the
 * artist override, and invalidate local caches/player references. Verified cloud admins publish
 * both rows so every user receives the deletion; local mode performs the same change on-device.
 */
export async function deleteAdminArtist(artistName: string, publish: boolean): Promise<void> {
  const name = artistName.replace(/\s+/g, ' ').trim()
  const key = artistKey(name)
  if (!key) throw new Error('Invalid artist name')
  if (publish && !canPublishGlobally()) throw new Error('Admin access required')

  const now = Date.now()
  const entry: ArtistCatalogEntry = { tracks: [], deleted: true, updatedAt: now }

  if (publish) {
    // Publish the tombstone first: it is the core global deletion. The name/photo row cleanup is
    // best-effort so a transient failure there can never leave the artist visible.
    await publishArtistCatalogEntry(key, entry)
    useArtistCatalog.getState().setCloudEntry(key, entry)
    try {
      await deleteArtistOverride(key)
      useArtistOverrides.getState().setCloudOverride(key, null)
    } catch (err) {
      console.warn('[admin] artist deleted, override cleanup failed', err)
    }
  } else {
    useArtistOverrides.getState().setLocalOverride(key, null)
    useArtistCatalog.getState().setLocalEntry(key, entry)
  }

  purgeLocalReferences(name, key)
  clearArtistCaches(name)
  useLibrary.getState().refreshTracks()
}

/**
 * Create (or extend) an artist globally: save name/photo in the shared artist override and append
 * the new tracks to the catalog row. The library and all artist lists read both stores, so the
 * artist appears for every user once the rows are published.
 */
export async function createAdminArtist(input: CreateAdminArtistInput): Promise<void> {
  const name = input.name.replace(/\s+/g, ' ').trim()
  if (!name || isNonArtistName(name)) throw new Error('Invalid artist name')
  const key = artistKey(name)
  if (!key) throw new Error('Invalid artist name')
  if (input.publish && !canPublishGlobally()) throw new Error('Admin access required')
  if (input.tracks.length === 0) throw new Error('At least one track is required')

  const now = Date.now()
  const catalogState = useArtistCatalog.getState()
  const existing = catalogState.entries[key]
  const existingTracks = existing && !existing.deleted ? existing.tracks : []
  const incoming: Track[] = input.tracks.map((track) => ({
    id: track.id || newCatalogTrackId(),
    title: track.title.trim(),
    artist: name,
    src: track.src.trim(),
    artwork: track.artwork?.trim() || undefined,
    duration: track.duration && track.duration > 0 ? track.duration : undefined,
    online: true,
    addedAt: now,
  }))
  const nextEntry: ArtistCatalogEntry = {
    tracks: [...existingTracks, ...incoming],
    deleted: false,
    updatedAt: now,
  }

  const override: ArtistOverride = { displayName: name, updatedAt: now }
  if (input.imageUrl?.trim()) override.imageUrl = input.imageUrl.trim()
  if (input.bio?.trim()) override.bio = input.bio.trim()

  if (input.publish) {
    await publishArtistCatalogEntry(key, nextEntry)
    await pushArtistOverride(key, override)
    useArtistCatalog.getState().setCloudEntry(key, nextEntry)
    useArtistOverrides.getState().setCloudOverride(key, override)
  } else {
    useArtistCatalog.getState().setLocalEntry(key, nextEntry)
    useArtistOverrides.getState().setLocalOverride(key, override)
  }

  clearArtistCaches(name)
  useLibrary.getState().refreshTracks()
}

/** Human-readable admin error text (shared with the dialogs). */
export function formatArtistCatalogError(err: unknown): string {
  return formatOverrideError(err)
}
