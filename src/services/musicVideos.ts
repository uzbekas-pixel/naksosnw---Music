import { searchYouTubeVideoEntries } from '@/services/discovery'
import { artistCreditMatches, cleanArtistName, normalizeArtist, normalizeCoreTitle } from '@/services/trackMetadata'
import { parseTrackTitle, splitArtistTitle, textMatchesQuery, VIDEO_ID, type YouTubeEntry } from '@/services/youtubeFilter'

/** One verified, official-style music video for the clips shelves. */
export interface MusicVideo {
  videoId: string
  title: string
  artist: string
  channel: string
  duration: number
  /** Best 16:9 thumbnail (maxres when available). */
  thumbnail: string
  /** Lower-resolution fallback used when the maxres image is missing. */
  thumbnailFallback: string
  score: number
}

const CACHE_TTL_MS = 30 * 60 * 1000
const MAX_CACHE_ENTRIES = 80
const MIN_DURATION_SECONDS = 90
const MAX_DURATION_SECONDS = 480

interface CacheEntry {
  at: number
  value: MusicVideo[]
}

const cache = new Map<string, CacheEntry>()

function readCache(key: string): MusicVideo[] | null {
  const entry = cache.get(key)
  if (!entry) return null
  if (Date.now() - entry.at >= CACHE_TTL_MS) {
    cache.delete(key)
    return null
  }
  return entry.value
}

function writeCache(key: string, value: MusicVideo[]): void {
  // Never cache an empty or failed result: a later attempt may still find a clip.
  if (value.length === 0) return
  cache.set(key, { at: Date.now(), value })
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, cache.size - MAX_CACHE_ENTRIES)
    for (const [entryKey] of oldest) cache.delete(entryKey)
  }
}

/**
 * Non-clip and low-quality upload markers. These never count as a music video: audio-only,
 * lyric / static / visualizer uploads, long loops, slowed / nightcore / karaoke edits, reactions,
 * teasers, shorts, live recordings and Topic auto-uploads.
 */
const REJECT =
  /\b(?:audio(?:\s+only)?|lyric|lyrics|lyric\s+video|static|still|1\s*hour|10\s*hours?|\d+\s*hours?|loop(?:ed)?|slowed|reverb|nightcore|karaoke|instrumental|reaction|teaser|shorts?|live|concert|festival|performance|visuali[sz]er|topic|provided\s+to\s+youtube|sped\s*up|speed\s*up|mashup|medley|full\s+album|playlist|snippet|trailer|behind\s+the\s+scenes|making\s+of|remix|8d|bass\s+boosted|cover\s+art|single\s+cover|album\s+cover)\b|караоке|текст(?:\s+песни)?|лирик|замедлен|реверб|концерт|лайв|визуализ|тизер|обложк|реакц|с\s+текстом/i

/** "Cover" is rejected unless the title also marks a clear official music video. */
const COVER_WORD = /\bcover\b|кавер/i

/** Positive music-video intent. */
const OFFICIAL_VIDEO =
  /\bofficial\s+(?:music\s+)?video\b|\bofficial\s+mv\b|\bmusic\s+video\b|\bofficial\s+clip\b|клип|видеоклип|\bm\s*\/\s*v\b/i
const VEVO_CHANNEL = /vevo/i
const TOPIC_CHANNEL = /\s-\s*topic\b|\btopic\b/i

function thumbnailPair(videoId: string): { thumbnail: string; thumbnailFallback: string } {
  return {
    thumbnail: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
    thumbnailFallback: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  }
}

/** The target artist whose identity this upload strictly matches, or null. */
function matchedArtist(entry: YouTubeEntry, artists: readonly string[]): string | null {
  const rawTitle = entry.title ?? ''
  const rawChannel = entry.channel ?? ''
  const cleanChannel = cleanArtistName(rawChannel)
  const titleArtist = splitArtistTitle(rawTitle).artist ?? ''
  if (!cleanChannel && !titleArtist) return null
  for (const artist of artists) {
    const clean = cleanArtistName(artist)
    if (!clean || !normalizeArtist(clean)) continue
    const channelMatch = Boolean(cleanChannel) && artistCreditMatches(cleanChannel, clean)
    const titleMatch = Boolean(titleArtist) && artistCreditMatches(titleArtist, clean)
    // When the title names an artist, both the title artist and the upload channel must match.
    // A channel without an artist prefix in the title must itself be the artist's channel.
    if (titleArtist ? channelMatch && titleMatch : channelMatch) return clean
  }
  return null
}

function scoreVideo(entry: YouTubeEntry, artist: string, matched: string): number {
  const rawTitle = entry.title ?? ''
  const channel = entry.channel ?? ''
  let score = 0
  if (/official\s+music\s+video/i.test(rawTitle)) score += 42
  else if (OFFICIAL_VIDEO.test(rawTitle)) score += 28
  if (VEVO_CHANNEL.test(channel)) score += 12
  if (/клип|видеоклип/i.test(rawTitle)) score += 18
  if (normalizeArtist(cleanArtistName(channel)) === normalizeArtist(matched)) score += 26
  else if (normalizeArtist(cleanArtistName(channel)) === normalizeArtist(artist)) score += 20
  const views = typeof entry.viewCount === 'number' && Number.isFinite(entry.viewCount) ? entry.viewCount : 0
  if (views > 0) score += Math.min(22, Math.max(0, Math.log10(views)) * 4)
  const duration = typeof entry.duration === 'number' && Number.isFinite(entry.duration) ? entry.duration : 0
  if (duration >= 120 && duration <= 360) score += 8
  else if (duration > 0) score += 3
  if (entry.thumbnails?.some((thumb) => (thumb.width ?? 0) >= 1280)) score += 4
  return score
}

function toVideo(entry: YouTubeEntry, artists: readonly string[], query?: string): MusicVideo | null {
  const videoId = entry.videoId
  const rawTitle = entry.title ?? ''
  if (!videoId || !VIDEO_ID.test(videoId) || !rawTitle) return null
  if (entry.liveStatus && entry.liveStatus !== 'not_live') return null
  const channel = entry.channel ?? ''
  if (TOPIC_CHANNEL.test(channel)) return null
  if (!OFFICIAL_VIDEO.test(rawTitle) && !VEVO_CHANNEL.test(channel)) return null

  const duration = typeof entry.duration === 'number' && Number.isFinite(entry.duration) ? entry.duration : 0
  if (duration > 0 && (duration < MIN_DURATION_SECONDS || duration > MAX_DURATION_SECONDS)) return null

  // Title and channel only: provider descriptions often mention "audio", "live" or "cover"
  // casually and would reject valid official clips.
  const haystack = `${rawTitle}\n${channel}`
  if (REJECT.test(haystack)) return null
  if (COVER_WORD.test(haystack) && !/official\s+(?:music\s+)?video/i.test(rawTitle)) return null

  const matched = matchedArtist(entry, artists)
  if (!matched) return null
  if (query && !textMatchesQuery(`${rawTitle} ${channel}`, query)) return null

  const parsed = parseTrackTitle(rawTitle, channel)
  const title = parsed.title || rawTitle
  const { thumbnail, thumbnailFallback } = thumbnailPair(videoId)
  return {
    videoId,
    title,
    artist: matched,
    channel,
    duration,
    thumbnail,
    thumbnailFallback,
    score: scoreVideo(entry, artists[0] ?? matched, matched) + (title.length > 0 ? 1 : 0),
  }
}

function rankEntries(
  entries: YouTubeEntry[],
  artists: readonly string[],
  query: string | undefined,
  limit: number,
): MusicVideo[] {
  const seenIds = new Set<string>()
  const seenSongs = new Set<string>()
  const videos: MusicVideo[] = []
  const sorted = entries
    .map((entry) => toVideo(entry, artists, query))
    .filter((video): video is MusicVideo => video !== null)
    .sort((a, b) => b.score - a.score)
  for (const video of sorted) {
    const songKey = `${normalizeArtist(video.artist)}::${normalizeCoreTitle(video.title)}`
    if (seenIds.has(video.videoId) || seenSongs.has(songKey)) continue
    seenIds.add(video.videoId)
    seenSongs.add(songKey)
    videos.push(video)
    if (videos.length >= limit) break
  }
  return videos
}

/** Music videos for one artist, with strict artist/channel ownership and no static covers. */
export async function searchMusicVideosForArtist(
  artist: string,
  limit = 6,
  signal?: AbortSignal,
): Promise<MusicVideo[]> {
  const clean = cleanArtistName(artist)
  if (!clean || signal?.aborted) return []
  const key = `artist:${normalizeArtist(clean)}`
  const cached = readCache(key)
  if (cached) return cached.slice(0, limit)
  const entries = await searchYouTubeVideoEntries(`${clean} official music video`, 24, signal)
  if (signal?.aborted) return []
  const videos = rankEntries(entries, [clean], undefined, Math.max(limit, 8))
  writeCache(key, videos)
  return videos.slice(0, limit)
}

/**
 * Music videos for a free-text search query. Candidates must match one of the search result
 * artists (or the query itself) through the strict artist helper and contain the query wording.
 */
export async function searchMusicVideosForQuery(
  query: string,
  artists: readonly string[],
  limit = 6,
  signal?: AbortSignal,
): Promise<MusicVideo[]> {
  const q = query.trim()
  if (!q || signal?.aborted) return []
  const targets = [...new Set([...artists.map(cleanArtistName), cleanArtistName(q)].filter(Boolean))]
  if (targets.length === 0) return []
  const key = `query:${normalizeArtist(q)}`
  const cached = readCache(key)
  if (cached) return cached.slice(0, limit)
  const entries = await searchYouTubeVideoEntries(`${q} official music video`, 24, signal)
  if (signal?.aborted) return []
  const videos = rankEntries(entries, targets, q, Math.max(limit, 8))
  writeCache(key, videos)
  return videos.slice(0, limit)
}
