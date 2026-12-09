import type { Track } from '@/data/types'

/**
 * Language inference for tracks, shared by the home discovery waves and the player's Smart Autoplay.
 * A "language" here is coarse on purpose: it only needs to keep an Uzbek / Russian / English session
 * from drifting into another language, so script plus a handful of Uzbek markers is enough.
 */

/** The language buckets a track can fall into, inferred from its script + a few Uzbek markers. */
export type TrackLanguage = 'uz' | 'ru' | 'en' | 'other'

/** A discovery filter: "all" blends every language, the others pin one. */
export type LanguageFilter = 'all' | TrackLanguage

const CYRILLIC_CHAR = /[\u0400-\u04FF]/
/** Uzbek Latin letters / digraphs plain Latin script does not reveal: o‘, g‘, oʻ, o', … */
const UZBEK_LATIN = /[ʻʼ’‘`´]|o['‘’ʻ`´]|g['‘’ʻ`´]/i
/** Common Uzbek words, so a plain-Latin Uzbek title (no o‘ / g‘) is still recognised. */
const UZBEK_WORDS =
  /\b(o['‘’ʻ`´]?zbek|ozbek|sevgi|muhabbat|sevaman|yulduz|yulduzim|qalb|dunyo|bahor|hayot|armon|bilan|uchun|jonim|dilim|dil|yurak|mening|sening|ishq|baxt|umid|qani|tong|oqshom|yor|yorim|ona|ota)\b/i
/** Uzbek name / group suffixes a Latin word boundary misses (Shohruhxon, Ummon guruhi, …). */
const UZBEK_SUFFIX = /(?:xon|guruhi|o['‘’ʻ`´]?g['‘’ʻ`´]?li|qizi)\b/i
const LATIN_CHAR = /[a-z]/i

/**
 * Classify a track by script first (Cyrillic → Russian), then Uzbek markers — apostrophes, a list of
 * common Uzbek words and Uzbek name/group suffixes — else Latin → English / other. Kept deliberately
 * conservative so a plain-Latin Uzbek upload is not mistaken for English and played in the English
 * wave.
 */
export function detectLanguage(track: Track): TrackLanguage {
  const hay = `${track.title} ${track.artist}`
  if (CYRILLIC_CHAR.test(hay)) return 'ru'
  if (UZBEK_LATIN.test(hay) || UZBEK_WORDS.test(hay) || UZBEK_SUFFIX.test(hay)) return 'uz'
  if (LATIN_CHAR.test(hay)) return 'en'
  return 'other'
}

/** True when a track may appear under the chosen filter ("all" lets every language through). */
export function matchesLanguage(track: Track, filter: LanguageFilter): boolean {
  return filter === 'all' || detectLanguage(track) === filter
}

/**
 * Nudge the online search toward a language, so a pinned filter is not drowned out by global hits.
 * The hint is skipped when the query already names the language, so "russian pop hits" is not
 * re-suffixed into "russian pop hits russian songs".
 */
export function withLanguageHint(query: string, filter: LanguageFilter): string {
  if (filter === 'uz') return /uzbek|o['‘’ʻ`´]?zbek/i.test(query) ? query : `${query} uzbek songs`
  if (filter === 'ru') return /russian|русск/i.test(query) ? query : `${query} russian songs`
  if (filter === 'en') return /english|англ/i.test(query) ? query : `${query} english songs`
  return query
}

/**
 * Round-robin interleave the given tracks by language, so no single language dominates the front of
 * the queue: the first-seen language keeps the lead, but every other language surfaces early and
 * regularly alongside it. A single-language list is returned untouched.
 */
export function blendByLanguage(tracks: Track[]): Track[] {
  const groups = new Map<TrackLanguage, Track[]>()
  for (const track of tracks) {
    const lang = detectLanguage(track)
    const bucket = groups.get(lang)
    if (bucket) bucket.push(track)
    else groups.set(lang, [track])
  }
  if (groups.size <= 1) return tracks
  const buckets = [...groups.values()]
  const blended: Track[] = []
  for (let i = 0; blended.length < tracks.length; i++) {
    for (const bucket of buckets) if (i < bucket.length) blended.push(bucket[i])
  }
  return blended
}

/** True when a track's title or artist mentions any of the given keywords (case-insensitive). */
export function trackMatchesKeywords(track: Track, keywords: readonly string[]): boolean {
  if (keywords.length === 0) return true
  const haystack = `${track.title} ${track.artist}`.toLowerCase()
  return keywords.some((kw) => haystack.includes(kw.toLowerCase()))
}

/** Punctuation/case-insensitive "title::artist" key, so the same song is deduped across providers. */
export function trackKey(track: Track): string {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  return `${norm(track.title)}::${norm(track.artist)}`
}
