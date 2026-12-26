import type { Track } from '@/data/types'
import { readScopedRaw, writeScopedRaw } from '@/lib/accountScope'
import { artistKey, parseArtists } from '@/lib/artists'
import { artistSeedKey, fetchArtistSeedTracks } from '@/services/artistSeed'
import { curateTracks } from '@/services/curation'
import { searchOnline } from '@/services/discovery'
import { normalizeArtist, trackIdentityKey } from '@/services/trackMetadata'
import { detectLanguage, trackKey, type TrackLanguage } from '@/services/trackLanguage'
import { useArtistOnboarding } from '@/store/artistOnboarding'
import { useHistory } from '@/store/history'
import { useLibrary } from '@/store/library'
import { useLikes } from '@/store/likes'
import { useSearchHistory } from '@/store/searchHistory'
import { useStats } from '@/store/stats'

/** Queue size for the Smart Wave: long enough to keep playing, short enough to stay varied. */
const WAVE_TARGET = 38
/** Cap per language so one large part of the library cannot crowd out the rest. */
const WAVE_PER_LANGUAGE = 10
/** How many tracks each side of the mix may add before the final shared cap. */
const LOCAL_SHARE = 20
const ONLINE_SHARE = 20
/** Listening this recent counts as "recently played" and goes to the back of the wave. */
const RECENT_WINDOW_MS = 6 * 60 * 60 * 1000
/** General discovery queries, stepped per launch so every session gets a fresh online pool. */
const GENERAL_QUERIES = [
  'top hits',
  'popular songs',
  'trending music hits',
  'new music hits',
  'best pop hits',
  'world music hits',
] as const
const ROTATION_KEY = 'monolith:smart-wave-rotation'
/** Wait for online tracks only briefly when a local queue can start now. */
const ONLINE_WAIT_WITH_LOCAL_MS = 3_500
/** With no local tracks, give the provider lookup longer before showing a message. */
const ONLINE_WAIT_WITHOUT_LOCAL_MS = 12_000

/** Stable display artist for spacing: the first credited act, normalized for comparison. */
function primaryArtistKey(track: Track): string {
  const names = parseArtists(track.artist)
  const raw = names[0] ?? track.artist
  return artistKey(raw) || normalizeArtist(raw)
}

/** Remove duplicate ids, song keys and canonical song families, keeping the first copy. */
function dedupeTracks(groups: readonly (readonly Track[])[]): Track[] {
  const ids = new Set<string>()
  const keys = new Set<string>()
  const families = new Set<string>()
  const out: Track[] = []
  for (const group of groups) {
    for (const track of group) {
      if (!track || !track.id || !track.title.trim()) continue
      const key = trackKey(track)
      const family = trackIdentityKey(track.artist, track.title)
      if (ids.has(track.id) || keys.has(key) || families.has(family)) continue
      ids.add(track.id)
      keys.add(key)
      families.add(family)
      out.push(track)
    }
  }
  return out
}

/**
 * Keep every language's most-played tracks up to the per-language cap, then interleave the
 * language buckets so a diverse wave does not start with one language block.
 */
function balancedByLanguage(tracks: Track[]): Track[] {
  const plays = useStats.getState().tracks
  const groups = new Map<TrackLanguage, Track[]>()
  for (const track of tracks) {
    const lang = detectLanguage(track)
    const bucket = groups.get(lang)
    if (bucket) bucket.push(track)
    else groups.set(lang, [track])
  }
  const buckets = [...groups.values()].map((bucket) =>
    bucket.sort((a, b) => (plays[b.id]?.plays ?? 0) - (plays[a.id]?.plays ?? 0)).slice(0, WAVE_PER_LANGUAGE),
  )
  const out: Track[] = []
  for (let round = 0; round < WAVE_PER_LANGUAGE; round++) {
    for (const bucket of buckets) {
      const track = bucket[round]
      if (track) out.push(track)
    }
  }
  return out
}

/** Advance and return the next general online query for this account. */
function nextGeneralQuery(): string {
  const fallback = GENERAL_QUERIES[Math.floor(Math.random() * GENERAL_QUERIES.length)]
  try {
    const raw = readScopedRaw(ROTATION_KEY, () => localStorage)
    const previous = raw === null ? -1 : Number.parseInt(raw, 10)
    const step =
      Number.isFinite(previous) && previous >= 0
        ? (previous + 1) % GENERAL_QUERIES.length
        : Math.floor(Math.random() * GENERAL_QUERIES.length)
    writeScopedRaw(ROTATION_KEY, String(step), () => localStorage)
    return GENERAL_QUERIES[step]
  } catch {
    // Disabled storage: still vary between launches in memory/random.
    return fallback
  }
}

/** Weighted names from onboarding picks, top listening stats, recent plays and liked tracks. */
function collectPreferredArtists(liked: readonly Track[], historyEntries: ReturnType<typeof useHistory.getState>['entries']): string[] {
  const selected = useArtistOnboarding.getState().selected
  const scores = new Map<string, { name: string; score: number }>()
  const add = (rawName: string, weight: number) => {
    if (weight <= 0) return
    for (const name of parseArtists(rawName)) {
      const key = artistKey(name)
      if (!key) continue
      const current = scores.get(key)
      if (current) current.score += weight
      else scores.set(key, { name, score: weight })
    }
  }
  selected.forEach((name, index) => add(name, 1000 - index * 10))
  for (const stat of Object.values(useStats.getState().tracks)) add(stat.artist, stat.plays)
  for (const entry of historyEntries.slice(-40)) add(entry.track.artist, 3)
  for (const track of liked) add(track.artist, 2)
  return [...scores.values()]
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, 4)
    .map((entry) => entry.name)
}

/** Search the app's online provider plus favorite/top artists, never throwing. */
async function fetchOnlineTracks(preferred: readonly string[], signal?: AbortSignal): Promise<Track[]> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return []
  if (signal?.aborted) return []
  const query = nextGeneralQuery()
  const artistPromise =
    preferred.length > 0 ? fetchArtistSeedTracks(preferred, signal).catch(() => [] as Track[]) : Promise.resolve([] as Track[])
  const generalPromise = searchOnline(query, 24, signal, 0, { skipOracles: true, category: true }).catch(() => [] as Track[])
  const [artistRaw, generalRaw] = await Promise.all([artistPromise, generalPromise])
  if (signal?.aborted) return []
  const general = curateTracks(generalRaw, { query }).slice(0, 16)
  return dedupeTracks([artistRaw, general])
}

/** Fetch online tracks with a bounded wait, aborting on unmount or timeout. */
async function fetchOnlineWithTimeout(
  preferred: readonly string[],
  hasLocal: boolean,
  signal?: AbortSignal,
): Promise<Track[]> {
  if (signal?.aborted) return []
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = globalThis.setTimeout(
    () => controller.abort(),
    hasLocal ? ONLINE_WAIT_WITH_LOCAL_MS : ONLINE_WAIT_WITHOUT_LOCAL_MS,
  )
  try {
    return await fetchOnlineTracks(preferred, controller.signal)
  } catch {
    return []
  } finally {
    globalThis.clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** Track ids and song keys played recently, which the wave sends behind fresh tracks. */
function recentListenKeys(): { ids: Set<string>; songs: Set<string> } {
  const ids = new Set<string>()
  const songs = new Set<string>()
  for (const entry of useHistory.getState().entries) {
    ids.add(entry.track.id)
    songs.add(trackKey(entry.track))
  }
  const cutoff = Date.now() - RECENT_WINDOW_MS
  for (const [id, stat] of Object.entries(useStats.getState().tracks)) {
    if (stat.lastPlayedAt >= cutoff) ids.add(id)
  }
  return { ids, songs }
}

/**
 * Shuffle a pool with spacing rules: no two tracks by the same main artist are adjacent, no artist
 * repeats within two slots while another choice exists, and fresh tracks lead over recently played
 * ones. Random selection inside those rules keeps each launch different.
 */
function spacedShuffle(pool: readonly Track[], recent: { ids: Set<string>; songs: Set<string> }): Track[] {
  if (pool.length <= 1) return [...pool]
  const remaining = [...pool]
  const out: Track[] = []
  const isRecent = (track: Track) => recent.ids.has(track.id) || recent.songs.has(trackKey(track))
  while (remaining.length > 0) {
    const lastArtist = out.length > 0 ? primaryArtistKey(out[out.length - 1]) : ''
    const secondLastArtist = out.length > 1 ? primaryArtistKey(out[out.length - 2]) : ''
    const notLast = remaining.filter((track) => primaryArtistKey(track) !== lastArtist)
    let candidates = notLast.length > 0 ? notLast : remaining
    const notSecondLast = candidates.filter((track) => primaryArtistKey(track) !== secondLastArtist)
    if (notSecondLast.length > 0) candidates = notSecondLast
    const fresh = candidates.filter((track) => !isRecent(track))
    const choicePool = fresh.length > 0 ? fresh : candidates
    const chosen = choicePool[Math.floor(Math.random() * choicePool.length)]
    out.push(chosen)
    remaining.splice(remaining.indexOf(chosen), 1)
  }
  return out
}

/**
 * Build a unified Smart Wave queue from every available source: the library (local files, saved
 * online tracks, catalogue), liked tracks, session/search history, favorite/top artists, and the
 * online provider when online. Returns an empty list only when no playable source is available.
 * Never throws on offline or provider failure.
 */
export async function buildSmartWave(signal?: AbortSignal): Promise<Track[]> {
  const library = useLibrary.getState()
  const likedAt = useLikes.getState().likedAt
  const liked = Object.keys(likedAt)
    .sort((a, b) => likedAt[b] - likedAt[a])
    .map((id) => library.tracksById[id])
    .filter((track): track is Track => Boolean(track))
  const historyEntries = useHistory.getState().entries
  const searchEntries = useSearchHistory.getState().entries
  const selected = useArtistOnboarding.getState().selected

  const localTracks = dedupeTracks([
    library.tracks,
    liked,
    historyEntries.map((entry) => entry.track),
    searchEntries,
  ])

  // Keep an onboarding starter cache warm, and fetch it when the library is still empty.
  const seedKey = artistSeedKey(selected)
  const onboarding = useArtistOnboarding.getState()
  let seedTracks: Track[] =
    selected.length > 0 && onboarding.seedKey === seedKey && onboarding.seedTracks.length > 0
      ? onboarding.seedTracks
      : []
  if (localTracks.length === 0 && selected.length > 0 && seedTracks.length === 0) {
    try {
      const fetched = await fetchArtistSeedTracks(selected, signal)
      if (signal?.aborted) return []
      if (fetched.length > 0) {
        seedTracks = fetched
        useArtistOnboarding.getState().setSeedTracks(seedKey, fetched)
      }
    } catch {
      // Offline or provider failure: the online step below gets a last chance.
    }
  }

  const basePool = localTracks.length > 0 ? localTracks : seedTracks
  if (basePool.length === 0 && selected.length === 0) return []

  const preferred = collectPreferredArtists(liked, historyEntries)
  const onlinePool = await fetchOnlineWithTimeout(preferred, basePool.length > 0, signal)
  if (signal?.aborted) return []

  const localMix = balancedByLanguage(basePool).slice(0, LOCAL_SHARE)
  const onlineMix = balancedByLanguage(onlinePool).slice(0, ONLINE_SHARE)
  const merged = dedupeTracks([localMix, onlineMix]).slice(0, WAVE_TARGET)
  if (merged.length === 0) return []
  return spacedShuffle(merged, recentListenKeys())
}
