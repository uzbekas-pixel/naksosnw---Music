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
 * Every parenthetical / bracketed group and every trailing subtitle / soundtrack / format tail is
 * dropped unconditionally — "(From \"Pocahontas\")", "(Girls)", "(feat. X)", "(Official Audio)",
 * "(Remastered)", "(Live)", " - Remix" and " - Original Motion Picture Soundtrack" all go — so a row
 * reads as the song's own name. A title is never emptied by the strip: a row that was nothing but
 * tags keeps its original text.
 */

/** Emoji, pictographs, their variation selectors, skin-tone modifiers, ZWJ and flag letters. */
const EMOJI =
  /(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u{FE0E}|\u{FE0F}|\u200D|[\u{1F1E6}-\u{1F1FF}])/gu

/** A bracketed group — (…), […], 【…】 or （…）. */
const BRACKETS = /\([^()]*\)|\[[^[\]]*\]|【[^】]*】|（[^）]*）/g

/**
 * A trailing " - subtitle / soundtrack / variant" clause that is metadata, not the song's name:
 * ' - From "Pocahontas"', ' - From "Alice Through the Looking Glass"', ' - Original Motion Picture
 * Soundtrack', ' - Live', ' - Remix', ' - Remastered'. The clause is dropped whole, so
 * 'Colors of the Wind - From "Pocahontas"' reads just 'Colors of the Wind'. The dash must be
 * space-separated (never a hyphen inside a word) and the tail must open with a known subtitle marker,
 * so a real title such as "Song - Part 2" is left untouched.
 */
const SUBTITLE_TAIL =
  /\s+[-–—]\s+(?:from\b|original\b|soundtrack\b|motion\s+picture\b|broadway\b|\bost\b|\btheme\b|\blive\b|\bremix\b|\bremaster(?:ed)?\b|\bacoustic\b|\bradio\s+edit\b|\bextended\b|\binstrumental\b|\bkaraoke\b|\bdemo\b|\bbonus\s+track\b|\b(?:single|album|deluxe|explicit|clean)\s+version\b|\bfeat\b|\bft\b)[\s\S]*$/i

/** Wording that advertises a low-quality derivative edit the original should be preferred over. */
const DERIVATIVE_EDIT =
  /\b(remix|cover|slowed|reverb|nightcore|sped[ -]?up|speed[ -]?up|8d|bass[ -]?boosted|karaoke|instrumental|live|mashup|medley|extended)\b/i

/** The same words, global, for stripping them out of a title (see {@link normalizeBaseTitle}). */
const DERIVATIVE_EDIT_GLOBAL =
  /\b(remix|cover|slowed|reverb|nightcore|sped[ -]?up|speed[ -]?up|8d|bass[ -]?boosted|karaoke|instrumental|live|mashup|medley|extended)\b/gi

/** A "feat." / "ft." / "featuring" credit — bracketed or trailing. Identity noise, not a title. */
const FEAT_CLAUSE = /[([]\s*(?:feat|ft|featuring)\b[^)\]]*[)\]]|\b(?:feat|ft|featuring)\b\.?\s+[^,|–—]*$/gi

/** A release year inside a bracket, e.g. "(2024)". */
const BRACKETED_YEAR = /[([{【（]\s*(?:19|20)\d{2}\s*[)\]】）}]/g

/** A standalone trailing release year ("… 2024"), stripped only when a name remains before it. */
const TRAILING_YEAR = /\s*[-–—|·•,]?\s*20[0-2]\d\s*$/

/** A "// comment" tail providers append ("… // Official Audio"). */
const COMMENT_TAIL = /\/\/.*$/

/** A " | …" separator tail ("… | Official Audio", "… | Prevod"): everything from the first pipe is dropped. */
const PIPE_TAIL = /\s*\|\s*[\s\S]*$/

/**
 * A trailing "|" / dash clause that is a variant tag rather than the song itself — a translated
 * upload ("… | Prevod"), a concert recording ("… | Концерт в Праге 02.05") or a genre stamp
 * ("… | жанр ШАНСОН"). The clause is dropped whole; a plain "Artist - Title" (no marker) is kept, since
 * dashes must be space-separated here so a hyphen inside a word is never eaten.
 */
const VARIANT_TAIL =
  /(?:\s*\|\s*|\s+[–—-]\s+)[^|]*?(?:prevod|prijevod|перевод|translat|subtitl|субтитр|srpskom|srpski|bosanski|hrvatski|shanson|шансон|жанр|genre|в праге|на концерте|концерт|concert|live|\bbhs\b|supported|\b\d{1,2}[./-]\d{1,2}\b)[^|]*$/i

/** A bare trailing marker phrase with no separator ("… (Bosanski Prijevod) BHS supported"). */
const VARIANT_TRAILING = /\s+(?:bhs|supported)(?:\s+(?:bhs|supported|version|audio|video))*\s*$/i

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
 * Strip release/SEO noise from a raw title: every bracketed tag, pipe and `//` tails, a trailing
 * " - subtitle / soundtrack / variant" clause, promo suffixes, a trailing release year, emojis and
 * doubled whitespace. A title is never emptied: when stripping would leave nothing, the original
 * text is kept so a caller always has something to show.
 */
export function cleanTrackTitle(raw: string): string {
  const source = raw.normalize('NFC')
  if (!source.trim()) return ''

  let s = source
    .replace(EMOJI, ' ')
    // Every bracket group goes, unconditionally — "(From \"Pocahontas\")", "(Girls)", "(feat. X)",
    // "(Official Audio)", "(Remastered)", "(Live)": a title never keeps its parentheses.
    .replace(BRACKETS, ' ')
    .replace(FEAT_CLAUSE, ' ')
    .replace(BRACKETED_YEAR, ' ')
    .replace(COMMENT_TAIL, ' ')
    .replace(PIPE_TAIL, ' ')
    .replace(SUBTITLE_TAIL, ' ')
    .replace(VARIANT_TAIL, ' ')
    .replace(VARIANT_TRAILING, ' ')

  // One title can stack several promo tails ("… Hit Premyera"), so keep peeling until it settles.
  let peeled = s
  do {
    s = peeled
    peeled = s.replace(PROMO_STRONG, ' ').replace(PROMO_WEAK, ' ')
  } while (peeled !== s)
  s = peeled

  const withoutYear = s.replace(TRAILING_YEAR, ' ').trim()
  if (withoutYear) s = withoutYear

  // Never return an empty title: a row that was nothing but tags keeps its original text.
  return tidy(s) || tidy(source)
}

/**
 * A trailing "feat." / "ft." / "featuring" credit — collapsed to the primary artist. Any bracketed
 * credit is already gone, so only a bare, unbracketed one is matched here.
 *
 * A bare "&" is deliberately NOT split here: the displayed artist credit keeps its full text.
 * Aggregation uses `parseArtists` in `lib/artists.ts`, which splits ordinary collaborations while
 * preserving known duo / group names ("ARTIK & ASTI", "Miyagi & Andy Panda", "Simon & Garfunkel").
 * The fallback lyrics lookup narrows a generic "&" credit to its first artist (see `primaryArtist`
 * in `services/lyrics.ts`).
 */
const ARTIST_CREDIT = /\s*(?:\bfeat(?:uring)?\b\.?|\bft\b\.?)\s*[\s\S]*$/i

/** Clean an artist / channel name: drop " - Topic" / VEVO filler, emojis, brackets and collab credits. */
export function cleanArtistName(raw?: string): string {
  const source = (raw ?? '').normalize('NFC').trim()
  if (!source) return ''
  const cleaned = tidy(
    source
      .replace(EMOJI, ' ')
      .replace(TOPIC_CHANNEL, '')
      .replace(VEVO_SUFFIX, '$1')
      // Every bracket group goes, exactly as for a title.
      .replace(BRACKETS, ' ')
      .replace(COMMENT_TAIL, ' ')
      // Collapse a trailing "feat." / "ft." credit to the primary artist ("A feat. B" → "A"); a bare
      // "&" is kept, so real duos stay intact (see `ARTIST_CREDIT`).
      .replace(ARTIST_CREDIT, ' '),
  )
  // A name that was nothing but a credit keeps its original text rather than vanishing.
  return cleaned || tidy(source)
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

/* ----------------------------------- canonical identity / dedupe -------------------------------- */

/** Uzbek apostrophes, unified away so o', o‘, oʻ and o’ all compare equal. */
const APOSTROPHES = /[ʻʼ'’‘`´]/g

/**
 * Fold a string to a comparison key: NFD-decompose and drop diacritics, unify Uzbek apostrophes,
 * lowercase, then collapse every run of punctuation/space to a single space. So "Gəl Gözəlim",
 * "GƏL GÖZƏLİM" and "Gəl  Gözəlim!!" all land on the same canonical form.
 */
function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(APOSTROPHES, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Known duo/group acts written with `&` — kept whole by artist aggregation and query fallbacks. */
const KNOWN_AMPERSAND_GROUPS = new Set(['simon garfunkel', 'artik asti', 'miyagi andy panda'])

/** True when a credit names a known ampersand duo/group rather than two collaborating artists. */
export function isKnownAmpersandGroupName(name: string): boolean {
  return KNOWN_AMPERSAND_GROUPS.has(fold(cleanArtistName(name)))
}

/** The performing artist reduced to a canonical, punctuation- and case-insensitive key. */
export function normalizeArtist(artist: string): string {
  return fold(cleanArtistName(artist))
}

/**
 * A trailing sequel / part marker folded away before the core key is compared, so "Буйно голова",
 * "Буйно Голова 2" and "Буйно Голова (Part 2)" all collapse onto one song family. Deliberately
 * limited to a small trailing number (optionally behind "part / pt / vol / # / №") so a release year
 * ("… 2024") or a longer number baked into a real name ("Blink 182") is left untouched.
 */
const SEQUEL_TAIL = /(?:\s*[#№]\s*\d{1,2}|\s+(?:part|pt|volume|vol)\.?\s*\d{1,2}|\s+\d{1,2})\s*$/i

/**
 * The core song title of the canonical identity key. Release/SEO scaffolding and "feat." clutter are
 * already gone after `cleanTrackTitle`; the low-quality derivative descriptors ("remix", "cover",
 * "slowed", "reverb", "8d", "bass boosted", "karaoke", "instrumental", "live") and a trailing
 * sequel / part number are additionally stripped so a song, its noisy re-uploads and its next
 * instalment share one key. Pass `keepDerivative` when the user's query explicitly asked for one of
 * those edits, so originals and edits stay distinct.
 */
export function normalizeCoreTitle(title: string, keepDerivative = false): string {
  const base = fold(cleanTrackTitle(title))
  const core = keepDerivative ? base : fold(base.replace(DERIVATIVE_EDIT_GLOBAL, ' '))
  return core.replace(SEQUEL_TAIL, '').trim()
}

/** The canonical identity of a track: `normalizeArtist(artist) + '::' + normalizeCoreTitle(title)`. */
export function trackIdentityKey(artist: string, title: string, keepDerivative = false): string {
  return `${normalizeArtist(artist)}::${normalizeCoreTitle(title, keepDerivative)}`
}

/** Uploads whose durations are within this many seconds are treated as the same recording. */
export const DUPLICATE_WINDOW_SECONDS = 10

/** The fields a duplicate check needs. */
export interface TrackIdentity {
  title: string
  artist: string
  duration?: number
}

/**
 * Whether two tracks are the same song: identical canonical keys, and durations within
 * {@link DUPLICATE_WINDOW_SECONDS} (a missing duration on either side counts as a match, since it
 * cannot disprove one). This is what keeps "Gəl Gözəlim (bass)" 3:45 and "Gəl Gözəlim" 3:49 — the
 * same recording under two uploads — from showing as two rows.
 */
export function isSameTrack(a: TrackIdentity, b: TrackIdentity, keepDerivative = false): boolean {
  if (trackIdentityKey(a.artist, a.title, keepDerivative) !== trackIdentityKey(b.artist, b.title, keepDerivative)) {
    return false
  }
  const da = a.duration ?? 0
  const db = b.duration ?? 0
  return !da || !db || Math.abs(da - db) <= DUPLICATE_WINDOW_SECONDS
}

/** Whether a title advertises a derivative edit (a remix, cover, slowed/reverb edit, karaoke…). */
export function hasDerivativeEdit(text: string): boolean {
  return DERIVATIVE_EDIT.test(text)
}

/** A translation / locale tag — the same song re-uploaded in another language, never the studio pick. */
const TRANSLATION_MARK =
  /prevod|prijevod|preved|перевод|перевед|translat|traducc|subtitl|субтитр|\bbhs\b|srpskom|srpski|bosanski|hrvatski/i

/** A concert / live recording or a genre tag — a non-studio variant of the song. */
const VARIANT_LIVE_GENRE =
  /\blive\b|\bconcert\b|концерт|в праге|на концерте|\bgenre\b|жанр|shanson|шансон|\bverzija\b/i

/**
 * How strongly a title reads as a translation / concert / genre re-upload rather than the studio song:
 * a translation or locale tag is the strongest (it is literally the same song in another language), a
 * concert / live or genre tag weaker. Smart Autoplay uses this to drop or sink such rows below clean
 * originals. Returns 0 when no marker is present.
 *
 * This runs on the *cleaned* title, so it only catches markers that survived `cleanTrackTitle` — a
 * bare "live" / "concert" / "жанр" that was not set off by a bracket or a separator. Markers that
 * cleaning already removed have instead folded the upload onto the original's song family, where the
 * Smart Autoplay family cooldown catches it.
 */
export function variantPenalty(text: string): number {
  if (TRANSLATION_MARK.test(text)) return 80
  if (VARIANT_LIVE_GENRE.test(text)) return 35
  return 0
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
