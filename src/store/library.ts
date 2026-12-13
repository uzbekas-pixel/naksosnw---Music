import { useMemo } from 'react'
import { create } from 'zustand'
import { applyOverride, applyTrackEdit, onOverridesChange } from '@/services/trackOverrides'
import { DUPLICATE_WINDOW_SECONDS, trackIdentityKey } from '@/services/trackMetadata'
import { DEMO_TRACKS } from '@/data/demoTracks'
import { useAdmin } from '@/store/admin'
import type { Album, Library, Playlist, Track } from '@/data/types'

const LIBRARY_URL: string = import.meta.env.VITE_LIBRARY_URL ?? '/library.json'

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
    .map((t) => ({ ...t, artist: t.artist ?? 'Unknown artist' }))
  return {
    version: 2,
    tracks,
    albums: Array.isArray(r.albums) ? r.albums : [],
    playlists: Array.isArray(r.playlists) ? r.playlists : [],
  }
}

// [6] One place that merges imported + discovered + library.json tracks and rebuilds the lookup tables.
function derive(local: Track[], online: Track[], remote: Track[], albumsById: Record<string, Album>) {
  // Nothing imported, discovered or from library.json: fall back to the built-in demo tracks so
  // the library — and the home hero card with it — is never empty on a fresh install.
  const source = local.length === 0 && online.length === 0 && remote.length === 0 ? DEMO_TRACKS : remote
  // Global (admin) edits are applied on top of every track, so a corrected title / artist / artwork
  // — or a hide / feature flag — reaches every user everywhere the library is rendered.
  const edits = useAdmin.getState().trackOverrides
  const decorated = [...local, ...online, ...source.map(applyOverride)].map((t) =>
    applyTrackEdit(t, edits[t.id]),
  )
  // Collapse the same song across local / online / library.json, so a noisy duplicate upload never
  // shows twice. Local tracks come first, so a saved copy always wins over an online twin; because
  // the identity folds away derivative descriptors, a remix / cover of a saved song is dropped too.
  // Keys are computed once per track — a library can hold hundreds, and the comparison is O(n²).
  const deduped: Track[] = []
  const keptKeys: Array<{ key: string; duration: number }> = []
  for (const track of decorated) {
    const key = trackIdentityKey(track.artist, track.title)
    const duration = track.duration ?? 0
    const duplicate = keptKeys.some(
      (kept) =>
        kept.key === key &&
        (!kept.duration || !duration || Math.abs(kept.duration - duration) <= DUPLICATE_WINDOW_SECONDS),
    )
    if (duplicate) continue
    keptKeys.push({ key, duration })
    deduped.push(track)
  }
  // Featured tracks are lifted to the front; hidden ones are dropped from the listing entirely.
  const hasFeatured = deduped.some((t) => edits[t.id]?.featured)
  const ordered = hasFeatured
    ? [...deduped].sort(
        (a, b) => Number(Boolean(edits[b.id]?.featured)) - Number(Boolean(edits[a.id]?.featured)),
      )
    : deduped
  const tracks = ordered.filter((t) => !edits[t.id]?.hidden)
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
 * Your own collection: tracks imported on this device plus those saved from search. Backs the
 * pinned "Saved Tracks" system playlist, which stays separate from the built-in library catalog.
 */
export function useSavedTracks(): Track[] {
  const local = useLibrary((s) => s.localTracks)
  const online = useLibrary((s) => s.onlineTracks)
  return useMemo(() => [...local, ...online], [local, online])
}

/** Album title + artwork fallback for a track (used by Media Session and UI). */
export function trackMeta(track: Track): { album?: string; artwork?: string } {
  const album = track.albumId ? useLibrary.getState().albumsById[track.albumId] : undefined
  return { album: album?.title, artwork: track.artwork ?? album?.artwork }
}

// Custom title/artist/cover edits live outside the store; re-derive whenever they change.
onOverridesChange(() => useLibrary.getState().refreshTracks())

// Global (admin) track edits also shape the derived listing — re-derive when they change too.
useAdmin.subscribe((state, prev) => {
  if (state.trackOverrides !== prev.trackOverrides) useLibrary.getState().refreshTracks()
})