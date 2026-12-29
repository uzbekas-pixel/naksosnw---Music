import type { Track } from '@/data/types'
import { artistKey, parseArtists } from '@/lib/artists'
import { fetchArtistSeedTracks } from '@/services/artistSeed'
import { curateTracks } from '@/services/curation'
import { isShortTrack } from '@/services/shortTracks'
import { normalizeArtist, trackIdentityKey } from '@/services/trackMetadata'
import { trackKey } from '@/services/trackLanguage'

/**
 * Personalized "based on your likes" shelf: seeds are real artist names from the user's likes,
 * recent listening and top played artists. Tracks are fetched through the existing cached
 * `fetchArtistSeedTracks` lookup (strict artist ownership + curated titles), then filtered so the
 * row never repeats a song already in the user's library, likes or recent plays.
 */

const REC_TTL_MS = 10 * 60_000

const cache = new Map<string, { tracks: Track[]; at: number }>()
const inflight = new Map<string, Promise<Track[]>>()

export interface RecommendationSeedInput {
  liked: readonly Track[]
  recent: readonly Track[]
  topArtists: readonly { name: string; plays: number }[]
  library: readonly Track[]
}

/** Weighted artist names from likes, recent plays and top artists; library credits as fallback. */
export function recommendationSeedArtists(input: RecommendationSeedInput): string[] {
  const scores = new Map<string, { name: string; score: number }>()
  const add = (raw: string, weight: number) => {
    if (weight <= 0) return
    for (const name of parseArtists(raw)) {
      const key = artistKey(name)
      if (!key) continue
      const current = scores.get(key)
      if (current) current.score += weight
      else scores.set(key, { name, score: weight })
    }
  }

  input.liked.slice(0, 12).forEach((track, index) => add(track.artist, 120 - index * 3))
  input.recent.slice(0, 12).forEach((track, index) => add(track.artist, 84 - index * 3))
  input.topArtists.slice(0, 8).forEach((artist, index) => {
    add(artist.name, 100 - index * 5 + Math.min(40, artist.plays))
  })

  if (scores.size === 0) {
    const counts = new Map<string, { name: string; count: number }>()
    for (const track of input.library) {
      for (const name of parseArtists(track.artist)) {
        const key = artistKey(name)
        if (!key) continue
        const existing = counts.get(key)
        if (existing) existing.count += 1
        else counts.set(key, { name, count: 1 })
      }
    }
    for (const entry of [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 4)) {
      add(entry.name, entry.count)
    }
  }

  return [...scores.values()]
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, 4)
    .map((entry) => entry.name)
}

/** Stable cache key for a seed artist set, independent of order and repeated names. */
export function recommendationSeedKey(artists: readonly string[]): string {
  return Array.from(new Set(artists.map((name) => normalizeArtist(name)).filter(Boolean))).sort().join('|')
}

/** Fresh cached pool for this seed set, or null when nothing is cached yet. */
export function peekRecommendations(key: string): Track[] | null {
  if (!key) return null
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < REC_TTL_MS) return hit.tracks
  return null
}

/** Remove songs already known to the listener and dedupe the row by id, song key and family. */
export function filterRecommendations(tracks: readonly Track[], exclude: readonly Track[]): Track[] {
  const ids = new Set<string>()
  const keys = new Set<string>()
  const families = new Set<string>()
  for (const track of exclude) {
    ids.add(track.id)
    keys.add(trackKey(track))
    families.add(trackIdentityKey(track.artist, track.title))
  }
  const out: Track[] = []
  for (const track of tracks) {
    if (!track || !track.id || !track.title.trim()) continue
    // Automatic recommendations skip 30-second snippets; only an explicit tap may play them.
    if (isShortTrack(track)) continue
    const key = trackKey(track)
    const family = trackIdentityKey(track.artist, track.title)
    if (ids.has(track.id) || keys.has(key) || families.has(family)) continue
    ids.add(track.id)
    keys.add(key)
    families.add(family)
    out.push(track)
  }
  return out
}

/** Shared fetch (one in-flight request per seed set), cached for the session. */
async function loadRecommendationPool(
  seeds: readonly string[],
  key: string,
): Promise<Track[]> {
  const cached = peekRecommendations(key)
  if (cached) return cached
  const pending = inflight.get(key)
  if (pending) return pending
  const request = fetchArtistSeedTracks(seeds)
    .then((raw) => {
      const curated = curateTracks(raw, {}).filter((track) => !isShortTrack(track))
      if (curated.length > 0) cache.set(key, { tracks: curated, at: Date.now() })
      return curated
    })
    .catch(() => [] as Track[])
    .finally(() => {
      inflight.delete(key)
    })
  inflight.set(key, request)
  return request
}

/**
 * Personalized recommendations for the current seeds. Returns up to `limit` clean tracks not
 * already in `exclude` (library + likes + history), deduped within the row. Reuses the cache so
 * navigating back to Home does not fetch again.
 */
export async function fetchRecommendations(
  seeds: readonly string[],
  exclude: readonly Track[],
  signal?: AbortSignal,
  limit = 12,
): Promise<Track[]> {
  if (seeds.length === 0 || signal?.aborted) return []
  const key = recommendationSeedKey(seeds)
  if (!key) return []
  const pool = await loadRecommendationPool(seeds, key)
  if (signal?.aborted) return []
  return filterRecommendations(pool, exclude).slice(0, limit)
}
