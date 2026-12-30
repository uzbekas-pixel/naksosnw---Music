import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Track } from '@/data/types'
import { artistKey, parseArtists } from '@/lib/artists'

/**
 * Global admin-managed artist catalogue layer, keyed by `artistKey(name)`.
 *
 * - `tracks`: admin-created tracks that are merged into the app-wide library.
 * - `deleted`: a global tombstone that hides the artist and every track credited to it.
 *
 * Shared rows live in Supabase (`artist_catalog`) and are pulled into `cloud`; the Admin Panel on
 * a device without cloud writes can still use `local`. `entries` is the merged view every view
 * reads. Name / photo / bio still live in `useArtistOverrides`.
 */
export interface ArtistCatalogEntry {
  tracks: Track[]
  deleted?: boolean
  updatedAt?: number
}

type Entries = Record<string, ArtistCatalogEntry>

interface ArtistCatalogState {
  cloud: Entries
  local: Entries
  entries: Entries
  setCloud: (all: Entries) => void
  setCloudEntry: (key: string, entry: ArtistCatalogEntry | null) => void
  setLocalEntry: (key: string, entry: ArtistCatalogEntry | null) => void
}

const STORAGE_KEY = 'monolith:artist-catalog'

function merge(cloud: Entries, local: Entries): Entries {
  const out: Entries = { ...cloud }
  for (const [key, value] of Object.entries(local)) out[key] = { ...cloud[key], ...value, tracks: value.tracks ?? cloud[key]?.tracks ?? [] }
  return out
}

function cleanEntry(entry: ArtistCatalogEntry | null): ArtistCatalogEntry | null {
  if (!entry) return null
  const tracks = Array.isArray(entry.tracks) ? entry.tracks : []
  if (!entry.deleted && tracks.length === 0) return null
  return {
    tracks: entry.deleted ? [] : tracks,
    deleted: Boolean(entry.deleted),
    updatedAt: entry.updatedAt ?? Date.now(),
  }
}

function withEntry(all: Entries, key: string, entry: ArtistCatalogEntry | null): Entries {
  const next = { ...all }
  const cleaned = cleanEntry(entry)
  if (!cleaned) delete next[key]
  else next[key] = cleaned
  return next
}

export const useArtistCatalog = create<ArtistCatalogState>()(
  persist(
    (set) => ({
      cloud: {},
      local: {},
      entries: {},

      setCloud: (cloud) => set((s) => ({ cloud, entries: merge(cloud, s.local) })),

      setCloudEntry: (key, entry) =>
        set((s) => {
          const cloud = withEntry(s.cloud, key, entry)
          const local = withEntry(s.local, key, null)
          return { cloud, local, entries: merge(cloud, local) }
        }),

      setLocalEntry: (key, entry) =>
        set((s) => {
          const local = withEntry(s.local, key, entry)
          return { local, entries: merge(s.cloud, local) }
        }),
    }),
    {
      name: STORAGE_KEY,
      partialize: (s) => ({ cloud: s.cloud, local: s.local }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as { cloud?: Entries; local?: Entries }
        const cloud = p.cloud ?? {}
        const local = p.local ?? {}
        return { ...current, cloud, local, entries: merge(cloud, local) }
      },
    },
  ),
)

/** True when any credited artist on this track has been globally deleted. */
export function isTrackArtistDeleted(artist: string, entries: Entries = useArtistCatalog.getState().entries): boolean {
  if (!artist) return false
  const direct = artistKey(artist)
  if (direct && entries[direct]?.deleted) return true
  for (const name of parseArtists(artist)) {
    const key = artistKey(name)
    if (key && entries[key]?.deleted) return true
  }
  return false
}

/** Tracks created by admins, excluding artists that were globally deleted. */
export function catalogTracks(entries: Entries = useArtistCatalog.getState().entries): Track[] {
  const out: Track[] = []
  for (const entry of Object.values(entries)) {
    if (entry.deleted) continue
    for (const track of entry.tracks ?? []) out.push(track)
  }
  return out
}

/** True when a track credit belongs to the given canonical artist key. */
export function trackCreditsArtistKey(artist: string, key: string): boolean {
  if (!artist || !key) return false
  if (artistKey(artist) === key) return true
  return parseArtists(artist).some((name) => artistKey(name) === key)
}

