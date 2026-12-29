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

import {
  artistCreditMatches,
  cleanArtistName,
  cleanTrackTitle,
  DUPLICATE_WINDOW_SECONDS,
  hasDerivativeEdit,
  normalizeArtist,
  normalizeCoreTitle,
  variantNoise,
} from './trackMetadata.ts'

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
  /** Optional description snippet returned by the provider (used to reject cover-art / static uploads). */
  description?: string
  /** Optional tags returned by the provider. */
  tags?: string[]
}

/** A YouTube video id is always 11 url-safe characters. Must match `server/musicApi.ts`. */
export const VIDEO_ID = /^[\w-]{11}$/

/** Longest a result may run and still count as a song rather than a podcast / DJ set / livestream. */
const MAX_SONG_SECONDS = 8 * 60

/* ------------------------------------- title / artist cleanup ---------------------------------- */

/**
 * YouTube titles are noisy ("Artist - Title (Official Video) [4K]") and the channel is often a label
 * uploader rather than the artist ("SHOXRUX TV"). These helpers delegate to the shared, central
 * `services/trackMetadata.ts` sanitiser — which is likewise dependency-free, so it bundles cleanly
 * into the Node middleware alongside this module — and add the "Artist - Title" split on top.
 */
const ARTIST_TITLE = /^(.+?)\s+[-–—]\s+(.+)$/
const TOPIC_CHANNEL = /\s*-\s*Topic$/i

/** Strip release/format/SEO noise from a title; falls back to the raw text when all of it is noise. */
export function cleanTitle(raw: string): string {
  return cleanTrackTitle(raw) || raw.trim()
}

/** A channel name with the auto-generated " - Topic" / Vevo filler removed. */
export function cleanChannel(channel?: string): string | undefined {
  const name = cleanArtistName(channel)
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
  /\b(remix|cover|slowed|reverb|karaoke|instrumental|session|nightcore|sped[ -]?up|speed[ -]?up|\b8d\b|mashup|medley|loop|hour|mixtape)\b/i

/** Clean studio audio uploads are preferred so timestamps match official lyrics. */
const CLEAN_AUDIO_TITLE =
  /\b(?:official\s+audio|audio\s+only|audio\s+version|lyric\s+audio|lyrics?\s+audio|topic)\b|\baudio\b/i
/** Music-video and live uploads often have extra intros that break lyric timing. */
const VIDEO_UPLOAD_TITLE = /\b(?:official\s+(?:music\s+)?video|music\s+video|videoclip)\b|(?:^|[\s\-–—([\]])(?:mv|m\s*\/\s*v)(?:$|[\s\-–—)\]])|клип|видеоклип/i
const LIVE_UPLOAD_TITLE = /\b(?:live|concert|festival|performance)\b|лайв|концерт/i
/** Lyric videos are still clips with an intro / outro, not the clean studio master. */
const LYRICS_VIDEO_TITLE = /\b(?:lyrics?\s+video|lyric\s+video|video\s+with\s+lyrics?|visuali[sz]er)\b/i
/** Extended / intro-padded uploads drift from the studio length and lyric timing. */
const EXTENDED_INTRO_TITLE = /\b(?:extended\s+(?:intro|version|mix|edit)|long\s+intro|intro\s+clip|with\s+intro)\b/i

/** Shortest upload that still counts as a song: 35-second clips are previews / snippets. */
const MIN_SONG_SECONDS = 35

/** Drop non-songs: livestreams, 30-second clips / snippets, and overly long uploads. */
function isSong(entry: YouTubeEntry): boolean {
  if (entry.liveStatus && entry.liveStatus !== 'not_live') return false
  const duration = entry.duration
  if (typeof duration === 'number' && (duration <= MIN_SONG_SECONDS || duration > MAX_SONG_SECONDS)) return false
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
  /#trendmusic|#shorts?\b|#spanish\b|#slowed\b|#spedup\b|#speedup\b|\breaction|\breaksiya|реакция|\bmashup|\bsped[ -]?up|\bslowed|\b8d\b|\bbass[ -]?boosted|\bringtone|\bstatus|\bshorts|\bkaraoke\b|\binstrumental\b|\bloop\b|\b10\s*hours?\b|\b1\s*hour\b|\bteaser\b|\bsnippet\b/i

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
  const rawChannel = cleanChannel(entry.channel) ?? ''
  const channel = normName(rawChannel)
  if (!channel) return false
  const split = splitArtistTitle(entry.title ?? '')
  const titleArtist = normName(split.artist ?? '')
  if (titleArtist && (titleArtist === channel || (split.artist ? artistCreditMatches(split.artist, rawChannel) : false))) {
    return true
  }
  // The channel must be the query artist itself (every channel word is a query term), never a
  // partial substring match ("AGA" must not match "Magazine").
  const channelTokens = channel.split(' ').filter(Boolean)
  const terms = queryTerms(query)
  return channelTokens.length > 0 && channelTokens.every((token) => terms.includes(token))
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

/** Generic query words that do not identify a song or artist on their own. */
const QUERY_STOPWORDS = new Set([
  'official', 'audio', 'video', 'music', 'song', 'songs', 'lyric', 'lyrics', 'lyricvideo',
  'feat', 'ft', 'featuring', 'hd', '4k', '8k', 'mv', 'topic', 'vevo', 'full', 'version',
])

/** Meaningful, normalised words from a search query. */
export function queryTerms(query: string): string[] {
  return [
    ...new Set(
      cleanTitle(query)
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .map((term) => normName(term))
        .filter((term) => term.length >= 2 && !QUERY_STOPWORDS.has(term)),
    ),
  ]
}

/** Whole-word term match on normalised text; longer terms may match a word prefix. */
function hasQueryTerm(hay: string, term: string): boolean {
  for (const word of hay.split(' ')) {
    if (word === term) return true
    if (term.length >= 4 && word.startsWith(term)) return true
  }
  return false
}

/** Whether every meaningful query term appears in the given text (allowing filler-free matching). */
export function textMatchesQuery(text: string, query: string): boolean {
  const terms = queryTerms(query)
  if (terms.length === 0) return true
  const hay = normName(text)
  return terms.every((term) => hasQueryTerm(hay, term))
}

/**
 * Whether the upload actually belongs to the searched artist / song. Every meaningful query term
 * must appear somewhere in the clean title, artist credit or channel, AND at least one term must be
 * part of the artist/channel owner or the title's opening word — so an unrelated "ME VS ME #spanish"
 * upload can never appear under "Konsta" just because the provider returned it.
 */
function matchesQuery(entry: YouTubeEntry, query: string): boolean {
  const terms = queryTerms(query)
  if (terms.length === 0) return true
  const { title, artist } = parseTrackTitle(entry.title ?? '', entry.channel)
  const channel = cleanChannel(entry.channel) ?? ''
  const ownerHay = normName(`${artist} ${channel}`)
  const titleHay = normName(title)
  const allHay = normName(`${title} ${artist} ${channel}`)
  if (!terms.every((term) => hasQueryTerm(allHay, term))) return false
  return terms.some((term) => hasQueryTerm(ownerHay, term) || hasQueryTerm(titleHay, term))
}

/**
 * Higher is more relevant. The artist's own channel and a popular upload lift the true original to the
 * top, while generic re-upload channels, derivative edits and long compilations push a row down.
 */
function relevance(entry: YouTubeEntry, query: string, position: number, targetDuration = 0): number {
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
  if (TOPIC_CHANNEL.test(channel)) score += 130
  else if (/VEVO$/i.test(channel)) score += 25

  // Clean studio audio and Topic channels are the safest lyric-sync sources. The boost is large
  // enough that a studio upload still wins over a popular music video / clip from the artist.
  if (CLEAN_AUDIO_TITLE.test(raw)) score += 200
  else if (CLEAN_AUDIO_TITLE.test(title)) score += 180
  // Music videos, clips and live recordings often add a long intro: keep them well below audio.
  if (VIDEO_UPLOAD_TITLE.test(raw)) score -= 160
  else if (VIDEO_UPLOAD_TITLE.test(title)) score -= 145
  if (LYRICS_VIDEO_TITLE.test(raw)) score -= 130
  else if (LYRICS_VIDEO_TITLE.test(title)) score -= 120
  if (LIVE_UPLOAD_TITLE.test(raw)) score -= 180
  else if (LIVE_UPLOAD_TITLE.test(title)) score -= 165
  if (EXTENDED_INTRO_TITLE.test(raw)) score -= 110
  else if (EXTENDED_INTRO_TITLE.test(title)) score -= 100

  // The artist's own channel is the strongest sign of the original upload.
  if (artistChannelMatch(entry, query)) score += 120
  // A single-word query is usually an artist name: lift rows credited to that artist.
  const terms = queryTerms(query)
  if (terms.length === 1) {
    const { artist } = parseTrackTitle(entry.title ?? '', entry.channel)
    if (hasQueryTerm(normName(artist), terms[0])) score += 60
  }

  // Popular uploads are far likelier to be the real song than an obscure re-upload.
  const views = typeof entry.viewCount === 'number' ? entry.viewCount : 0
  if (views > 1_000_000) score += 100
  else if (views > 100_000) score += 60

  // Generic re-upload / fan channels and hashtag-stuffed reposts sink hard.
  if (isGenericUpload(entry, query)) score -= 90

  // Non-studio noise sinks hard unless the user explicitly asked for that kind of edit.
  const requestedEdit = hasDerivativeEdit(query)
  if (!requestedEdit && (DERIVATIVE.test(raw) || DERIVATIVE.test(title))) score -= 90
  if (!requestedEdit && /\b(cover|live|karaoke|instrumental|loop|teaser|snippet)\b|\b1\s*hour\b/i.test(raw)) {
    score -= 120
  }
  // Noisy / abbreviated tags ("qizim lyrc", prefixed upload names, "hq", "clip"…) sink hard, so
  // the clean canonical upload always outranks its noisy duplicate.
  const noise = variantNoise(raw)
  if (noise > 0) score -= Math.min(240, noise)
  // Shortened clips and teasers lose to the standard full song length.
  if (typeof entry.duration === 'number' && entry.duration > 0) {
    if (entry.duration < 60) score -= 80
    else if (entry.duration < 90) score -= 20
  }
  // Prefer the upload whose length matches the known track duration: exact matches keep lyric
  // timestamps aligned, while clearly off-length videos sink.
  if (typeof entry.duration === 'number' && entry.duration > 0 && targetDuration > 0) {
    const gap = Math.abs(entry.duration - targetDuration)
    if (gap <= 1) score += 85
    else if (gap <= 2.5) score += 50
    else if (gap <= 5) score += 20
    else if (gap > 20) score -= 35
  }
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
 * Collapse near-duplicate uploads — the same song (artists + core title match) with a duration within
 * {@link DUPLICATE_WINDOW_SECONDS}, i.e. an original and its noisy re-uploads ("(Rəsmi Audio)",
 * "(bass)", "(slowed)"…) — keeping only the highest-scored row so a fan repost can't shadow the
 * original. Because the core key folds away derivative descriptors, a remix / cover / slowed edit
 * merges into its original; when the query itself asked for such an edit, it is kept distinct.
 * A missing duration still counts as a duplicate.
 */
/** Noise level at which a row is treated as a noisy variant of the same song, whatever its length. */
const NOISY_MERGE_THRESHOLD = 15

function dedupe(rows: ScoredEntry[], query: string): ScoredEntry[] {
  const keepDerivative = hasDerivativeEdit(query)
  const kept: ScoredEntry[] = []
  const keys: string[] = []
  const noises: number[] = []
  for (const row of rows) {
    const { title, artist } = parseTrackTitle(row.entry.title ?? '', row.entry.channel)
    const core = normalizeCoreTitle(title, keepDerivative)
    // A row with no recognisable title can't be identified, so it is never folded into another.
    if (!core) {
      keys.push(`\u0000${kept.length}`)
      noises.push(0)
      kept.push(row)
      continue
    }
    const key = `${normalizeArtist(artist)}::${core}`
    const duration = row.entry.duration ?? 0
    const noise = variantNoise(row.entry.title ?? '', row.entry.channel ?? '')
    const existing = kept.findIndex((candidate, index) => {
      if (keys[index] !== key) return false
      const other = candidate.entry.duration ?? 0
      if (!other || !duration || Math.abs(other - duration) <= DUPLICATE_WINDOW_SECONDS) return true
      // A noisy re-upload (lyric/clip tag, prefixed source) or a clearly shortened clip is folded
      // into the clean canonical row even when its duration is outside the normal window.
      if (noises[index] >= NOISY_MERGE_THRESHOLD || noise >= NOISY_MERGE_THRESHOLD) return true
      return Math.min(other, duration) / Math.max(other, duration) < 0.75
    })
    if (existing === -1) {
      keys.push(key)
      noises.push(noise)
      kept.push(row)
    } else if (row.score > kept[existing].score) {
      kept[existing] = row
      noises[existing] = noise
    }
  }
  return kept
}

/** Whether an upload is a music video / lyric clip / live / extended-intro version. */
function isClipUpload(entry: YouTubeEntry): boolean {
  const raw = entry.title ?? ''
  const title = cleanTitle(raw)
  return (
    VIDEO_UPLOAD_TITLE.test(raw) ||
    VIDEO_UPLOAD_TITLE.test(title) ||
    LYRICS_VIDEO_TITLE.test(raw) ||
    LYRICS_VIDEO_TITLE.test(title) ||
    LIVE_UPLOAD_TITLE.test(raw) ||
    LIVE_UPLOAD_TITLE.test(title) ||
    EXTENDED_INTRO_TITLE.test(raw) ||
    EXTENDED_INTRO_TITLE.test(title)
  )
}

/** Whether an upload is a derivative edit (remix, cover, slowed/reverb, sped-up, karaoke, mashup…). */
function isDerivativeEdit(entry: YouTubeEntry, query: string): boolean {
  if (hasDerivativeEdit(query)) return false
  const raw = entry.title ?? ''
  const title = cleanTitle(raw)
  return DERIVATIVE.test(raw) || DERIVATIVE.test(title)
}

/** Whether an upload is clean studio audio (official audio / Topic / unmarked album audio). */
function isCleanStudioUpload(entry: YouTubeEntry): boolean {
  if (isClipUpload(entry)) return false
  const raw = entry.title ?? ''
  const title = cleanTitle(raw)
  const channel = entry.channel ?? ''
  return CLEAN_AUDIO_TITLE.test(raw) || CLEAN_AUDIO_TITLE.test(title) || TOPIC_CHANNEL.test(channel)
}

/** Canonical artist::core-title key, or '' when the title cannot be identified. */
function identityKey(entry: YouTubeEntry, keepDerivative: boolean): string {
  const { title, artist } = parseTrackTitle(entry.title ?? '', entry.channel)
  const core = normalizeCoreTitle(title, keepDerivative)
  return core ? `${normalizeArtist(artist)}::${core}` : ''
}

/** Extra ranking modes. */
export interface RankOptions {
  /**
   * Discovery / category mode: the query describes a section ("uzbek pop hits", "romantic love
   * songs"), so rows do NOT need its literal words in their title. Non-song and noisy rows are
   * still removed. Direct user searches leave this off and keep strict term matching.
   */
  category?: boolean
}

/** Non-song / noisy upload wording stripped from category/discovery results. */
const CATEGORY_NOISE =
  /#\w+|\b(?:shorts?|reaction|reaksiya|реакция|karaoke|караоке|1\s*hour|one\s*hour|\d+\s*hours?|non[- ]?stop|nonstop|mix|mixtape|podcast|interview|talk\s?show|slowed|reverb|nightcore|teaser|snippet|preview|loop|compilation|playlist|full\s+album)\b/i

/**
 * Score, drop non-songs / non-music, dedupe and take the top `limit`. The single entry point both
 * the local backend and the browser provider call, so their result sets line up exactly.
 *
 * In category mode the query is a section descriptor, so literal query-term matching is skipped;
 * noise filtering, scoring, dedupe and clip removal still run. Direct searches keep the strict
 * artist/title term match.
 *
 * After scoring, a video / lyric clip / live version is dropped whenever a clean studio upload of
 * the same song exists in the result set — even when their durations differ beyond the duplicate
 * window. The clip is only kept when no clean studio source was found for that song.
 */
export function rankEntries(
  entries: YouTubeEntry[],
  query: string,
  limit: number,
  targetDuration = 0,
  options: RankOptions = {},
): YouTubeEntry[] {
  const categoryMode = options.category === true
  const scored = entries
    .filter((entry) => VIDEO_ID.test(entry.videoId ?? '') && Boolean(entry.title))
    .map((entry, position) => ({ entry, score: relevance(entry, query, position, targetDuration) }))
    .filter(({ entry }) => {
      if (!isSong(entry) || !isMusic(entry, query)) return false
      const raw = entry.title ?? ''
      if (categoryMode) {
        return !CATEGORY_NOISE.test(raw) && !CATEGORY_NOISE.test(cleanTitle(raw))
      }
      return matchesQuery(entry, query)
    })
    .sort((a, b) => b.score - a.score)
  const deduped = dedupe(scored, query)
  const keepDerivative = hasDerivativeEdit(query)
  const cleanKeys = new Set<string>()
  for (const { entry } of deduped) {
    if (!isCleanStudioUpload(entry)) continue
    const key = identityKey(entry, keepDerivative)
    if (key) cleanKeys.add(key)
  }
  return deduped
    .filter(({ entry }) => {
      // When a clean studio upload of the same song exists, drop the clip (video / lyric / live /
      // extended intro) and the derivative edit (remix / cover / slowed / sped-up / karaoke…) unless
      // the query itself asked for that kind of edit.
      const key = identityKey(entry, keepDerivative)
      if (!key || !cleanKeys.has(key)) return true
      if (isClipUpload(entry)) return false
      if (isDerivativeEdit(entry, query)) return false
      return true
    })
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
