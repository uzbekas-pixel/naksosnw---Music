/**
 * Shared YouTube relevance filtering.
 *
 * The exact same ranking and cleanup runs in two places:
 *  - `server/musicApi.ts` (the Vite dev / preview middleware), over `yt-dlp` search results;
 *  - `services/discovery.ts` (the browser), over public Invidious / Piped search results.
 *
 * Keeping a single copy means a search returns the same, relevance-ranked answer whether it ran
 * through the local extractor or a public API on a static deploy like Vercel — one provider logic,
 * one fallback chain, one relevance filter everywhere.
 *
 * The module is intentionally dependency-free (strings / regex only) so it bundles cleanly into
 * both the Node middleware and the client.
 */

/** A single YouTube search hit, normalised across the yt-dlp / Invidious / Piped result shapes. */
export interface YouTubeEntry {
  videoId?: string
  title?: string
  duration?: number
  /** The upload channel ("SHOXRUX TV", "AGA - Topic", …). */
  channel?: string
  thumbnails?: { url?: string; width?: number }[]
  /** yt-dlp's `live_status`; anything other than "not_live" marks a livestream. */
  liveStatus?: string
  /** Present on YouTube search results; the strongest signal that an upload is the popular original. */
  viewCount?: number
}

/** A YouTube video id is always 11 url-safe characters. Must match `server/musicApi.ts`. */
export const VIDEO_ID = /^[\w-]{11}$/

/** Longest a result may run and still count as a song rather than a podcast / DJ set / livestream. */
const MAX_SONG_SECONDS = 8 * 60

/* ------------------------------------- title / artist cleanup ---------------------------------- */

/**
 * YouTube titles are noisy ("Artist - Title (Official Video) [4K]") and the channel is often a label
 * uploader rather than the artist ("SHOXRUX TV"). These self-contained helpers strip the release
 * noise and split "Artist - Title" so a discovered track carries a usable artist and title. They
 * intentionally duplicate `src/services/audioMeta.ts` (which imports the client i18n module and so
 * cannot be pulled into the server bundle).
 */
const NOISE =
  /official|lyric|audio|video|visuali[sz]er|remaster|music video|mood video|color coded|sped up|slowed|reverb|nightcore|\bmv\b|\bhq\b|\bdvd\b|kbps|\bprod\.?\b|\bremix\b|\bft\.?\b|\bfeat\.?\b|\bfeaturing\b|\bhd\b|\b4k\b|\b8d\b/i
const BITRATE_ONLY = /^[([]?\s*\d{2,4}\s*kbps\s*[)\]]?$/i
const BRACKETS = /\([^()]*\)|\[[^[\]]*\]|【[^】]*】|（[^）]*）/g
const BRACKETED_YEAR = /[([{【（]\s*(?:19|20)\d{2}\s*[)\]】）}]/g
const AUDIO_EXT = /\.(?:mp3|m4a|wav|flac|ogg|opus|aac)$/i
const SITE_TAG = /\s*[([][^)\]]*\.(?:net|com|ru|uz|org|info|me)[^)\]]*[)\]]\s*$/i
const LEADING_NUMBER = /^\s*\d{1,3}\s*[.\-)]\s+/
const ARTIST_TITLE = /^(.+?)\s+[-–—]\s+(.+)$/
const TOPIC_CHANNEL = /\s*-\s*Topic$/i

/** Strip release/format noise, site tags, bracketed years and leading track numbers from a title. */
export function cleanTitle(raw: string): string {
  let s = raw.replace(AUDIO_EXT, '').replace(SITE_TAG, '')
  // Drop only the brackets that are pure release noise; keep meaningful ones like "(Live)".
  s = s.replace(BRACKETS, (match) => (NOISE.test(match) || BITRATE_ONLY.test(match) ? ' ' : match))
  s = s
    .replace(BRACKETED_YEAR, ' ')
    .replace(LEADING_NUMBER, '')
    .replace(/\s*[-–—]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return s || raw.trim()
}

/** A YouTube channel name with the auto-generated " - Topic" suffix removed. */
export function cleanChannel(channel?: string): string | undefined {
  const name = channel?.replace(TOPIC_CHANNEL, '').trim()
  return name || undefined
}

/**
 * Split a cleaned "Artist - Title" title into its parts. Returns just the title when there is no
 * separator, or when the left-hand side is too long to plausibly be an artist name.
 */
export function splitArtistTitle(raw: string): { artist?: string; title: string } {
  const cleaned = cleanTitle(raw)
  const match = ARTIST_TITLE.exec(cleaned)
  if (match) {
    const artist = match[1].trim()
    const title = match[2].trim()
    if (artist && title && artist.length <= 60) return { artist, title }
  }
  return { title: cleaned }
}

/** The clean { title, artist } pair for a fetched video; the channel is only a last-resort artist. */
export function parseTrackTitle(raw: string, channel?: string): { title: string; artist: string } {
  const split = splitArtistTitle(raw)
  const artist = split.artist ?? cleanChannel(channel) ?? 'YouTube'
  return { title: split.title, artist }
}

/* ------------------------------------- relevance / filtering ----------------------------------- */

/** Derivative uploads (a remix, cover, slowed edit, karaoke…) sink below the original song. */
const DERIVATIVE =
  /\b(remix|cover|slowed|reverb|karaoke|instrumental|session|nightcore|sped[ -]?up|\b8d\b|mashup|medley|loop|hour|mixtape)\b/i

/** Drop non-songs: livestreams and anything too long to be the track the user asked for. */
function isSong(entry: YouTubeEntry): boolean {
  if (entry.liveStatus && entry.liveStatus !== 'not_live') return false
  const duration = entry.duration
  if (typeof duration === 'number' && (duration <= 0 || duration > MAX_SONG_SECONDS)) return false
  return true
}

/**
 * Content that is plainly not music — news, gameplay, podcasts, tutorials, interviews and the like.
 * A row matching any of these is dropped outright (only an exact title match survives), so a plain
 * keyword search can't surface a "Workers & Resources" let's-play or a dated podcast episode.
 */
const NON_MUSIC =
  /\b(news|documentary|podcast|interview|talk\s?show|gameplay|lets?\s?play|walkthrough|playthrough|speedrun|livestream|review|unboxing|tutorial|how[\s-]?to|explained|commentary|vlog|webinar|lecture|keynote|conference|trailer|teaser|behind\s?the\s?scenes|making\s?of|esports|tournament|highlights|footage|recap|episode|ep\.?\s?\d+)\b/i

/**
 * Reaction / repost edits and the hashtag-driven "status" uploads that swamp a search. Kept apart
 * from NON_MUSIC because the Uzbek / Russian spellings ("reaksiya", "реакция") can't be anchored
 * with `\b`, which only recognises ASCII word characters.
 */
const REPOST_NOISE =
  /#trendmusic|\breaction|\breaksiya|реакция|\bmashup|\bsped[ -]?up|\bslowed|\b8d\b|\bbass[ -]?boosted|\bringtone|\bstatus|\bshorts/i

/** A date-stamped title ("… — 2025-11-19") is nearly always a podcast / livestream episode. */
const DATE_STAMPED = /\b(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\b/

/** Channels that are reliably music: label / distributor channels and Vevo artist channels. */
const MUSIC_LABEL_CHANNEL = /\b(vevo|records|recordings|music|musique|m[úu]sica)\b/i

/** Title wording that marks a music upload (official video / audio, lyrics, featuring credits…). */
const MUSIC_TITLE =
  /\b(official\s?(?:music\s?)?(?:video|audio|lyric|visuali[sz]er)|lyric\s?video|lyrics?|feat|ft|prod|soundtrack|ost|theme\s?song|instrumental|acoustic|remix|cover|mixtape|album|ep|single|remaster)\b/i

/**
 * True when a row carries a marker that it is not the song the user asked for: non-music wording, a
 * reaction / repost edit, or a dated episode title. `isMusic` lets an exact title match bypass this.
 */
function isNoiseTitle(raw: string): boolean {
  const title = cleanTitle(raw)
  return (
    NON_MUSIC.test(raw) ||
    NON_MUSIC.test(title) ||
    REPOST_NOISE.test(raw) ||
    REPOST_NOISE.test(title) ||
    DATE_STAMPED.test(title)
  )
}

/**
 * Strict music classification for search results. An exact title match for the query always passes
 * (the user asked for it by name). Otherwise a row is rejected when it carries any non-music marker,
 * and accepted only with a clear music signal: an auto-generated "… - Topic" or label / Vevo channel,
 * music wording in the title, or a clean "Artist - Title" song shape.
 */
function isMusic(entry: YouTubeEntry, query: string): boolean {
  const raw = entry.title ?? ''
  const title = cleanTitle(raw)
  const channel = entry.channel ?? ''
  const q = query.trim().toLowerCase()

  if (q && title.toLowerCase() === q) return true
  if (isNoiseTitle(raw)) return false

  if (TOPIC_CHANNEL.test(channel) || MUSIC_LABEL_CHANNEL.test(channel)) return true
  if (MUSIC_TITLE.test(raw) || MUSIC_TITLE.test(title)) return true

  const split = ARTIST_TITLE.exec(title)
  return Boolean(split && split[1].trim().length <= 60 && split[2].trim().length > 0)
}

/** Lowercase, drop punctuation, and strip channel filler ("Official", "Music", "TV"…) for name matching. */
function normName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\b(?:official|music|topic|vevo|records|recordings|channel|tv|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Whether the upload's channel names the performing artist — an "AGA" / "AGA - Topic" / "AGA Official"
 * upload versus a generic re-uploader. The artist is read from the title's "Artist - Title" split,
 * falling back to the query's leading words.
 */
function artistChannelMatch(entry: YouTubeEntry, query: string): boolean {
  const channel = normName(cleanChannel(entry.channel) ?? '')
  if (!channel) return false
  const split = splitArtistTitle(entry.title ?? '')
  const titleArtist = split.artist ? normName(split.artist) : ''
  if (titleArtist && (titleArtist === channel || titleArtist.includes(channel) || channel.includes(titleArtist))) {
    return true
  }
  const q = normName(query)
  return Boolean(q && q.includes(channel))
}

/** Generic re-upload / fan channels and hashtag-stuffed reposts that should sink hard in the ranking. */
function isGenericUpload(entry: YouTubeEntry, query: string): boolean {
  const name = (cleanChannel(entry.channel) ?? '').trim()
  const generic =
    /^(music|lyrics?|status|trend|trending|vibes?|songs?|audio|sound|hits?|chill|viral|mood|top|best|new|official|remix)\b/i.test(
      name,
    )
  // A hashtag-stuffed title from a channel that names no artist is almost always a repost.
  return !artistChannelMatch(entry, query) && (generic || /#\w/.test(entry.title ?? ''))
}

/**
 * Higher is more relevant. The artist's own channel and a popular upload lift the true original to the
 * top, while generic re-upload channels, derivative edits and long compilations push a row down.
 */
function relevance(entry: YouTubeEntry, query: string, position: number): number {
  const raw = entry.title ?? ''
  const channel = entry.channel ?? ''
  const title = cleanTitle(raw).toLowerCase()
  const q = query.trim().toLowerCase()

  let score = 0
  if (q) {
    if (title === q) score += 100
    else if (title.startsWith(q)) score += 45
    else if (title.includes(q)) score += 25
  }
  if (TOPIC_CHANNEL.test(channel)) score += 50
  else if (/VEVO$/i.test(channel)) score += 35

  // The artist's own channel is the strongest sign of the original upload.
  if (artistChannelMatch(entry, query)) score += 120

  // Popular uploads are far likelier to be the real song than an obscure re-upload.
  const views = typeof entry.viewCount === 'number' ? entry.viewCount : 0
  if (views > 1_000_000) score += 100
  else if (views > 100_000) score += 60

  // Generic re-upload / fan channels and hashtag-stuffed reposts sink hard.
  if (isGenericUpload(entry, query)) score -= 90

  if (DERIVATIVE.test(raw) || DERIVATIVE.test(title)) score -= 70
  // A result noticeably longer than a single is usually a mix or compilation; nudge it down.
  if (typeof entry.duration === 'number' && entry.duration > 7 * 60) score -= 15

  // The provider returns its best matches first; keep that as a small, decaying tiebreaker.
  score += Math.max(0, 20 - position)
  return score
}

interface ScoredEntry {
  entry: YouTubeEntry
  score: number
}

/**
 * Collapse near-duplicate uploads — the same cleaned title with a duration within ±5s, i.e. an
 * original and its re-uploads — keeping only the highest-scored row so a fan repost can't shadow
 * the original. A missing duration still counts as a duplicate.
 */
function dedupe(rows: ScoredEntry[]): ScoredEntry[] {
  const kept: ScoredEntry[] = []
  for (const row of rows) {
    const title = cleanTitle(row.entry.title ?? '').toLowerCase()
    const duration = row.entry.duration ?? 0
    const existing = kept.findIndex((candidate) => {
      if (cleanTitle(candidate.entry.title ?? '').toLowerCase() !== title) return false
      const other = candidate.entry.duration ?? 0
      return !other || !duration || Math.abs(other - duration) <= 5
    })
    if (existing === -1) kept.push(row)
    else if (row.score > kept[existing].score) kept[existing] = row
  }
  return kept
}

/**
 * Score, drop non-songs / non-music, dedupe and take the top `limit`. The single entry point both
 * the local backend and the browser provider call, so their result sets line up exactly.
 */
export function rankEntries(entries: YouTubeEntry[], query: string, limit: number): YouTubeEntry[] {
  const scored = entries
    .filter((entry) => VIDEO_ID.test(entry.videoId ?? '') && Boolean(entry.title))
    .map((entry, position) => ({ entry, score: relevance(entry, query, position) }))
    .filter(({ entry }) => isSong(entry) && isMusic(entry, query))
    .sort((a, b) => b.score - a.score)
  return dedupe(scored)
    .slice(0, limit)
    .map(({ entry }) => entry)
}

/* ------------------------------------- YouTube URL parsing ------------------------------------- */

/**
 * The pasted-link parsers, shared between the browser import (`services/discovery.ts`) and the
 * serverless `/api/music/resolve` function, so a link is interpreted exactly the same on both sides.
 */

/** A video id from a `youtube.com` / `youtu.be` link, or null when the input is not a YouTube URL. */
export function youtubeVideoId(input: string): string | null {
  const patterns = [
    /youtube\.com\/watch\?[^#\s]*\bv=([\w-]{11})/,
    /youtu\.be\/([\w-]{11})/,
    /youtube\.com\/(?:embed|shorts|live|v)\/([\w-]{11})/,
  ]
  for (const pattern of patterns) {
    const match = input.match(pattern)
    if (match) return match[1]
  }
  return null
}

/** The `list=` id of a YouTube playlist link, or null when the link carries none. */
export function youtubePlaylistId(input: string): string | null {
  const match = input.match(/[?&]list=([\w-]+)/)
  return match ? match[1] : null
}

/** The free-text query behind a YouTube search-results link (`search_query=` / `q=`), or null. */
export function youtubeSearchQuery(input: string): string | null {
  const match = input.match(/[?&](?:search_query|q)=([^&#]+)/)
  if (!match) return null
  let term = match[1].replace(/\+/g, ' ')
  try {
    term = decodeURIComponent(term)
  } catch {
    // Malformed percent-escapes: fall back to the raw text rather than dropping the query.
  }
  return term.trim() || null
}

/** True for any youtube.com / youtu.be link, so a pasted URL is never run through the text search. */
export function isYouTubeUrl(input: string): boolean {
  return /(?:youtube\.com|youtu\.be)\//i.test(input.trim())
}
