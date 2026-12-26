import type { Track } from '@/data/types'
import { hasDerivativeEdit, isGenericTrackTitle, trackIdentityKey, variantPenalty } from '@/services/trackMetadata'
import { matchesLanguage, trackKey, type LanguageFilter } from '@/services/trackLanguage'

/**
 * Shared quality gate and ranking helpers for every curated discovery section (Top, regional,
 * language, genre, mood, activity) and for Smart Autoplay continuations. One filter keeps every
 * section honest: a track must fit the section's language, be a real single (not a clip, remix,
 * compilation or odd-length upload), and keep the provider's popularity order — never a random
 * shuffle of unrelated rows.
 */

export interface CurationFilter {
  /** Language the section is pinned to; "all" accepts every language. */
  lang?: LanguageFilter
  /** Search query behind the section, so an explicit remix request keeps its remixes. */
  query?: string
}

/** Shortest / longest a genuine song may run; snippets and full albums fall outside. */
const MIN_SONG_SECONDS = 45
const MAX_SONG_SECONDS = 8 * 60

/** Wording that marks a compilation / playlist / full-album upload rather than a single song. */
const COMPILATION =
  /\b(full album|full ep|mixtape|compilation|non[- ]?stop|nonstop|mega ?mix|one hour|1 hour|\d+\s*hours|playlist|best of|top \d+|hits of|greatest hits|all songs|jukebox|radio show)\b/i

/**
 * Noisy / non-song upload wording that never belongs in a curated discovery section: hashtag
 * spam, shorts, reactions, karaoke, hour loops, mixes, podcasts, interviews, slowed/reverb edits,
 * teasers and snippets. Word boundaries keep real song words ("Remix" is handled separately).
 */
const SECTION_NOISE =
  /#\w+|\b(?:shorts?|reaction|reaksiya|реакция|karaoke|караоке|1\s*hour|one\s*hour|\d+\s*hours?|non[- ]?stop|nonstop|mix|podcast|interview|talk\s?show|slowed|reverb|nightcore|teaser|snippet|preview|loop|compilation|playlist|full\s+album)\b/i

/** True when the track is a clean, playable single that fits the section filter. */
export function isCuratedTrack(track: Track, filter: CurationFilter = {}): boolean {
  const lang = filter.lang ?? 'all'
  if (!matchesLanguage(track, lang)) return false
  const title = track.title ?? ''
  if (!title.trim() || isGenericTrackTitle(title)) return false
  // Translation / concert / genre re-uploads and other locale copies are never section material.
  if (variantPenalty(title) >= 80) return false
  const query = filter.query ?? ''
  if (hasDerivativeEdit(title) && !hasDerivativeEdit(query)) return false
  if (COMPILATION.test(title) || SECTION_NOISE.test(title)) return false
  const duration = track.duration
  if (typeof duration === 'number' && duration > 0 && (duration < MIN_SONG_SECONDS || duration > MAX_SONG_SECONDS)) {
    return false
  }
  return true
}

/**
 * Filter a provider pool down to clean section tracks, de-duplicated by both the exact song key
 * and the canonical song family, keeping the provider's popularity order intact.
 */
export function curateTracks(tracks: readonly Track[], filter: CurationFilter = {}): Track[] {
  const seen = new Set<string>()
  const out: Track[] = []
  for (const track of tracks) {
    if (!isCuratedTrack(track, filter)) continue
    const key = trackKey(track)
    const family = trackIdentityKey(track.artist, track.title)
    if (seen.has(key) || seen.has(family)) continue
    seen.add(key)
    seen.add(family)
    out.push(track)
  }
  return out
}
