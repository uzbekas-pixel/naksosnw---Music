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

/** Hashtag tokens ("#spanish", "#slowed", "#remix") — SEO noise. Digit-only tags like "#2" are kept. */
const HASHTAG = /(^|\s)#\p{L}[\p{L}\p{N}_]*/gu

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

/** A "feat." / "ft." / "featuring" credit — kept in the displayed title, dropped from identity keys. */
const FEAT_CLAUSE = /[([]\s*(?:feat|ft|featuring)\b[^)\]]*[)\]]|\b(?:feat|ft|featuring)\b\.?\s+[^,|–—]*$/gi

/** Bracketed featuring credits and explicit "(Remix)" versions kept in the displayed title. */
const PRESERVE_BRACKET =
  /[([]\s*(?:(?:feat(?:uring)?|ft)\b[^)\]]*|[^)\]]*\bremix\b[^)\]]*)[)\]]/gi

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
 * Upload / portal / label prefixes that announce a source rather than name the artist or song:
 * "МУЗ.ЛИТ: Navai", "МУЗОН: …", "MP3: …", "ZAYCEV: …", "HIT: …", "EXCLUSIVE - …", "[OFFICIAL] …".
 * Only stripped when a separator (colon, pipe, dash, slash) or wrapping brackets set the tag apart,
 * so a real artist word ("New Order", "Top Cats") is never eaten.
 */
const PREFIX_WORDS =
  '(?:муз\\.?\\s*лит|музлит|музон|muzofond|zaycev(?:\\.net)?|zaycevnet|mp3|hits?|top|new|exclusive|premiere|premier|premyera|premiera|премьера|official(?:\\s+(?:audio|video|music))?|официальный|audio|video|music|songs?|sound|lyrics?|lyric\\s+video|hd|hq|4k|8k|clips?|vid|mv|скачать|download|slushat|слушать|listen|online|онлайн|трек|треки|track)'

const PREFIX_TAG = new RegExp(
  `^(?:(?:\\(|\\[|【)\\s*${PREFIX_WORDS}\\s*(?:\\)|\\]|】)|${PREFIX_WORDS}(?![\\p{L}\\p{N}])\\s*(?::|：|\\||[-–—/]))\\s*`,
  'iu',
)

/** Peel stacked noisy prefixes ("HIT: МУЗ.ЛИТ: Navai" → "Navai") without ever emptying the value. */
function stripNoisePrefixes(value: string): string {
  let current = value
  for (let i = 0; i < 4; i++) {
    const next = tidy(current.replace(PREFIX_TAG, ''))
    if (!next || next === current) break
    current = next
  }
  return current || value
}

/** Noisy / abbreviated upload tags stripped when they sit as a trailing suffix ("Qizim lyrc"). */
const NOISY_TAG =
  '(?:lyrc|lrcs?|lyr|lyrics?|lyricvideos?|karaoke|clips?|vids?|videos?|mvs?|audio|hq|hd|4k|8k|official|клип|караоке|видеоклип)'
const TRAILING_NOISY = new RegExp(`[\\s\\-–—|,:·•/]*(?<![\\p{L}\\p{N}])${NOISY_TAG}\\s*$`, 'iu')

/**
 * Drop trailing noisy upload tags ("qizim lyrc" → "qizim", "Song Official Audio" → "Song") while
 * keeping genuine words intact: a title that is only a tag ("Audio") keeps its original text, and a
 * tag inside a real word ("Videotape") is never touched.
 */
function stripNoisyTags(value: string): string {
  let current = value
  for (let i = 0; i < 8; i++) {
    const next = tidy(current.replace(TRAILING_NOISY, ' '))
    if (!next || next === current) break
    current = next
  }
  return current || value
}

/** Short all-caps tokens that are real names, not shouting ("DJ", "MC", "TV"), stay uppercase. */
const KEEP_UPPER_TOKENS = new Set(['dj', 'mc', 'vj', 'tv', 'uk', 'us', 'ai', 'ii', 'iii', 'iv', 'xo'])

/**
 * Normalise casing across names and titles: mixed-case names ("Navai", "iPhone") stay as written;
 * all-lower or all-uppercase words ("navai", "NAVAI", "qizim") become Title Case. Short all-caps
 * acronyms and known two-letter tokens stay uppercase.
 */
function normalizeCasing(value: string): string {
  return value.replace(/[\p{L}\p{N}][\p{L}\p{N}'’`ʻʼ-]*/gu, (word) => {
    if (!/\p{L}/u.test(word)) return word
    const letters = word.replace(/[^\p{L}]/gu, '')
    const hasUpper = /\p{Lu}/u.test(letters)
    const hasLower = /\p{Ll}/u.test(letters)
    if (hasUpper && hasLower) return word
    const lower = word.toLocaleLowerCase()
    if (hasUpper && !hasLower && letters.length <= 3) return word
    if (KEEP_UPPER_TOKENS.has(lower)) return word.toLocaleUpperCase()
    return lower.replace(/(^|[-‐‑–—])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toLocaleUpperCase())
  })
}

/**
 * Strip release/SEO noise from a raw title: noisy prefixes, every bracketed tag, pipe and `//`
 * tails, a trailing " - subtitle / soundtrack / variant" clause, promo suffixes, trailing noisy
 * tags ("lyrc", "hq", "official"…), a trailing release year, emojis and doubled whitespace. A
 * title is never emptied: when stripping would leave nothing, the original text is kept.
 */
/** A raw audio filename extension left on a title by a local file or re-upload. */
const FILENAME_EXT = /\.(?:mp3|m4a|aac|wav|flac|ogg|opus|webm|mp4|mkv)(?=\s|$)/i
/** A leading track number from a raw filename ("01. Song", "03 - Song", "2) Song"). */
const LEADING_TRACK_NUMBER = /^\s*\d{1,2}\s*[.)\-–—]\s+/

/**
 * Strip raw filename artifacts (extensions, `Artist_-_Title` joins and leftover underscores) so a
 * local file or a re-upload from a file name reads as a clean title. The `Artist_-_Title` shape
 * keeps the part after the separator, matching how `cleanArtistName` keeps the part before it.
 */
function stripFilenameNoise(value: string): string {
  let current = value.replace(FILENAME_EXT, ' ')
  if (/_-_/.test(current)) current = current.split(/_-_/).pop() ?? current
  return current.replace(/_+/g, ' ').replace(LEADING_TRACK_NUMBER, ' ')
}

export function cleanTrackTitle(raw: string): string {
  const source = raw.normalize('NFC')
  if (!source.trim()) return ''
  const prefixed = stripNoisePrefixes(stripFilenameNoise(source))

  // Legitimate featuring credits and explicit "(Remix)" versions survive the bracket strip: park
  // them behind placeholders, clean everything else, then restore them into the final title.
  const preserved: string[] = []
  let s = prefixed
    .replace(EMOJI, ' ')
    .replace(HASHTAG, ' ')
    .replace(PRESERVE_BRACKET, (group) => {
      preserved.push(tidy(group))
      return ` \uE000${preserved.length - 1}\uE001 `
    })
    // Every other bracket group goes, unconditionally — "(From \"Pocahontas\")", "(Official
    // Audio)", "(Remastered)", "(Live)": a title never keeps its noisy parentheses.
    .replace(BRACKETS, ' ')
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

  // Strip trailing noisy tags and fix casing before restoring preserved credits, so a "(feat. X)"
  // bracket keeps its original casing.
  s = normalizeCasing(stripNoisyTags(s))
  const restored = s.replace(/\uE000(\d+)\uE001/g, (_, index: string) => preserved[Number(index)] ?? '')
  // Never return an empty title: a row that was nothing but tags keeps its original text.
  return tidy(restored) || tidy(source)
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

/**
 * Clean an artist / channel name: peel noisy source prefixes ("МУЗ.ЛИТ: Navai" → "Navai"), drop
 * " - Topic" / VEVO filler, emojis, brackets, collab credits and trailing noisy tags, and normalise
 * casing/spacing.
 */
/**
 * Trailing channel / label / uploader words: "SHOXRUX TV", "AGA Official", "Song Records". These
 * describe where a track was uploaded, not who performs it, so they are peeled off the credit when
 * a real name remains before them. A single-word name that is only a channel word is left alone,
 * so `isNonArtistName` can still reject it.
 */
const TRAILING_CHANNEL_WORDS =
  /\s+(?:official(?:\s+(?:music|video|audio))?|music|records?|recordings?|channel|media|entertainment|studios?|productions?|production|label|tv|fanpage|reuploads?|uploads?)\s*$/i

function stripTrailingChannelNoise(value: string): string {
  let current = value
  for (let i = 0; i < 3; i++) {
    const match = TRAILING_CHANNEL_WORDS.exec(current)
    if (!match) break
    const rest = current.slice(0, match.index).trim()
    // Keep the channel word when removing it would leave a tiny or empty name.
    if (!rest || rest.replace(/[^\p{L}\p{N}]/gu, '').length < 3) break
    current = rest
  }
  return current
}

export function cleanArtistName(raw?: string): string {
  let source = (raw ?? '').normalize('NFC').trim()
  if (!source) return ''
  // Raw download / filename artist strings ("Гио_Пика_-_..."): keep the artist part before "_-_"
  // and turn remaining underscores into spaces so they never reach a card or URL verbatim.
  if (/_-_/.test(source)) source = source.split(/_-_/)[0]
  source = source.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!source) return ''
  const stripped = stripTrailingChannelNoise(
    tidy(
      stripNoisePrefixes(source)
        .replace(EMOJI, ' ')
        .replace(HASHTAG, ' ')
        .replace(TOPIC_CHANNEL, '')
        .replace(VEVO_SUFFIX, '$1')
        // Every bracket group goes, exactly as for a title.
        .replace(BRACKETS, ' ')
        .replace(COMMENT_TAIL, ' ')
        // Collapse a trailing "feat." / "ft." credit to the primary artist ("A feat. B" → "A"); a bare
        // "&" is kept, so real duos stay intact (see `ARTIST_CREDIT`).
        .replace(ARTIST_CREDIT, ' '),
    ),
  )
  const cleaned = tidy(normalizeCasing(stripNoisyTags(stripped)))
  // A name that was nothing but a credit/tag keeps its original text rather than vanishing.
  return cleaned || tidy(source)
}

/** Shorthand tags that mark a re-upload as noisy rather than the clean studio/canonical row. */
const STRONG_NOISE_TOKENS = new Set([
  'lyrc', 'lyr', 'lrc', 'lrcs', 'karaoke', 'clip', 'clips', 'vid', 'vids', 'mv', 'mvs',
  'hq', 'hd', '4k', '8k', 'snippet', 'teaser', 'клип', 'караоке', 'видеоклип',
])

/**
 * How noisy / unofficial a raw (uncleaned) title or artist string is. Used globally by result
 * ranking and duplicate merging: a prefixed re-upload ("МУЗ.ЛИТ: Navai"), a shorthand lyric/clip
 * tag ("qizim lyrc") or a bare video/official suffix scores high; a clean name scores 0. An
 * official audio upload stays effectively clean.
 */
export function variantNoise(rawTitle: string, rawArtist = ''): number {
  let score = 0
  const titleStart = tidy(rawTitle)
  const artistStart = tidy(rawArtist)
  if (PREFIX_TAG.test(titleStart) || PREFIX_TAG.test(artistStart)) score += 120
  const raw = `${rawTitle} ${rawArtist}`
  for (const token of raw.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!token) continue
    if (STRONG_NOISE_TOKENS.has(token)) score += 80
    else if (token === 'lyric' || token === 'lyrics' || token === 'lyricvideo' || token === 'lyricsvideo') score += 35
    else if (token === 'video' || token === 'videos') score += 25
    else if (token === 'audio') score += 20
    else if (token === 'official') score += 10
  }
  // "Official Audio" / "Official Music Audio" is the canonical clean studio upload, not noise.
  if (/\bofficial\s+(?:audio|music\s+audio)\b/i.test(raw)) score = Math.max(0, score - 25)
  return score
}

/** Lowercase and keep only letters/digits, for a punctuation-insensitive name comparison. */
function nameKey(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

/** Drop every "Artist - " prefix the title repeats, when the artist is already known from metadata. */
function stripArtistPrefix(title: string, artist: string): string {
  if (!title || !artist) return title
  let current = title
  // Loop so "Artist - Artist - Song" collapses all the way to "Song".
  for (let i = 0; i < 4; i++) {
    const match = ARTIST_TITLE.exec(current)
    if (!match || nameKey(match[1]) !== nameKey(artist)) break
    const next = tidy(match[2])
    if (!next) break
    current = next
  }
  return current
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

/** Cyrillic -> Latin for artist matching. Uses the Uzbek reading first (ж -> j, х -> h, ў -> o). */
const ARTIST_CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 's', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya',
  ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h',
}

/** Common one-letter transliteration spellings of the same Uzbek/Russian name. */
const ARTIST_TOKEN_ALIASES: Record<string, string> = {
  usmon: 'usman', usmonov: 'usmanov', usmonova: 'usmanova', usmonovna: 'usmanovna',
  yusupov: 'usupov', yusupova: 'usupova',
}

function transliterateArtist(value: string): string {
  let out = ''
  for (const ch of value) out += ARTIST_CYRILLIC[ch] ?? ch
  return out
}

/**
 * Safe Latin spelling variants of the same sound: Russian `х` is written `h` or `kh`, and `ж` is
 * written `j` or `zh` ("Хамдам" → Hamdam/Khamdam, "Жалол" → Jalol/Zhalol). Both spellings fold to
 * one key so the same artist does not split into two cards. This is exact after folding, never
 * fuzzy, so genuinely different names stay separate.
 */
function foldLatinDigraphs(token: string): string {
  return token.replace(/kh/g, 'h').replace(/zh/g, 'j')
}

/** Artist-only fold: diacritics/apostrophes + Cyrillic transliteration + safe spelling aliases. */
function foldArtist(value: string): string {
  return transliterateArtist(fold(value))
    .split(' ')
    .map((token) => {
      const folded = foldLatinDigraphs(token)
      return ARTIST_TOKEN_ALIASES[token] ?? ARTIST_TOKEN_ALIASES[folded] ?? folded
    })
    .join(' ')
}

/** Names that are labels, upload tags or generic phrases, not real performing artists. */
const NON_ARTIST_NAMES = new Set([
  'various artists', 'various', 'va', 'unknown', 'unknown artist', 'anonymous',
  'official', 'official audio', 'official video', 'official music', 'topic',
  'music', 'song', 'songs', 'soundtrack', 'ost', 'audio', 'video', 'lyrics', 'lyric',
  'lyric video', 'premiere', 'premyera', 'remix', 'cover', 'karaoke', 'instrumental',
  'compilation', 'playlist', 'mix', 'nonstop', 'best hits', 'top hits',
  'youtube', 'youtube music', 'auto generated', 'auto-generated', 'no copyright', 'ncs',
  'reupload', 're-upload', 'uploader', 'fanpage', 'fan page', 'subscribe',
  'музыка', 'песня', 'песни', 'клип', 'премьера', 'сборник', 'хит', 'хиты', 'лучшие',
  'ютуб', 'авто сгенерировано',
])

/** Tokens that, alone or together, describe a channel, label, upload tag or media brand. */
const NON_ARTIST_TOKENS = new Set([
  'music', 'media', 'official', 'records', 'record', 'label', 'channel', 'entertainment',
  'studio', 'studios', 'production', 'productions', 'tv', 'network', 'digital', 'audio',
  'video', 'lyrics', 'lyric', 'sound', 'sounds', 'songs', 'song', 'hits', 'hit', 'top',
  'best', 'mix', 'playlist', 'compilation', 'nonstop', 'karaoke', 'remix', 'cover',
  'instrumental', 'topic', 'release', 'releases', 'distribution', 'distributor', 'promo',
  'promotion', 'management', 'mgmt', 'premiere', 'premyera', 'music',
  'crypto', 'kripto', 'bitcoin', 'btc', 'forex', 'trading', 'trader', 'kazanc', 'kazanç',
  'betting', 'casino', 'bahis', 'slot', 'bonus', 'subscribe', 'abone', 'instagram', 'telegram',
  'youtube', 'yt', 'reupload', 're-upload', 'upload', 'uploads', 'uploader', 'fan', 'fans',
  'fanpage', 'status', 'whatsapp', 'tiktok', 'shorts', 'viral', 'trending', 'trend', 'edits',
  'edit', 'editz', 'stream', 'streaming', 'online', 'download', 'downloads', 'auto', 'generated',
])

/** Strong single-token markers: almost always a channel/label/upload tag, not an artist. */
const STRONG_NON_ARTIST_TOKENS = new Set([
  'media', 'label', 'channel', 'entertainment', 'distribution', 'distributor', 'official',
  'topic', 'audio', 'video', 'lyrics', 'karaoke', 'compilation', 'playlist',
  'crypto', 'kripto', 'bitcoin', 'forex', 'trading', 'kazanc', 'kazanç', 'betting', 'casino', 'bahis',
  'youtube', 'reupload', 're-upload', 'uploader', 'fanpage',
])

/** True when a credit is clearly a label/tag/generic phrase rather than an artist name. */
export function isNonArtistName(raw: string): boolean {
  const source = (raw ?? '').trim()
  if (!source) return true
  // A truncated lyric/title fragment such as "Men Seni Sevga..." is never an artist name.
  if (/(\.\.\.|…)/.test(source)) return true
  // Raw filename-style uploader strings with underscores are not artist names.
  if (/_/.test(source) && /[-_.]/.test(source)) return true
  const key = fold(cleanArtistName(source))
  if (!key) return true
  // A name with no letters at all (a number, a symbol, a hashtag) is never an artist.
  if (!/\p{L}/u.test(key)) return true
  if (NON_ARTIST_NAMES.has(key)) return true
  const tokens = key.split(' ').filter(Boolean)
  if (tokens.length === 0) return true
  // A phrase made only from generic media/label words ("Music Media", "Top Hits") is not a name.
  if (tokens.every((token) => NON_ARTIST_TOKENS.has(token))) return true
  if (tokens.some((token) => STRONG_NON_ARTIST_TOKENS.has(token))) return true
  if (tokens.length >= 4 && tokens.some((token) => NON_ARTIST_TOKENS.has(token))) return true
  return false
}

/** Channel / uploader marketing suffixes that describe the uploader, not a performing artist. */
const UPLOADER_TAIL =
  /\b(?:tv|official|records?|recordings?|music|media|channel|entertainment|studios?|productions?|label|reuploads?|uploads?|fanpage|topic|vevo)\s*$/i
const UPLOADER_WORD =
  /\b(?:official|channel|records?|recordings?|reuploads?|uploads?|fanpage|compilation|playlist|mixtape|nonstop|topic|vevo)\b/i

/**
 * True when a name reads as a channel / label / repost uploader rather than a performing artist:
 * generic media wording, a channel-style suffix ("SHOXRUX TV", "Uzbek Music", "… Records"), a
 * release year or a hashtag. Used so random uploaders never surface as recommended artists.
 */
export function isUploaderLikeArtist(raw: string): boolean {
  const source = (raw ?? '').trim()
  if (!source) return true
  const cleaned = cleanArtistName(source)
  if (!cleaned || isNonArtistName(cleaned)) return true
  if (UPLOADER_TAIL.test(cleaned)) return true
  if (UPLOADER_WORD.test(cleaned)) return true
  if (/\b(?:19|20)\d{2}\b/.test(cleaned)) return true
  if (/#\p{L}/u.test(source)) return true
  return false
}

/** True when an artist string is just the track title or a leading fragment of it. */
export function looksLikeTrackTitle(artist: string, title: string): boolean {
  const a = normalizeArtist(artist)
  const t = normalizeCoreTitle(title)
  if (!a || !t) return false
  return a === t || (a.length >= 5 && t.startsWith(a)) || (t.length >= 5 && a.startsWith(t))
}

/** Known duo/group acts written with `&` — kept whole by artist aggregation and query fallbacks. */
const KNOWN_AMPERSAND_GROUPS = new Set(['simon garfunkel', 'artik asti', 'miyagi andy panda'])

/** True when a credit names a known ampersand duo/group rather than two collaborating artists. */
export function isKnownAmpersandGroupName(name: string): boolean {
  return KNOWN_AMPERSAND_GROUPS.has(fold(cleanArtistName(name)))
}

/** The performing artist reduced to a canonical, punctuation-, case- and script-insensitive key. */
export function normalizeArtist(artist: string): string {
  return foldArtist(cleanArtistName(artist))
}

/** Collapse whitespace and normalise ampersand spacing in an artist credit string. */
function tidyArtistCredit(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/＆/g, '&')
    .replace(/\s*&\s*/g, ' & ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Split an artist credit into individual names. Handles `feat.` / `ft.` / `featuring` / `with`,
 * commas, semicolons, `&`, and the collaboration `x` / `и` forms (space-separated, so a stage
 * name like "Malcolm X" stays whole). Known duo names such as "Simon & Garfunkel" stay whole.
 * Original casing and wording are preserved; duplicates are dropped by canonical identity.
 */
export function splitArtistNames(raw: string): string[] {
  let source = raw
    .replace(/&amp;/gi, '&')
    .replace(/＆/g, '&')
  // A bracketed featuring/with credit ("AGA (feat. Basta)") becomes a normal separator; other
  // bracketed text ("(Official Video)") is noise and is dropped.
  source = source.replace(/\([^()]*\)|\[[^[\]]*\]/g, (group) =>
    /\b(?:feat(?:uring)?|ft|with)\b/i.test(group) ? ` ${group.replace(/[()[\]]/g, ' ')} ` : ' ',
  )
  source = tidyArtistCredit(source)
  if (!source) return []

  const names: string[] = []
  const seen = new Set<string>()
  const add = (value: string) => {
    const name = tidyArtistCredit(value)
    if (!name) return
    const key = normalizeArtist(name) || name.toLowerCase()
    if (!key || seen.has(key)) return
    seen.add(key)
    names.push(name)
  }

  const creditSeparator = /\s*(?:[,;]|\b(?:feat(?:uring)?|with|ft)\b\.?)\s*/i
  const joinSeparator = /\s*(?:&)\s*|\s+(?:x|×|и)\s+/i
  for (const part of source.split(creditSeparator)) {
    const trimmed = tidyArtistCredit(part)
    if (!trimmed) continue
    if (isKnownAmpersandGroupName(trimmed)) {
      add(trimmed)
      continue
    }
    for (const segment of trimmed.split(joinSeparator)) add(segment)
  }
  return names
}

/**
 * Strict artist ownership: true only when the credit is exactly the target artist (as the full
 * credit, primary artist or a featured/collaborating artist). No substring or partial-token
 * matching, so short names ("AGA") can never pick up "BAGA" or "Magazine", and a duo page
 * ("Rauf & Faik") never picks up a member's solo track.
 */
export function artistCreditMatches(credit: string, target: string): boolean {
  const targetKey = normalizeArtist(target)
  if (!targetKey) return false
  if (normalizeArtist(credit) === targetKey) return true
  return splitArtistNames(credit).some((name) => normalizeArtist(name) === targetKey)
}

/** True when two credits name the same artist or share at least one credited artist exactly. */
export function artistsOverlap(a: string, b: string): boolean {
  const aKey = normalizeArtist(a)
  const bKey = normalizeArtist(b)
  if (!aKey || !bKey) return false
  if (aKey === bKey) return true
  const bNames = new Set(splitArtistNames(b).map(normalizeArtist).filter(Boolean))
  return splitArtistNames(a).some((name) => {
    const key = normalizeArtist(name)
    return Boolean(key) && (key === bKey || bNames.has(key))
  })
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
  // Featuring credits stay in the displayed title but never split one song into two identities.
  const base = fold(cleanTrackTitle(title).replace(FEAT_CLAUSE, ' '))
  const core = keepDerivative ? base : fold(base.replace(DERIVATIVE_EDIT_GLOBAL, ' '))
  return core.replace(SEQUEL_TAIL, '').trim()
}

/** Fold any text into the comparison form used for strict artist / title matching. */
export function foldText(value: string): string {
  return fold(value)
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
