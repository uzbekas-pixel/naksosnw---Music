import { create } from 'zustand'
import { onScopeChange, readScopedRaw, writeScopedRaw } from '@/lib/accountScope'
import { canPublishGlobally } from '@/lib/adminAccess'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { defaultCover, isGeneratedCover } from '@/services/defaultCovers'
import { useLibrary } from '@/store/library'
import { useLikes } from '@/store/likes'
import { usePlayer } from '@/store/player'
import { useUserPlaylists } from '@/store/userPlaylists'
import type { Track } from '@/data/types'

export interface OnlineMetadataPatch {
  title?: string
  artist?: string
  /** An uploaded/edited cover; `null` reverts to the generated cover. */
  coverBlob?: Blob | File | null
}

/**
 * Tracks discovered from public metadata APIs (Deezer previews). They are streamed from a remote
 * URL rather than stored as a file, so they live in localStorage instead of IndexedDB, and they are
 * published into the library exactly like imported files. A fresh visitor starts with no tracks;
 * only tracks the user saves or has in their cloud account appear here.
 */

const STORAGE_KEY = 'monolith:online-tracks-v1'

/**
 * Provider stream URLs that stay valid across sessions: the Deezer preview CDN and the Audius
 * content-node stream. Anything else (a raw `googlevideo`/Piped/Invidious download URL) is
 * IP-locked and time-limited, so a cached one is dead by the next visit. YouTube tracks are exempt:
 * their URL is re-resolved at play time.
 */
const STABLE_SRC = [
  /^https:\/\/[^/]*\.dzcdn\.net\//,
  /^https:\/\/[^/]+\/v1\/tracks\/[\w-]+\/stream/,
]

/**
 * True for a well-formed http(s) URL. Saved tracks and cloud rows only ever hold remote audio
 * over http(s); other schemes (`javascript:`, `data:`, `blob:` …) and unparsable strings are
 * rejected so an edited storage entry can never become a stored script URL.
 */
export function isSafeOnlineUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (!/^https?:\/\//i.test(value)) return false
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.length > 0
  } catch {
    return false
  }
}

/** The id prefix given to a pasted direct audio link (see `services/discovery.ts`). */
const DIRECT_LINK_PREFIX = 'web-'

let started = false

/** The video id behind a `yt-<id>` track, or null for the other providers. */
function youtubeId(id: string): string | null {
  const match = /^yt-([\w-]{11})$/.exec(id)
  return match ? match[1] : null
}

/**
 * Every online track is given the built-in generated cover — its provider thumbnail is discarded.
 * External artwork (a YouTube `i.ytimg.com` frame, a Deezer / Audius image) is deliberately never
 * fetched, so a card cannot 403, letterbox a cropped 16:9 frame, or depend on a remote host. The
 * stored value is a theme-agnostic marker re-tinted at render time (see `services/defaultCovers.ts`).
 * Applied on every read and add, so a previously saved remote thumbnail is repaired on next launch.
 */
function withCover(track: Track): Track {
  // Keep any existing real cover (custom upload, catalogue album cover, library artwork); only
  // replace missing or generated artwork. A broken remote image falls back in Artwork.
  if (typeof track.artwork === 'string' && track.artwork.trim() && !isGeneratedCover(track.artwork)) {
    return track
  }
  return { ...track, artwork: defaultCover(track.id) }
}

/**
 * Drop or repair the persisted list so no dead track survives a reload. A YouTube track keeps its
 * row no matter what its stored `src` is: the stream URL is re-resolved at play time (see
 * `resolveStreamSrc`), so it still plays on a static deploy where the local backend is absent. A
 * saved direct audio link (`web-…`) is kept when its `src` is a valid http(s) URL: the link is
 * stable, so it still plays after a reload. Any other `online` track whose `src` is not a
 * known-stable endpoint is removed.
 */
function sanitize(tracks: Track[]): Track[] {
  const out: Track[] = []
  for (const track of tracks) {
    if (track.online && !youtubeId(track.id)) {
      const directLink = typeof track.id === 'string' && track.id.startsWith(DIRECT_LINK_PREFIX)
      if (directLink) {
        if (!isSafeOnlineUrl(track.src)) continue
      } else if (!STABLE_SRC.some((re) => re.test(track.src))) {
        continue
      }
    }
    out.push(track)
  }
  return out.map(withCover)
}

/** Read the persisted list for the active account; bad JSON or blocked storage gives an empty list. */
function read(): Track[] {
  try {
    const raw = readScopedRaw(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return sanitize(
      parsed.filter(
        (t): t is Track =>
          Boolean(t && typeof t === 'object') &&
          typeof (t as Track).id === 'string' &&
          typeof (t as Track).title === 'string' &&
          typeof (t as Track).src === 'string' &&
          (t as Track).id.length > 0 &&
          (t as Track).title.length > 0 &&
          (t as Track).src.length > 0,
      ),
    )
  } catch {
    return []
  }
}

/** Persist the list under the active account; a quota failure never breaks playback or the UI. */
function write(tracks: Track[]): void {
  writeScopedRaw(STORAGE_KEY, JSON.stringify(tracks))
}

function publish(tracks: Track[]): void {
  useLibrary.getState().setOnlineTracks(tracks)
}

/** Push an edited track into the player so the UI (and the lock screen) reflect it right away. */
function syncPlayingTrack(track: Track): void {
  const { queue, current } = usePlayer.getState()
  const inQueue = queue.some((t) => t.id === track.id)
  if (current?.id !== track.id && !inQueue) return
  usePlayer.setState({
    current: current?.id === track.id ? track : current,
    queue: inQueue ? queue.map((t) => (t.id === track.id ? track : t)) : queue,
  })
}

interface OnlineTracksState {
  tracks: Track[]
  /** Load the stored list. A fresh visitor keeps an empty list until they save tracks. */
  init: () => Promise<void>
  /** Merge tracks, skipping ids already present. Returns how many were actually new. */
  add: (tracks: Track[]) => number
  /**
   * Union cloud rows into the saved list without losing local data. A track already saved here
   * keeps its fields, but adopts a custom cover from the cloud row when it has none.
   */
  mergeFromCloud: (tracks: Track[]) => void
  remove: (id: string) => void
  /** Edit the title / artist / artwork of a discovered track, persisted to localStorage. */
  updateMetadata: (id: string, patch: OnlineMetadataPatch) => Promise<void>
}

export const useOnlineTracks = create<OnlineTracksState>((set, get) => ({
  tracks: [],

  init: async () => {
    if (started) return
    started = true

    const stored = read()
    if (stored.length === 0) return

    // Merge with tracks that cloud sync may have restored while this ran, so neither set is lost.
    const known = new Set(get().tracks.map((t) => t.id))
    const merged = [...get().tracks, ...stored.filter((t) => !known.has(t.id))]
    set({ tracks: merged })
    // Persist the sanitized list so repairs (re-pointed / dropped URLs) survive reloads.
    write(merged)
    publish(merged)
  },

  add: (incoming) => {
    const current = get().tracks
    const known = new Set(current.map((t) => t.id))
    const fresh: Track[] = []
    for (const track of incoming) {
      if (known.has(track.id)) continue
      known.add(track.id)
      fresh.push(withCover(track))
    }
    if (fresh.length === 0) return 0

    // No size ceiling: every entry here is a track the user explicitly saved, so none is ever
    // silently evicted. (Search/preview caches live elsewhere and keep their own limits.)
    const next = [...current, ...fresh]
    set({ tracks: next })
    write(next)
    publish(next)
    return fresh.length
  },

  mergeFromCloud: (incoming) => {
    const current = get().tracks
    const known = new Set(current.map((t) => t.id))
    const fresh: Track[] = []
    let changed = false
    const next = current.map((track) => {
      const cloud = incoming.find((t) => t.id === track.id)
      if (!cloud) return track
      const cloudCustom = typeof cloud.artwork === 'string' && cloud.artwork.startsWith('data:image/')
      const localCustom = typeof track.artwork === 'string' && track.artwork.startsWith('data:image/')
      if (cloudCustom && !localCustom) {
        changed = true
        return { ...track, artwork: cloud.artwork }
      }
      return track
    })
    for (const raw of incoming) {
      if (known.has(raw.id)) continue
      known.add(raw.id)
      fresh.push(withCover(raw))
    }
    if (!changed && fresh.length === 0) return
    // Keep every cloud-merged row: saved music must never be truncated.
    const merged = [...next, ...fresh]
    set({ tracks: merged })
    write(merged)
    publish(merged)
  },

  remove: (id) => {
    const next = get().tracks.filter((t) => t.id !== id)
    set({ tracks: next })
    write(next)
    publish(next)

    // Don't leave dangling references behind.
    const likes = useLikes.getState()
    if (id in likes.likedAt) likes.toggle(id)
    const playlists = useUserPlaylists.getState()
    for (const p of playlists.playlists) {
      if (p.trackIds.includes(id)) playlists.removeTrack(p.id, id)
    }
  },

  updateMetadata: async (id, patch) => {
    // Admin-only: refuse track metadata / cover edits from non-admin callers.
    if (!canPublishGlobally()) return
    const track = get().tracks.find((t) => t.id === id)
    if (!track) return

    // An uploaded cover becomes an inline data URL (discovered tracks live in localStorage); an
    // explicit `null` reverts to the generated cover.
    let artwork: string | null | undefined
    const requested = patch.coverBlob
    if (requested === null) {
      artwork = null
    } else if (requested) {
      const resized = await resizeCoverImage(requested, 600)
      artwork = resized ? await blobToDataUrl(resized) : undefined
    }

    const next = get().tracks.map((t) =>
      t.id === id
        ? {
            ...t,
            title: patch.title?.trim() || t.title,
            artist: patch.artist === undefined ? t.artist : patch.artist.trim() || t.artist,
            artwork: artwork === undefined ? t.artwork : (artwork ?? undefined),
          }
        : t,
    )
    set({ tracks: next })
    write(next)
    publish(next)

    // Re-publishing replaced the track object, so hand the fresh one to the player to refresh
    // the Media Session artwork without interrupting playback.
    const updated = useLibrary.getState().tracksById[id]
    if (updated) syncPlayingTrack(updated)
  },
}))

// Account switch: drop the in-memory list immediately and load only the new account's saved tracks.
onScopeChange(() => {
  const stored = read()
  useOnlineTracks.setState({ tracks: stored })
  publish(stored)
})
