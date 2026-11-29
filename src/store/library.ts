import { useMemo } from 'react'
import { create } from 'zustand'
import { applyOverride, onOverridesChange } from '@/services/trackOverrides'
import { DEMO_TRACKS } from '@/data/demoTracks'
import type { Album, Library, Playlist, Track } from '@/data/types'

const LIBRARY_URL: string = import.meta.env.VITE_LIBRARY_URL ?? '/library.json'

type LoadStatus = 'idle' | 'loading' | 'ready' | 'error'

interface LibraryState {
  status: LoadStatus
  tracks: Track[] // [6] imported tracks first, then library.json tracks
  remoteTracks: Track[] // [6] from library.json
  localTracks: Track[] // [6] imported on this device
  albums: Album[]
  playlists: Playlist[]
  tracksById: Record<string, Track>
  albumsById: Record<string, Album>
  playlistsById: Record<string, Playlist>
  searchIndex: Record<string, string>
  query: string

  load: () => Promise<void>
  setLocalTracks: (tracks: Track[]) => void // [6]
  refreshTracks: () => void
  setQuery: (q: string) => void
  getAlbumTracks: (albumId: string) => Track[]
  getPlaylistTracks: (playlistId: string) => Track[]
}

// Case/diacritic-insensitive; also unifies Uzbek apostrophes (o', o‘, oʻ, o’ -> o).
const APOSTROPHES = /[ʻʼ'’‘`´]/g
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(APOSTROPHES, '')
    .toLowerCase()
    .trim()
}

function parseLibrary(raw: unknown): Library {
  const r = raw as Partial<Library> | null
  if (!r || r.version !== 2 || !Array.isArray(r.tracks)) {
    throw new Error('Unsupported library format (expected version 2)')
  }
  const tracks = r.tracks
    .filter((t) => t && t.id && t.title && t.src)
    .map((t) => ({ ...t, artist: t.artist ?? 'Unknown artist' }))
  return {
    version: 2,
    tracks,
    albums: Array.isArray(r.albums) ? r.albums : [],
    playlists: Array.isArray(r.playlists) ? r.playlists : [],
  }
}

// [6] One place that merges imported + library.json tracks and rebuilds the lookup tables.
function derive(local: Track[], remote: Track[], albumsById: Record<string, Album>) {
  // Nothing imported and nothing from library.json: fall back to the built-in demo tracks so
  // the library — and the home hero card with it — is never empty on a fresh install.
  const source = local.length === 0 && remote.length === 0 ? DEMO_TRACKS : remote
  const tracks = [...local, ...source.map(applyOverride)]
  const tracksById: Record<string, Track> = {}
  const searchIndex: Record<string, string> = {}
  for (const t of tracks) {
    tracksById[t.id] = t
    const album = t.albumId ? (albumsById[t.albumId]?.title ?? '') : ''
    searchIndex[t.id] = normalize(`${t.title} ${t.artist} ${album}`)
  }
  return { tracks, tracksById, searchIndex }
}

export const useLibrary = create<LibraryState>((set, get) => ({
  status: 'idle',
  tracks: [],
  remoteTracks: [],
  localTracks: [],
  albums: [],
  playlists: [],
  tracksById: {},
  albumsById: {},
  playlistsById: {},
  searchIndex: {},
  query: '',

  load: async () => {
    const { status } = get()
    if (status === 'loading' || status === 'ready') return
    set({ status: 'loading' })
    try {
      const res = await fetch(LIBRARY_URL, { cache: 'no-cache' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const lib = parseLibrary(await res.json())

      const albumsById: Record<string, Album> = {}
      for (const a of lib.albums) albumsById[a.id] = a
      const playlistsById: Record<string, Playlist> = {}
      for (const p of lib.playlists) playlistsById[p.id] = p

      set((s) => ({
        status: 'ready',
        remoteTracks: lib.tracks,
        albums: lib.albums,
        playlists: lib.playlists,
        albumsById,
        playlistsById,
        ...derive(s.localTracks, lib.tracks, albumsById), // [6]
      }))
    } catch (e) {
      console.error('[library] failed to load', e)
      // [6] Imported tracks keep the app usable even if library.json is unreachable.
      set((s) => ({ status: s.localTracks.length > 0 ? 'ready' : 'error' }))
    }
  },

  // [6]
  setLocalTracks: (local) =>
    set((s) => ({
      localTracks: local,
      status: s.status === 'error' && local.length > 0 ? 'ready' : s.status,
      ...derive(local, s.remoteTracks, s.albumsById),
    })),

  // Re-apply custom title/artist/cover edits to the library.json tracks.
  refreshTracks: () => set((s) => derive(s.localTracks, s.remoteTracks, s.albumsById)),

  setQuery: (query) => set({ query }),

  getAlbumTracks: (albumId) =>
    get()
      .tracks.filter((t) => t.albumId === albumId)
      .sort((a, b) => (a.trackNumber ?? 0) - (b.trackNumber ?? 0)),

  getPlaylistTracks: (playlistId) => {
    const { playlistsById, tracksById } = get()
    const pl = playlistsById[playlistId]
    if (!pl) return []
    return pl.trackIds.map((id) => tracksById[id]).filter((t): t is Track => Boolean(t))
  },
}))

export function filterTracks(tracks: Track[], index: Record<string, string>, query: string): Track[] {
  const tokens = normalize(query).split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return tracks
  return tracks.filter((t) => {
    const hay = index[t.id] ?? ''
    return tokens.every((tok) => hay.includes(tok))
  })
}

/** Instant search: every word must match title, artist or album. */
export function useFilteredTracks(): Track[] {
  const tracks = useLibrary((s) => s.tracks)
  const index = useLibrary((s) => s.searchIndex)
  const query = useLibrary((s) => s.query)
  return useMemo(() => filterTracks(tracks, index, query), [tracks, index, query])
}

/** Album title + artwork fallback for a track (used by Media Session and UI). */
export function trackMeta(track: Track): { album?: string; artwork?: string } {
  const album = track.albumId ? useLibrary.getState().albumsById[track.albumId] : undefined
  return { album: album?.title, artwork: track.artwork ?? album?.artwork }
}

// Custom title/artist/cover edits live outside the store; re-derive whenever they change.
onOverridesChange(() => useLibrary.getState().refreshTracks())