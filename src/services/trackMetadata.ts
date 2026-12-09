/**
 * Centralised track metadata sanitiser.
 *
 * Every provider we pull music from — the local yt-dlp backend, public Invidious / Piped, Deezer,
 * iTunes, Audius — and the file importer hand back noisy, SEO-stuffed strings:
 *
 *     "Artist - Title (Official Video) [4K]"   "Song | Official Audio // premier"
 *     "Хит 2024 ❤️ Премьера"                    "Best Romantic Uzbek Pop Hits Collection"
 *
 * This module is the single place that turns those into a clean `{ title, artist }` pair, so the UI,
 * the play queue, imported playlists and the lyrics lookup all show — and search — the same clean
 * names. It is intentionally dependency-free (strings / regex only) so it bundles cleanly into both
 * the browser client and the Node middleware (`server/musicApi.ts`, via `services/youtubeFilter.ts`).
 *
 * Meaningful musical qualifiers — "(feat. X)", "(Remix)", "(Acoustic)" — are deliberately preserved:
 * only release/SEO scaffolding is dropped.
 */

/** Emoji, pictographs, their variation selectors, skin-tone modifiers, ZWJ and flag letters. */
const EMOJI =
  /(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u{FE0E}|\u{FE0F}|\u200D|[\u{1F1E6}-\u{1F1FF}])/gu

/** A bracketed group — (…), […], 【…】 or （…）. */
const BRACKETS = /\([^()]*\)|\[[^[\]]*\]|【[^】]*】|（[^）]*）/g

/**
 * Wording inside a bracket that marks it as release scaffolding, so the whole group is dropped.
 * `feat` / `ft` / `remix` are deliberately absent — those are meaningful qualifiers that must
 * survive ("(feat. X)", "(Remix)"), while "(Official Audio)", "(Live …)", "(Konsert Version …)"
 * and the like go.
 */
const BRACKET_NOISE =
  /\bofficial\b|\blyric(?:s)?\b|\bvideo\b|\baudio\b|visuali[sz]er|\bmv\b|\bhq\b|\bhd\b|\b4k\b|\b8k\b|kbps|\bprod\.?\b|remaster|sped[ -]?up|slowed|reverb|nightcore|karaoke|караоке|\bversion\b|konsert|concert|концерт|\blive\b|performance|сериал|фильм|саундтрек|\bclip\b|клип|премьера|premyera/i

/** A bracket that holds nothing but a bitrate ("320kbps", "[128 kbps]"). */
const BITRATE_ONLY = /^[([]?\s*\d{2,4}\s*kbps\s*[)\]]?$/i

/** A release year inside a bracket, e.g. "(2024)". */
const BRACKETED_YEAR = /[([{【（]\s*(?:19|20)\d{2}\s*[)\]】）}]/g

/** A standalone trailing release year ("… 2024"), stripped only when a name remains before it. */
const TRAILING_YEAR = /\s*[-–—|·•,]?\s*20[0-2]\d\s*$/

/** A "// comment" tail providers append ("… // Official Audio"). */
const COMMENT_TAIL = /\/\/.*$/

/** A "| <noise>" SEO tail ("… | Official Audio"). */
const PIPE_TAIL =
  /\s*\|\s*(?:official|lyric\w*|audio|video|music|hd|hq|4k|new|hit|premyera|премьера|клип|subscribe)\b.*$/i

/** Unambiguous promo tails, safe to drop even when only space-separated. */
const PROMO_STRONG =
  /[\s–—|·•,:/-]+(?:premyera|премьера|premiere|premiera|new music|new song|new video|new hit|official (?:audio|video)|videoclip|клип|премьера клипа)\s*$/i

/** Ambiguous promo words — dropped only when set off by a real separator, never a bare space. */
const PROMO_WEAK = /[–—|·•,:/-]+\s*(?:hit|хит|new|official|music|clip|hd|4k|8k)\s*$/i

/** An "Artist - Title" shape, used to strip an artist prefix the title repeats. */
const ARTIST_TITLE = /^(.{1,60}?)\s+[-–—]\s+(.+)$/

/** A YouTube auto-channel suffix ("AGA - Topic") and a Vevo artist channel ("AdeleVEVO"). */
const TOPIC_CHANNEL = /\s*-\s*Topic$/i
const VEVO_SUFFIX = /(\p{L})VEVO$/iu

/** Collapse whitespace and trim stray leading/trailing separators and punctuation. */
function tidy(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .replace(/^[\s–—_.,:;!?'"`|·•-]+/, '')
    .replace(/[\s–—_.,:;!?'"`|·•-]+$/, '')
    .trim()
}

/**
 * Strip release/SEO noise from a raw title: bracketed tags, pipe and `//` tails, promo suffixes,
 * a trailing release year, emojis and doubled whitespace. Returns an empty string when nothing
 * meaningful survives, so a caller can drop a pure-spam row (`isGenericTrackTitle`).
 */
export function cleanTrackTitle(raw: string): string {
  const source = raw.normalize('NFC')
  if (!source.trim()) return ''

  let s = source
    .replace(EMOJI, ' ')
    .replace(BRACKETS, (group) => (BRACKET_NOISE.test(group) || BITRATE_ONLY.test(group) ? ' ' : group))
    .replace(BRACKETED_YEAR, ' ')
    .replace(COMMENT_TAIL, ' ')
    .replace(PIPE_TAIL, ' ')

  // One title can stack several promo tails ("… Hit Premyera"), so keep peeling until it settles.
  let peeled = s
  do {
    s = peeled
    peeled = s.replace(PROMO_STRONG, ' ').replace(PROMO_WEAK, ' ')
  } while (peeled !== s)
  s = peeled

  const withoutYear = s.replace(TRAILING_YEAR, ' ').trim()
  if (withoutYear) s = withoutYear

  return tidy(s)
}

/** Clean an artist / channel name: drop " - Topic" / VEVO filler, emojis and bracketed noise. */
export function cleanArtistName(raw?: string): string {
  const source = (raw ?? '').normalize('NFC').trim()
  if (!source) return ''
  return tidy(
    source
      .replace(EMOJI, ' ')
      .replace(TOPIC_CHANNEL, '')
      .replace(VEVO_SUFFIX, '$1')
      .replace(BRACKETS, (group) => (BRACKET_NOISE.test(group) || BITRATE_ONLY.test(group) ? ' ' : group))
      .replace(COMMENT_TAIL, ' '),
  )
}

/** Lowercase and keep only letters/digits, for a punctuation-insensitive name comparison. */
function nameKey(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

/** Drop an "Artist - " prefix the title repeats, when the artist is already known from metadata. */
function stripArtistPrefix(title: string, artist: string): string {
  if (!title || !artist) return title
  const match = ARTIST_TITLE.exec(title)
  if (!match || nameKey(match[1]) !== nameKey(artist)) return title
  return tidy(match[2]) || title
}

/**
 * The clean `{ title, artist }` pair for a track. Besides sanitising each field, it removes a
 * duplicated artist prefix, so a Deezer row "Konsta - Yulduzim" with artist "Konsta" reads just
 * "Yulduzim".
 */
export function cleanTrackMetadata(title: string, artist?: string): { title: string; artist: string } {
  const cleanTitle = cleanTrackTitle(title)
  const cleanArtist = cleanArtistName(artist)
  return { title: stripArtistPrefix(cleanTitle, cleanArtist), artist: cleanArtist }
}

/** Descriptor words that, on their own, describe a compilation rather than a song. */
const GENERIC_WORDS = new Set([
  'music', 'song', 'songs', 'hit', 'hits', 'top', 'best', 'new', 'latest', 'trending', 'viral',
  'popular', 'greatest', 'golden', 'classic', 'old', 'romantic', 'love', 'summer', 'winter', 'chill',
  'mood', 'vibes', 'mix', 'mixtape', 'collection', 'playlist', 'compilation', 'nonstop', 'non', 'stop',
  'dj', 'party', 'dance', 'club', 'deep', 'house', 'pop', 'rock', 'rap', 'hip', 'hop', 'uzbek',
  'russian', 'english', 'turkish', 'arabic', 'indian', 'hindi', 'indie', 'remix', 'remixes', 'vol',
  'volume', 'part', 'музыка', 'песня', 'песни', 'сборник', 'хит', 'хиты', 'новинка', 'новинки',
  'лучшие', 'лучший', 'самые', 'узбекские', 'русские', 'узбекский', 'русский', 'клип', 'клипы',
  'премьера', 'premyera',
])

/** Words that mark a title as a *collection* — required before a descriptor title is dropped. */
const COMPILATION_MARKERS = new Set([
  'hit', 'hits', 'top', 'best', 'new', 'latest', 'trending', 'viral', 'popular', 'greatest', 'golden',
  'mix', 'mixtape', 'collection', 'playlist', 'compilation', 'nonstop', 'сборник', 'хит', 'хиты',
  'новинки', 'лучшие', 'лучший', 'самые',
])

/**
 * True when a cleaned title is pure compilation / SEO filler with no real song name — the
 * providers' "Best Romantic Uzbek Pop Hits Collection"-style spam. A title is only dropped when it
 * is three or more words, *all* of them generic descriptors, and at least one is a collection
 * marker; a short or half-real title ("Love Song") is always kept.
 */
export function isGenericTrackTitle(title: string): boolean {
  const words = title
    .toLowerCase()
    .replace(EMOJI, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return true
  if (words.length < 3) return false
  if (!words.every((word) => GENERIC_WORDS.has(word))) return false
  return words.some((word) => COMPILATION_MARKERS.has(word))
}
