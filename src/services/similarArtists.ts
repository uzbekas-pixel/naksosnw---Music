import type { Track } from '@/data/types'
import { artistCreditMatches, artistKey } from '@/lib/artists'
import { searchOnline } from '@/services/discovery'
import { isShortTrack } from '@/services/shortTracks'
import { detectLanguage } from '@/services/trackLanguage'
import { parseArtists } from '@/lib/artists'
import { isNonArtistName, isUploaderLikeArtist, looksLikeTrackTitle } from '@/services/trackMetadata'

/**
 * Style-matched artist recommendations.
 *
 * The list is built from real music data only:
 * - the provider's category pool around the artist (the same pool Track Wave uses for vibe matches),
 *   ranked by how often each guest artist appears next to the opened artist,
 * - local library tracks in the same detected language as the opened artist, as a modest local signal.
 *
 * Generic chart lists are never used, no numbers are invented, and the opened artist is excluded.
 * Results are cached per normalized artist name for a short session window.
 */

const TTL_MS = 15 * 60_000
const CACHE_LIMIT = 60
const cache = new Map<string, { at: number; names: string[] }>()

function sameArtist(name: string, target: string, targetKey: string): boolean {
  return artistKey(name) === targetKey || artistCreditMatches(name, target)
}

/** Drop cached similar-artist lists (after global artist create/delete). */
export function clearSimilarArtistCache(): void {
  cache.clear()
}

export function peekSimilarArtists(name: string): string[] | null {
  const key = artistKey(name)
  if (!key) return null
  const hit = cache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at >= TTL_MS) {
    cache.delete(key)
    return null
  }
  return hit.names
}

function writeCache(name: string, names: string[]): void {
  if (names.length === 0) return
  const key = artistKey(name)
  if (!key) return
  cache.set(key, { at: Date.now(), names })
  if (cache.size > CACHE_LIMIT) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, cache.size - CACHE_LIMIT)
    for (const [entryKey] of oldest) cache.delete(entryKey)
  }
}

export async function fetchSimilarArtists(
  name: string,
  artistTracks: readonly Track[],
  libraryTracks: readonly Track[],
  signal?: AbortSignal,
  limit = 10,
): Promise<string[]> {
  const target = name.trim()
  const targetKey = artistKey(target)
  if (!target || !targetKey || signal?.aborted) return []

  const cached = peekSimilarArtists(target)
  if (cached) return cached.slice(0, limit)

  const scores = new Map<string, { name: string; score: number }>()
  const add = (rawName: string, weight: number, title = '') => {
    const display = rawName.trim()
    if (
      !display ||
      /_/.test(display) ||
      isNonArtistName(display) ||
      isUploaderLikeArtist(display) ||
      sameArtist(display, target, targetKey)
    ) {
      return
    }
    if (title && looksLikeTrackTitle(display, title)) return
    const key = artistKey(display)
    if (!key) return
    const existing = scores.get(key)
    if (existing) existing.score += weight
    else scores.set(key, { name: display, score: weight })
  }

  // Local signal: artists whose library tracks share the opened artist's detected language.
  const languages = new Set<string>()
  for (const track of artistTracks) {
    const lang = detectLanguage(track)
    if (lang !== 'other') languages.add(lang)
  }
  if (languages.size > 0) {
    for (const track of libraryTracks) {
      if (signal?.aborted) break
      const lang = detectLanguage(track)
      if (lang === 'other' || !languages.has(lang)) continue
      for (const artist of parseArtists(track.artist)) add(artist, 1, track.title)
    }
  }

  // Online signal: the provider's related pool around this artist, ranked by co-appearance.
  if (typeof navigator === 'undefined' || navigator.onLine !== false) {
    try {
      const raw = await searchOnline(`${target} mix`, 24, signal, 0, {
        skipOracles: true,
        category: true,
      })
      if (!signal?.aborted) {
        for (const track of raw) {
          if (!track || isShortTrack(track)) continue
          for (const artist of parseArtists(track.artist)) add(artist, 3, track.title)
        }
      }
    } catch {
      // Offline or provider failure: keep the local signal only.
    }
  }

  if (signal?.aborted) return []
  const names = [...scores.values()]
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((entry) => entry.name)
  if (names.length > 0) writeCache(target, names)
  return names
}
