import { useMemo } from 'react'
import { create } from 'zustand'
import type { Album, Library, Playlist, Track } from '@/data/types'

const LIBRARY_URL: string = import.meta.env.VITE_LIBRARY_URL ?? '/library.json'

type LoadStatus = 'idle' | 'loading' | 'ready' | 'error'

interface LibraryState {
  status: LoadStatus
  tracks: Track[]
  albums: Album[]
  playlists: Playlist[]
  tracksById: Record<string, Track>
  albumsById: Record<string, Album>
  playlistsById: Record<string, Playlist>
  searchIndex: Record<string, string>   // trackId -> normalized "title artist album"
  query: string

  load: () => Promise<void>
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

export const useLibrary = create<LibraryState>((set, get) => ({
  status: 'idle',
  tracks: [],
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

      const tracksById = Object.fromEntries(lib.tracks.map((t) => [t.id, t]))
      const albumsById = Object.fromEntries(lib.albums.map((a) => [a.id, a]))
      const playlistsById = Object.fromEntries(lib.playlists.map((p) => [p.id, p]))
      const searchIndex = Object.fromEntries(
        lib.tracks.map((t) => {
          const album = t.albumId ? albumsById[t.albumId]?.title ?? '' : ''
          return [t.id, normalize(`${t.title} ${t.artist} ${album}`)]
        }),
      )

      set({
        status: 'ready',
        tracks: lib.tracks,
        albums: lib.albums,
        playlists: lib.playlists,
        tracksById, albumsById, playlistsById, searchIndex,
      })
    } catch (e) {
      console.error('[library] failed to load', e)
      set({ status: 'error' })
    }
  },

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