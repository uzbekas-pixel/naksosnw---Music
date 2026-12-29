import type { Track } from '@/data/types'
import { fetchAutoplayTracks } from '@/services/autoplay'
import { isShortTrack } from '@/services/shortTracks'
import { trackIdentityKey } from '@/services/trackMetadata'
import { findOnlineSimilarTracks, findSimilarTracks } from '@/services/trackWave'
import { useHistory } from '@/store/history'
import { useLikes } from '@/store/likes'
import { useLibrary } from '@/store/library'
import { useOnlineTracks } from '@/store/onlineTracks'
import { useSearchHistory } from '@/store/searchHistory'

/**
 * Mobile mini-player carousel helpers: extend the swipe row beyond the active queue with fresh
 * upcoming tracks from related/similar matches, the user's own library, saves, likes and history,
 * and the online autoplay continuation. Short tracks are skipped unless the seed itself is a short
 * track the user chose.
 */

/** Canonical song family key for carousel dedupe (normalized title + primary artist). */
export function carouselFamilyKey(track: Track): string {
  return trackIdentityKey(track.artist, track.title)
}

interface SeenKeys {
  ids: Set<string>
  families: Set<string>
}

function createSeen(seed: Track, exclude: readonly Track[]): SeenKeys {
  const ids = new Set<string>([seed.id])
  const families = new Set<string>([carouselFamilyKey(seed)])
  for (const track of exclude) {
    if (!track) continue
    if (track.id) ids.add(track.id)
    families.add(carouselFamilyKey(track))
  }
  return { ids, families }
}

function canAdd(track: Track | undefined, seen: SeenKeys, allowShort: boolean): track is Track {
  if (!track || !track.id || !track.title?.trim()) return false
  // Known short rows stay out of normal carousels; preview-backed rows with full metadata are
  // kept because the player resolves their full-length stream on play.
  if (!allowShort && isShortTrack(track)) return false
  if (seen.ids.has(track.id)) return false
  return !seen.families.has(carouselFamilyKey(track))
}

function remember(track: Track, seen: SeenKeys): void {
  seen.ids.add(track.id)
  seen.families.add(carouselFamilyKey(track))
}

/** Local pool: liked tracks newest first, then library, saved online tracks, history and searches. */
function localCarouselPool(): Track[] {
  const library = useLibrary.getState()
  const onlineSaved = useOnlineTracks.getState().tracks
  const history = useHistory.getState().entries
  const search = useSearchHistory.getState().entries
  const likedAt = useLikes.getState().likedAt
  const liked = Object.keys(likedAt)
    .sort((a, b) => likedAt[b] - likedAt[a])
    .map((id) => library.tracksById?.[id])
    .filter((track): track is Track => Boolean(track))
  return [
    ...liked,
    ...library.tracks,
    ...onlineSaved,
    ...history.map((entry) => entry.track),
    ...search,
  ]
}

/**
 * Fresh local tracks for the carousel, related matches first and then the rest of the local
 * catalog. Dedupes by track id and normalized song family against the seed and `exclude`.
 */
export function collectLocalCarouselTracks(
  seed: Track,
  exclude: readonly Track[],
  limit: number,
): Track[] {
  if (limit <= 0) return []
  const allowShort = isShortTrack(seed)
  const seen = createSeen(seed, exclude)
  const out: Track[] = []
  const add = (track: Track | undefined): void => {
    if (out.length >= limit || !canAdd(track, seen, allowShort)) return
    remember(track, seen)
    out.push(track)
  }
  const pool = localCarouselPool()
  // Related / same-artist matches rank first.
  for (const candidate of findSimilarTracks(seed, pool, limit * 3)) add(candidate)
  // Then the rest of the user's own local catalog keeps the row going.
  for (const candidate of pool) {
    if (out.length >= limit) break
    add(candidate)
  }
  return out
}

/**
 * Fresh online tracks for the carousel: the language-aware autoplay continuation for the seed,
 * topped up with online similar tracks when the first pass is thin. Never throws and stops
 * silently when offline or aborted.
 */
export async function fetchOnlineCarouselTracks(
  seed: Track,
  exclude: readonly Track[],
  limit: number,
  signal?: AbortSignal,
): Promise<Track[]> {
  if (limit <= 0) return []
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return []
  if (signal?.aborted) return []
  const allowShort = isShortTrack(seed)
  const seen = createSeen(seed, exclude)
  const out: Track[] = []
  const collect = (raw: readonly Track[]): void => {
    for (const candidate of raw) {
      if (out.length >= limit) break
      if (!canAdd(candidate, seen, allowShort)) continue
      remember(candidate, seen)
      out.push(candidate)
    }
  }
  const avoid = [...exclude, seed]
  try {
    const autoplay = await fetchAutoplayTracks(seed, avoid, { signal })
    if (signal?.aborted) return []
    collect(autoplay)
    if (out.length < limit && !signal?.aborted) {
      const similar = await findOnlineSimilarTracks(
        seed,
        [...avoid, ...out],
        limit - out.length,
        signal,
      )
      if (signal?.aborted) return []
      collect(similar)
    }
  } catch {
    // Offline or provider failure: the local matches still keep the carousel useful.
  }
  return out
}
