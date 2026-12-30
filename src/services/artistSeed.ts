import type { Track } from '@/data/types'
import { curateTracks } from '@/services/curation'
import { searchArtistOnline, searchOnline } from '@/services/discovery'
import { isShortTrack } from '@/services/shortTracks'
import { artistCreditMatches, normalizeArtist, trackIdentityKey } from '@/services/trackMetadata'
import { trackKey } from '@/services/trackLanguage'

/** How many clean songs one chosen artist may add to the starter queue. */
const PER_ARTIST = 6
/** Total starter queue size; enough to listen for a while without flooding the list. */
const MAX_TOTAL = 36
/** How long a seed result stays warm before a fresh lookup is attempted. */
const SEED_TTL_MS = 10 * 60_000

const cache = new Map<string, { tracks: Track[]; at: number }>()

/** Drop cached starter queues (after global artist create/delete). */
export function clearArtistSeedCache(): void {
  cache.clear()
}

/** Stable key for a set of chosen artists, independent of order and repeated names. */
export function artistSeedKey(artists: readonly string[]): string {
  const seen = new Set<string>()
  const names: string[] = []
  for (const raw of artists) {
    const name = raw.trim()
    if (!name) continue
    const key = normalizeArtist(name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    names.push(name)
  }
  return names
    .map((name) => normalizeArtist(name))
    .sort()
    .join('|')
}

/** Only rows that really belong to the requested artist (exact primary or featured credit). */
function belongsToArtist(track: Track, artist: string): boolean {
  return artistCreditMatches(track.artist, artist)
}

async function tracksForArtist(name: string, signal?: AbortSignal): Promise<Track[]> {
  if (signal?.aborted) return []
  let raw: Track[] = []
  try {
    raw = await searchArtistOnline(name, signal)
  } catch {
    raw = []
  }
  if (signal?.aborted) return []

  // Automatic starter pools never use 30-second snippets.
  const owned = raw.filter((track) => belongsToArtist(track, name) && !isShortTrack(track))
  const curated = curateTracks(owned, {})
  if (curated.length > 0) return curated.slice(0, PER_ARTIST)

  // A wider plain search is a fallback for artists whose strict profile lookup came back thin.
  try {
    const extra = await searchOnline(name, 24, signal, 0, { category: true })
    if (signal?.aborted) return []
    const fallback = curateTracks(
      extra.filter((track) => belongsToArtist(track, name) && !isShortTrack(track)),
      {},
    )
    if (fallback.length > 0) return fallback.slice(0, PER_ARTIST)
  } catch {
    // Offline or provider failure: the caller still gets any other artists' tracks.
  }

  // Last resort: keep artist-owned rows even if a strict curation rule skipped them.
  return owned.slice(0, PER_ARTIST)
}

/**
 * Fetch a starter queue from the user's chosen onboarding artists. Runs lookups in small parallel
 * batches, interleaves artists so one act does not dominate the queue, and removes duplicate songs
 * by id and by canonical song family. Never throws; an offline failure returns an empty list.
 */
export async function fetchArtistSeedTracks(
  artists: readonly string[],
  signal?: AbortSignal,
): Promise<Track[]> {
  const seen = new Set<string>()
  const names: string[] = []
  for (const raw of artists) {
    const name = raw.trim()
    if (!name) continue
    const key = normalizeArtist(name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    names.push(name)
  }
  if (names.length === 0) return []

  const key = artistSeedKey(names)
  const cached = cache.get(key)
  if (cached && Date.now() - cached.at < SEED_TTL_MS) return cached.tracks

  const perArtist: Track[][] = names.map(() => [])
  let nextIndex = 0
  const workerCount = Math.min(3, names.length)
  const workers = Array.from({ length: workerCount }, async () => {
    while (!signal?.aborted) {
      const index = nextIndex++
      if (index >= names.length) return
      perArtist[index] = await tracksForArtist(names[index], signal)
    }
  })
  await Promise.all(workers)
  if (signal?.aborted) return []

  // Round-robin by artist, de-duplicating both exact ids and the same song re-uploaded elsewhere.
  const out: Track[] = []
  const seenIds = new Set<string>()
  const seenKeys = new Set<string>()
  const seenFamilies = new Set<string>()
  for (let round = 0; round < PER_ARTIST && out.length < MAX_TOTAL; round++) {
    for (let i = 0; i < perArtist.length && out.length < MAX_TOTAL; i++) {
      const track = perArtist[i][round]
      if (!track) continue
      const id = track.id
      const song = trackKey(track)
      const family = trackIdentityKey(track.artist, track.title)
      if (seenIds.has(id) || seenKeys.has(song) || seenFamilies.has(family)) continue
      seenIds.add(id)
      seenKeys.add(song)
      seenFamilies.add(family)
      out.push(track)
    }
  }

  if (out.length > 0) {
    cache.set(key, { tracks: out, at: Date.now() })
    return out
  }
  return cached?.tracks ?? []
}
