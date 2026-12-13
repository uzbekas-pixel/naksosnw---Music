import { create } from 'zustand'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { defaultCover } from '@/services/defaultCovers'
import { chartTracks } from '@/services/discovery'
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
 * published into the library exactly like imported files. On first run the list is seeded with the
 * global chart, so the app is never stuck with an empty library.
 */

const STORAGE_KEY = 'monolith:online-tracks-v1'
/** Upper bound on the stored list; the oldest additions are dropped past this. */
const CACHE_LIMIT = 300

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
  return { ...track, artwork: defaultCover(track.id) }
}

/**
 * Drop or repair the persisted list so no dead track survives a reload. A YouTube track keeps its
 * row no matter what its stored `src` is: the stream URL is re-resolved at play time (see
 * `resolveStreamSrc`), so it still plays on a static deploy where the local backend is absent. Any
 * other `online` track whose `src` is not a known-stable endpoint is removed.
 */
function sanitize(tracks: Track[]): Track[] {
  const out: Track[] = []
  for (const track of tracks) {
    if (track.online && !youtubeId(track.id) && !STABLE_SRC.some((re) => re.test(track.src))) continue
    out.push(track)
  }
  return out.map(withCover)
}

/** Read the persisted list; corrupt JSON or a disabled store degrades to an empty library. */
function read(): Track[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return sanitize(parsed.filter((t): t is Track => Boolean(t && t.id && t.title && t.src)))
  } catch {
    return []
  }
}

/** Persist the list; a quota failure must never break playback or the rest of the UI. */
function write(tracks: Track[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tracks))
  } catch {
    /* out of quota / private mode: keep the in-memory list, just don't persist */
  }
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
  /**
   * Load the stored list, or seed the global chart on a first run. An optional `signal` cancels the
   * chart fetch when the shell unmounts, so the seed request never outlives the UI that asked for it.
   */
  init: (signal?: AbortSignal) => Promise<void>
  /** Merge tracks, skipping ids already present. Returns how many were actually new. */
  add: (tracks: Track[]) => number
  remove: (id: string) => void
  /** Edit the title / artist / artwork of a discovered track, persisted to localStorage. */
  updateMetadata: (id: string, patch: OnlineMetadataPatch) => Promise<void>
}

export const useOnlineTracks = create<OnlineTracksState>((set, get) => ({
  tracks: [],

  init: async (signal) => {
    if (started) return
    started = true

    const stored = read()
    if (stored.length > 0) {
      set({ tracks: stored })
      // Persist the sanitized list so the repairs (re-pointed / dropped URLs) survive reloads.
      write(stored)
      publish(stored)
      return
    }

    // First run: populate from the chart so there is fresh music to play right away. A failure
    // (offline) simply leaves the library to the demo / imported tracks.
    const chart = await chartTracks(undefined, signal)
    if (signal?.aborted || chart.length === 0) return
    // Merge rather than replace: a cloud sync may have restored saved tracks from the account
    // while the chart was in flight, and those must survive (skip ids already present).
    const known = new Set(get().tracks.map((t) => t.id))
    const seed = [...get().tracks, ...chart.filter((t) => !known.has(t.id))]
    set({ tracks: seed })
    write(seed)
    publish(seed)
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

    const next = [...current, ...fresh]
    const capped = next.length > CACHE_LIMIT ? next.slice(next.length - CACHE_LIMIT) : next
    set({ tracks: capped })
    write(capped)
    publish(capped)
    return fresh.length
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
