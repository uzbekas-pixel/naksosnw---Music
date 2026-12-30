import type { Track } from '@/data/types'
import { isPreviewTrack, searchOnline, searchOnlineArtwork } from '@/services/discovery'
import { findFallbackArtwork, usableArtwork } from '@/services/trackArtwork'
import { artistsOverlap, isNonArtistName, normalizeArtist, splitArtistNames, trackIdentityKey } from '@/services/trackMetadata'
import { isShortTrack } from '@/services/shortTracks'
import { detectLanguage } from '@/services/trackLanguage'
import { useHistory } from '@/store/history'
import { useLibrary } from '@/store/library'
import { useOnlineTracks } from '@/store/onlineTracks'
import { useSearchHistory } from '@/store/searchHistory'

/**
 * Deterministic track-wave matching: rank catalog tracks by how closely they relate to a seed
 * track using only real metadata already in the app (artist credits, album, title words, language
 * and duration). No randomness and no fabricated data — the same seed and catalog always produce
 * the same ordered list.
 */

/** Words too common to signal a shared title theme. */
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'official', 'audio', 'video', 'music', 'song', 'songs',
  'lyrics', 'remix', 'cover', 'live', 'feat', 'ft', 'version', 'full', 'mix', 'new',
])

/** Distinct normalized words (3+ letters/digits) from a title. */
function titleTokens(title: string): string[] {
  const words = title.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []
  return [...new Set(words.filter((word) => !STOP_WORDS.has(word)))]
}

/**
 * Relevance score between a seed track and one candidate. Negative means "not related / same
 * song" and the candidate is skipped. Higher is closer.
 */
/** Reject non-artist uploaders, raw underscore filenames and spam/channel names. */
function isNoiseArtist(raw: string): boolean {
  const name = (raw ?? '').trim()
  if (!name) return true
  if (isNonArtistName(name)) return true
  return /_/.test(name)
}

export function trackSimilarityScore(seed: Track, candidate: Track): number {
  if (!candidate || !candidate.id || !candidate.title?.trim()) return -1
  if (candidate.id === seed.id) return -1
  if (trackIdentityKey(candidate.artist, candidate.title) === trackIdentityKey(seed.artist, seed.title)) {
    return -1
  }

  let score = 0
  if (artistsOverlap(candidate.artist, seed.artist)) score += 100
  else if (
    normalizeArtist(candidate.artist) &&
    normalizeArtist(candidate.artist) === normalizeArtist(seed.artist)
  ) {
    score += 100
  }

  if (seed.albumId && candidate.albumId && seed.albumId === candidate.albumId) score += 30

  const seedWords = new Set(titleTokens(seed.title))
  if (seedWords.size > 0) {
    let shared = 0
    for (const word of titleTokens(candidate.title)) {
      if (seedWords.has(word)) shared += 1
    }
    score += Math.min(3, shared) * 12
  }

  const seedLang = detectLanguage(seed)
  const candLang = detectLanguage(candidate)
  if (seedLang !== 'other' && seedLang === candLang) score += 15

  if (
    typeof seed.duration === 'number' &&
    typeof candidate.duration === 'number' &&
    seed.duration > 0 &&
    candidate.duration > 0 &&
    Math.abs(seed.duration - candidate.duration) <= 30
  ) {
    score += 10
  }

  return score
}

/**
 * Up to `limit` related tracks from the catalog for the seed. Dedupes by track id and canonical
 * song family, skips the seed itself, and sorts by descending score with the track id as a stable
 * tie-breaker so the result is deterministic.
 */
export function findSimilarTracks(seed: Track, catalog: readonly Track[], limit = 3): Track[] {
  const seenIds = new Set<string>([seed.id])
  const seenFamilies = new Set<string>([trackIdentityKey(seed.artist, seed.title)])
  const scored: { track: Track; score: number }[] = []
  const fallback: Track[] = []

  for (const candidate of catalog) {
    if (!candidate || !candidate.id || !candidate.title?.trim()) continue
    if (isNoiseArtist(candidate.artist)) continue
    // Automatic similar picks never use 30-second snippets; preview-backed rows with full
    // metadata are kept and resolved to their full-length stream on play.
    if (isShortTrack(candidate)) continue
    const family = trackIdentityKey(candidate.artist, candidate.title)
    if (seenIds.has(candidate.id) || seenFamilies.has(family)) continue
    const score = trackSimilarityScore(seed, candidate)
    if (score < 0) continue
    seenIds.add(candidate.id)
    seenFamilies.add(family)
    if (score > 0) scored.push({ track: candidate, score })
    else fallback.push(candidate)
  }

  scored.sort((a, b) => b.score - a.score || a.track.id.localeCompare(b.track.id))
  fallback.sort((a, b) => a.id.localeCompare(b.id))
  // Related tracks come first; other catalog tracks fill the remaining slots so the list stays
  // useful whenever the library has more music to play.
  const ordered = [...scored.map((entry) => entry.track), ...fallback]
  // Direct full-source rows rank before preview-backed rows, which upgrade on play.
  return [
    ...ordered.filter((track) => !isPreviewTrack(track)),
    ...ordered.filter((track) => isPreviewTrack(track)),
  ].slice(0, limit)
}

/** How long the online similar search may take before it gives up silently. */
const ONLINE_SIMILAR_TIMEOUT_MS = 6000
/** How many missing covers one similar-tracks pass may look up online. */
const ARTWORK_LOOKUP_LIMIT = 4

/** Every local track the user already has, used as a cover pool by normalized title + artist. */
function localCoverPool(extra: readonly Track[]): Track[] {
  const pool: Track[] = [
    ...useLibrary.getState().tracks,
    ...useOnlineTracks.getState().tracks,
    ...useHistory.getState().entries.map((entry) => entry.track),
    ...useSearchHistory.getState().entries,
    ...extra,
  ]
  return pool
}

/**
 * Fill missing covers on similar-track rows. A real cover already on the row is always kept. A
 * missing or generated one is first borrowed from the user's own library, saved tracks, history
 * and search history (normalized title + primary artist, so collaboration credits match), then —
 * when online — looked up in the Deezer / iTunes catalogues. Rows with no real cover anywhere stay
 * unchanged and keep the generated fallback. Never throws.
 */
async function withResolvedArtwork(
  tracks: readonly Track[],
  seed: Track,
  exclude: readonly Track[],
  signal?: AbortSignal,
): Promise<Track[]> {
  const missing = tracks.filter((track) => !usableArtwork(track.artwork)).slice(0, ARTWORK_LOOKUP_LIMIT)
  if (missing.length === 0) return [...tracks]
  const library = useLibrary.getState()
  const pool = localCoverPool([seed, ...tracks, ...exclude])
  const resolved = new Map<string, string>()
  await Promise.all(
    missing.map(async (track) => {
      if (signal?.aborted) return
      const local = findFallbackArtwork(track, pool, library.albumsById)
      if (local) {
        resolved.set(track.id, local)
        return
      }
      const online = await searchOnlineArtwork(track, signal).catch(() => undefined)
      if (online) resolved.set(track.id, online)
    }),
  )
  if (resolved.size === 0) return [...tracks]
  return tracks.map((track) => {
    const cover = resolved.get(track.id)
    if (!cover || usableArtwork(track.artwork)) return track
    return { ...track, artwork: cover }
  })
}

/**
 * Online rhythm/vibe matches for a seed track: asks the app's existing online provider chain for
 * tracks around the seed's main artist, category mode so the provider returns a related pool
 * instead of the same song. Excludes the seed and any already-listed tracks, dedupes by id and
 * song family, and never throws or hangs (offline and failures return an empty list).
 */
export async function findOnlineSimilarTracks(
  seed: Track,
  exclude: readonly Track[] = [],
  limit = 4,
  signal?: AbortSignal,
): Promise<Track[]> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return []
  if (signal?.aborted) return []
  const artists = splitArtistNames(seed.artist)
  const primary = (artists[0] ?? seed.artist).trim()
  if (!primary) return []

  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = globalThis.setTimeout(() => controller.abort(), ONLINE_SIMILAR_TIMEOUT_MS)
  try {
    const seenIds = new Set<string>([seed.id])
    const seenFamilies = new Set<string>([trackIdentityKey(seed.artist, seed.title)])
    for (const item of exclude) {
      seenIds.add(item.id)
      seenFamilies.add(trackIdentityKey(item.artist, item.title))
    }
    const out: Track[] = []
    const collect = (raw: readonly Track[]) => {
      for (const candidate of raw) {
        if (out.length >= limit) break
        if (!candidate || !candidate.id || !candidate.title?.trim()) continue
        if (isNoiseArtist(candidate.artist)) continue
        if (isShortTrack(candidate)) continue
        const family = trackIdentityKey(candidate.artist, candidate.title)
        if (seenIds.has(candidate.id) || seenFamilies.has(family)) continue
        seenIds.add(candidate.id)
        seenFamilies.add(family)
        out.push(candidate)
      }
    }
    const raw = await searchOnline(`${primary} mix`, 16, controller.signal, 0, {
      skipOracles: true,
      category: true,
    })
    if (signal?.aborted) return []
    collect(raw)
    // Still short? Widen to a broader popular pool so the list is never stuck empty while the
    // online catalog has music. Other artists are welcome here, not only the seed artist.
    if (out.length < limit && !controller.signal.aborted) {
      const popular = await searchOnline('popular music hits', 16, controller.signal, 0, {
        skipOracles: true,
        category: true,
      })
      if (signal?.aborted) return []
      collect(popular)
    }
    return await withResolvedArtwork(out, seed, exclude, controller.signal)
  } catch {
    return []
  } finally {
    globalThis.clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}
