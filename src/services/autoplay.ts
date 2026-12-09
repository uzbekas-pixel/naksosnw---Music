import type { Track } from '@/data/types'
import { searchOnline } from '@/services/discovery'
import { cleanTrackMetadata } from '@/services/trackMetadata'
import {
  detectLanguage,
  matchesLanguage,
  trackKey,
  withLanguageHint,
  type LanguageFilter,
} from '@/services/trackLanguage'
import { useSettings } from '@/store/settings'

/**
 * Smart Autoplay: keeps a session going when its queue runs out by pulling fresh online tracks that
 * match the last played track's artist *and* language. The match is deliberately strict on language —
 * an Uzbek session must keep playing Uzbek music, never drift into whatever the artist search happens
 * to surface globally.
 */

/** The spec asks Smart Autoplay to fetch 8–12 related tracks; a second query tops up to the minimum. */
export const AUTOPLAY_MIN = 8
const AUTOPLAY_MAX = 12
/** Wider than the final cut, so language filtering and de-duplication still leave enough to choose from. */
const AUTOPLAY_POOL = 20

/**
 * The language a Smart Autoplay session should continue in: the last track's own language, or — for a
 * track with no recognisable language (instrumental, transliterated title) — the UI language, so the
 * flow still lands on Uzbek / Russian / English hits instead of a language soup.
 */
export function autoplayLanguage(track: Track): LanguageFilter {
  const lang = detectLanguage(track)
  return lang === 'other' ? useSettings.getState().language : lang
}

/** The search terms for a top-up: the artist first, then "artist title" as a fallback for a thin result set. */
function autoplayQueries(track: Track): string[] {
  const { title, artist } = cleanTrackMetadata(track.title, track.artist)
  const name = artist || track.artist
  const queries: string[] = []
  if (name) queries.push(name)
  const seed = [name, title].filter(Boolean).join(' ').trim()
  if (seed && seed !== name) queries.push(seed)
  return queries.length > 0 ? queries : [track.artist || track.title]
}

/**
 * Related online tracks for a language- and artist-aware continuous queue. Given the last played
 * track, it searches by artist (nudged toward the track's language and filtered to it, so an Uzbek
 * session keeps playing Uzbek music), keeps only cleaned, same-language results, and drops anything
 * already heard (`avoid`: the current queue + recent history) or duplicated within the batch. Returns
 * up to 12 tracks — a second query tops the list up to 8 when the artist alone yields too few.
 */
export async function fetchAutoplayTracks(last: Track, avoid: readonly Track[] = []): Promise<Track[]> {
  const filter = autoplayLanguage(last)
  const excludeIds = new Set(avoid.map((t) => t.id))
  excludeIds.add(last.id)
  const excludeKeys = new Set(avoid.map(trackKey))
  excludeKeys.add(trackKey(last))
  const out: Track[] = []

  for (const query of autoplayQueries(last)) {
    if (out.length >= AUTOPLAY_MIN) break
    const raw = await searchOnline(withLanguageHint(query, filter), AUTOPLAY_POOL)
    for (const track of raw) {
      if (out.length >= AUTOPLAY_MAX) break
      if (excludeIds.has(track.id) || !matchesLanguage(track, filter)) continue
      const key = trackKey(track)
      if (excludeKeys.has(key)) continue
      excludeIds.add(track.id)
      excludeKeys.add(key)
      out.push(track)
    }
  }
  return out
}
