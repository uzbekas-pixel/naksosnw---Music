import type { Track } from '@/data/types'
import { searchOnline } from '@/services/discovery'
import { cleanTrackMetadata, normalizeArtist, trackIdentityKey, variantPenalty } from '@/services/trackMetadata'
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
 * to surface globally. Within that language, the batch is biased toward popular, clean hits and the
 * seed's own artists, and a song already in the queue can never come back as a translation / concert /
 * sequel re-upload of itself.
 */

/** The spec asks Smart Autoplay to fetch 8–12 related tracks; a second query tops up to the minimum. */
export const AUTOPLAY_MIN = 8
const AUTOPLAY_MAX = 12
/** Wider than the final cut, so popularity ranking and filtering still leave enough to choose from. */
const AUTOPLAY_POOL = 24

/** Shortest / longest a genuine song may run; a snippet, a preview or a full album falls outside. */
const MIN_SONG_SECONDS = 45
const MAX_SONG_SECONDS = 8 * 60

/** How many tracks one artist may contribute in a row before the batch is forced to widen out. */
export const MAX_ARTIST_RUN = 2

/** Wording that marks a compilation / full-album / hour-long upload rather than a single track. */
const NOVELTY =
  /\b(full album|full ep|mixtape|compilation|non[- ]?stop|mega ?mix|one hour|1 hour|\d+\s*hours)\b/i

/**
 * The canonical song family of a track — same artist plus normalized core title, with translation,
 * concert and sequel re-uploads already folded onto the original. Two tracks sharing it are the same
 * song, so autoplay must never queue both.
 */
function songFamily(track: Track): string {
  return trackIdentityKey(track.artist, track.title)
}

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

/** Whether a track's duration rules it out as a single (a snippet / preview, or a full album). */
function isOutlierDuration(track: Track): boolean {
  const duration = track.duration
  return typeof duration === 'number' && (duration < MIN_SONG_SECONDS || duration > MAX_SONG_SECONDS)
}

/**
 * How good a candidate is as an autoplay continuation. A track credited to one of the seed's own
 * artists is by far the closest match, a normal-length song beats an off-length one, and a
 * compilation / hour-long upload is sunk. A translation / concert / genre marker that survived
 * cleaning (`variantPenalty`) is subtracted too, so a cleaner original outranks its live or clipped
 * re-upload. The score is only ever compared; equal scores keep the search's own order (the sort is
 * stable), so the provider's popularity ranking still breaks ties.
 */
function candidateScore(track: Track, seedArtists: readonly string[]): number {
  const artist = normalizeArtist(track.artist)
  const related =
    artist.length > 0 && seedArtists.some((seed) => seed && (artist === seed || artist.includes(seed) || seed.includes(artist)))
  let score = (related ? 100 : 0) - variantPenalty(track.title)
  const duration = track.duration
  if (typeof duration === 'number') score += duration >= MIN_SONG_SECONDS && duration <= MAX_SONG_SECONDS ? 10 : -60
  if (NOVELTY.test(track.title)) score -= 30
  return score
}

/**
 * Related online tracks for a language- and artist-aware continuous queue. Given the last played
 * track, it searches by artist (nudged toward the track's language and filtered to it, so an Uzbek
 * session keeps playing Uzbek music), then ranks the batch so the seed's own artists and clean,
 * normal-length songs rise while snippets, compilations, translations and odd-length uploads sink —
 * with the provider's own popularity order as the tiebreak, so well-known hits lead.
 *
 * Anti-repeat is strict: any track whose *song family* (artist + normalized core title) already
 * appears in `avoid` (the current queue + recent history) or earlier in this batch is dropped, and a
 * single artist is capped at {@link MAX_ARTIST_RUN} tracks in a row so the continuation does not
 * collapse into one artist's discography — deferred candidates of that artist backfill only if the
 * batch would otherwise fall short of the minimum. Returns up to 12 tracks; a second query tops the
 * list up to 8. The search itself is SWR-cached, so re-running it for the same artist costs nothing.
 */
export async function fetchAutoplayTracks(last: Track, avoid: readonly Track[] = []): Promise<Track[]> {
  const filter = autoplayLanguage(last)
  const seedArtists = [normalizeArtist(last.artist)].filter(Boolean)
  const excludeIds = new Set(avoid.map((t) => t.id))
  excludeIds.add(last.id)
  const excludeKeys = new Set(avoid.map(trackKey))
  excludeKeys.add(trackKey(last))
  // Song families already in play are off-limits: a translation, concert or sequel of a song already
  // queued must never come back as if it were a new track.
  const families = new Set([...avoid, last].map(songFamily))
  // The consecutive same-artist run is seeded by the last played track, so the cap spans the hand-off.
  let runArtist = normalizeArtist(last.artist)
  let run = 1
  const out: Track[] = []
  const deferred: Track[] = []

  const accept = (track: Track) => {
    excludeIds.add(track.id)
    excludeKeys.add(trackKey(track))
    families.add(songFamily(track))
    const artist = normalizeArtist(track.artist)
    if (artist && artist === runArtist) run += 1
    else {
      runArtist = artist
      run = 1
    }
    out.push(track)
  }

  for (const query of autoplayQueries(last)) {
    if (out.length >= AUTOPLAY_MIN) break
    const raw = await searchOnline(withLanguageHint(query, filter), AUTOPLAY_POOL)
    const ranked = raw
      .filter(
        (track) =>
          !excludeIds.has(track.id) &&
          matchesLanguage(track, filter) &&
          // A translation / locale re-upload is the same song in another language — never queue it.
          variantPenalty(track.title) < 80,
      )
      .sort((a, b) => candidateScore(b, seedArtists) - candidateScore(a, seedArtists))
    for (const track of ranked) {
      if (out.length >= AUTOPLAY_MAX) break
      if (isOutlierDuration(track) || NOVELTY.test(track.title)) continue
      const key = trackKey(track)
      if (excludeKeys.has(key) || families.has(songFamily(track))) continue
      const artist = normalizeArtist(track.artist)
      if (artist && artist === runArtist && run >= MAX_ARTIST_RUN) {
        deferred.push(track)
        continue
      }
      accept(track)
    }
  }

  // Preferred diversity over volume, but never return an empty queue: backfill with the same artist's
  // deferred tracks (still family-deduped) when a thin result set cannot offer anyone else.
  if (out.length < AUTOPLAY_MIN) {
    for (const track of deferred) {
      if (out.length >= AUTOPLAY_MAX) break
      if (families.has(songFamily(track))) continue
      accept(track)
    }
  }
  return out
}
