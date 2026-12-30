import { useMemo } from 'react'
import { create } from 'zustand'
import { applyOverride, onOverridesChange } from '@/services/trackOverrides'
import { cleanTrackMetadata } from '@/services/trackMetadata'
import { catalogTracks, isTrackArtistDeleted, useArtistCatalog } from '@/store/artistCatalog'
import type { Album, Library, Playlist, Track } from '@/data/types'

const LIBRARY_URL: string = import.meta.env.VITE_LIBRARY_URL || '/library.json'

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error'

interface LibraryState {
  status: LoadStatus
  tracks: Track[] // [6] imported tracks first, then discovered, then library.json tracks
  remoteTracks: Track[] // [6] from library.json
  localTracks: Track[] // [6] imported on this device
  onlineTracks: Track[] // [7] discovered from public metadata APIs
  albums: Album[]
  playlists: Playlist[]
  tracksById: Record<string, Track>
  albumsById: Record<string, Album>
  playlistsById: Record<string, Playlist>
  searchIndex: Record<string, string>
  query: string

  load: () => Promise<void>
  setLocalTracks: (tracks: Track[]) => void // [6]
  setOnlineTracks: (tracks: Track[]) => void // [7]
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

/**
 * Cyrillic -> Latin, so search matches across scripts: "Bojalar" finds "Божалар" and vice versa.
 * Two readings are emitted because Cyrillic romanises differently per convention: ж is "j" in
 * Uzbek/Latin titles but "zh" in Russian transliteration. Latin letters pass through both maps.
 */
const CYRILLIC_UZ: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 's', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya',
  ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h',
}
const CYRILLIC_RU: Record<string, string> = {
  ...CYRILLIC_UZ,
  ж: 'zh', х: 'kh', ц: 'ts', щ: 'shch', ы: 'y', ё: 'e', э: 'e',
}

function transliterate(s: string, map: Record<string, string>): string {
  let out = ''
  for (const ch of s) out += map[ch] ?? ch
  return out
}

/** Every spelling a normalized string should be findable under (original + Cyrillic->Latin readings). */
function searchVariants(normalized: string): string[] {
  return [...new Set([normalized, transliterate(normalized, CYRILLIC_UZ), transliterate(normalized, CYRILLIC_RU)])]
}

function parseLibrary(raw: unknown): Library {
  const r = raw as Partial<Library> | null
  if (!r || r.version !== 2 || !Array.isArray(r.tracks)) {
    throw new Error('Unsupported library format (expected version 2)')
  }
  const tracks = r.tracks
    .filter((t) => t && t.id && t.title && t.src)
    .map((t) => {
      const cleaned = cleanTrackMetadata(t.title, t.artist ?? 'Unknown artist')
      return { ...t, title: cleaned.title || t.title, artist: cleaned.artist || t.artist || 'Unknown artist' }
    })
  return {
    version: 2,
    tracks,
    albums: Array.isArray(r.albums) ? r.albums : [],
    playlists: Array.isArray(r.playlists) ? r.playlists : [],
  }
}

// [6] One place that merges imported + discovered + library.json tracks and rebuilds the lookup tables.
function derive(local: Track[], online: Track[], remote: Track[], albumsById: Record<string, Album>) {
  // No built-in seed tracks: a new visitor starts with an empty library until they import or save tracks.
  // Apply shared + device overrides to EVERY track source (imported, saved online and catalogue),
  // so an admin cover / title edit shows up everywhere, not only on library.json rows.
  const tracks = [
    ...local.map(applyOverride),
    ...online.map(applyOverride),
    ...remote.map(applyOverride),
    ...catalogTracks().map(applyOverride),
  ].filter((t) => !isTrackArtistDeleted(t.artist))
  const tracksById: Record<string, Track> = {}
  const searchIndex: Record<string, string> = {}
  for (const t of tracks) {
    tracksById[t.id] = t
    const album = t.albumId ? (albumsById[t.albumId]?.title ?? '') : ''
    searchIndex[t.id] = searchVariants(normalize(`${t.title} ${t.artist} ${album}`)).join(' ')
  }
  return { tracks, tracksById, searchIndex }
}

export const useLibrary = create<LibraryState>((set, get) => ({
  status: 'idle',
  tracks: [],
  remoteTracks: [],
  localTracks: [],
  onlineTracks: [],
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
        ...derive(s.localTracks, s.onlineTracks, lib.tracks, albumsById), // [6]
      }))
    } catch (e) {
      console.error('[library] failed to load', e)
      // [6] Imported / discovered tracks keep the app usable even if library.json is unreachable.
      set((s) => ({ status: s.localTracks.length > 0 || s.onlineTracks.length > 0 ? 'ready' : 'error' }))
    }
  },

  // [6]
  setLocalTracks: (local) =>
    set((s) => ({
      localTracks: local,
      status: s.status === 'error' && local.length > 0 ? 'ready' : s.status,
      ...derive(local, s.onlineTracks, s.remoteTracks, s.albumsById),
    })),

  // [7]
  setOnlineTracks: (online) =>
    set((s) => ({
      onlineTracks: online,
      status: s.status === 'error' && online.length > 0 ? 'ready' : s.status,
      ...derive(s.localTracks, online, s.remoteTracks, s.albumsById),
    })),

  // Re-apply custom title/artist/cover edits to the library.json tracks.
  refreshTracks: () => set((s) => derive(s.localTracks, s.onlineTracks, s.remoteTracks, s.albumsById)),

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
  const words = query.split(/\s+/).map(normalize).filter(Boolean)
  if (words.length === 0) return tracks
  // Each word matches if any of its spellings (original + Cyrillic/Latin readings) is a substring,
  // so a hit does not depend on the script the user typed in.
  const perWord = words.map(searchVariants)
  return tracks.filter((t) => {
    const hay = index[t.id] ?? ''
    return perWord.every((variants) => variants.some((v) => hay.includes(v)))
  })
}

/** Instant search: every word must match title, artist or album. */
export function useFilteredTracks(): Track[] {
  const tracks = useLibrary((s) => s.tracks)
  const index = useLibrary((s) => s.searchIndex)
  const query = useLibrary((s) => s.query)
  return useMemo(() => filterTracks(tracks, index, query), [tracks, index, query])
}

/**
 * Tracks saved to the library from search. Backs the pinned "Saved Tracks" system playlist,
 * separate from imported audio files and from the built-in library catalog.
 */
export function useSavedTracks(): Track[] {
  const online = useLibrary((s) => s.onlineTracks)
  const byId = useLibrary((s) => s.tracksById)
  // Read the derived track (with admin edits applied), not the raw saved snapshot. Globally deleted
  // artists are hidden here too, because the raw saved list still holds their rows until re-saved.
  return useMemo(
    () =>
      online
        .filter((track) => !isTrackArtistDeleted(track.artist))
        .map((track) => byId[track.id] ?? applyOverride(track)),
    [online, byId],
  )
}

/** Audio files imported on this device. Backs the dedicated "Imported" system playlist. */
export function useImportedTracks(): Track[] {
  const local = useLibrary((s) => s.localTracks)
  const byId = useLibrary((s) => s.tracksById)
  return useMemo(
    () =>
      local
        .filter((track) => !isTrackArtistDeleted(track.artist))
        .map((track) => byId[track.id] ?? applyOverride(track)),
    [local, byId],
  )
}

/** Album title + artwork fallback for a track (used by Media Session and UI). */
export function trackMeta(track: Track): { album?: string; artwork?: string } {
  const album = track.albumId ? useLibrary.getState().albumsById[track.albumId] : undefined
  return { album: album?.title, artwork: track.artwork ?? album?.artwork }
}

// Custom title/artist/cover edits live outside the store; re-derive whenever they change.
onOverridesChange(() => useLibrary.getState().refreshTracks())
// Admin-created tracks / deleted artists live in the catalog store; re-derive whenever they change.
useArtistCatalog.subscribe(() => useLibrary.getState().refreshTracks())