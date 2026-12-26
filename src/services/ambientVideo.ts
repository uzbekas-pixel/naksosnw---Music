import type { Track } from '@/data/types'
import { searchYouTubeVideoEntries } from '@/services/discovery'
import { cleanArtistName, cleanTrackMetadata, foldText, normalizeArtist, normalizeCoreTitle } from '@/services/trackMetadata'
import { parseTrackTitle, VIDEO_ID } from '@/services/youtubeFilter'
import type { YouTubeEntry } from '@/services/youtubeFilter'

/** A verified official music video that may run as the ambient Lyrics View background. */
export interface AmbientVideoMatch {
  videoId: string
  title: string
  channel: string
  duration: number
}

/** How far a candidate clip may differ from the playing track's official length. */
const DURATION_TOLERANCE_SECONDS = 25
/** How many raw YouTube rows one video lookup asks for. */
const MAX_RESULTS = 12
const CACHE_TTL_MS = 12 * 60 * 60 * 1000
const MAX_CACHE_ENTRIES = 100
const STORAGE_KEY = 'monolith:ambient-video:v1'
const REJECTED_STORAGE_KEY = 'monolith:ambient-video:rejected:v1'

/**
 * Lyric / text overlays, static audio uploads, cover-art / single-image uploads, and non-studio
 * edits. A candidate whose title, channel, description or tags match any of these is rejected.
 */
const REJECT =
  /\b(?:lyrics?|lyric\s+video|karaoke|subtitles?|subs?|matn(?:i)?|official\s+audio|audio(?:\s+only)?|topic|provided\s+to\s+youtube|still|static|cover(?:\s+art)?|single\s+cover|album\s+cover|artwork|image|picture|photo|wallpaper|slowed|reverb|sped\s*up|spedup|8d|instrumental|nightcore|loop|1\s*hour|teaser|trailer|shorts?|snippet|reaction|ost|soundtrack|sound\s+track|full\s+album|playlist)\b|обложк|картинк|аудио|саундтрек|караоке|текст(?:\s+песни)?|с\s+текстом|тизер|фото/i

/** A visualizer is rejected unless the title explicitly names a live clip. */
const VISUALIZER = /\bvisuali[sz]er\b|визуализ/i
const LIVE_MARKER = /\b(?:live|concert|festival|performance)\b/i

/** Genuine dynamic music clips must carry one of these positive markers in the title. */
const CLIP =
  /\b(?:official\s+music\s+video|official\s+video|music\s+video|official\s+mv|mv|clip)\b|клип|видеоклип/i

interface CacheEntry {
  value: AmbientVideoMatch | null
  at: number
}

const memory = new Map<string, CacheEntry>()
/** Video ids that failed the runtime playback/freeze guard; never offered again this session. */
const rejectedVideos = new Set<string>()
let rejectedLoaded = false

function ensureRejectedLoaded(): void {
  if (rejectedLoaded) return
  rejectedLoaded = true
  try {
    const raw = sessionStorage.getItem(REJECTED_STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    if (Array.isArray(parsed)) {
      for (const id of parsed) if (typeof id === 'string' && VIDEO_ID.test(id)) rejectedVideos.add(id)
    }
  } catch {
    /* disabled storage: keep the in-memory rejections */
  }
}

function persistRejected(): void {
  try {
    const list = [...rejectedVideos].slice(-200)
    sessionStorage.setItem(REJECTED_STORAGE_KEY, JSON.stringify(list))
  } catch {
    /* disabled / full session storage */
  }
}

function isRejectedVideo(videoId: string | undefined): boolean {
  if (!videoId) return false
  ensureRejectedLoaded()
  return rejectedVideos.has(videoId)
}

/**
 * Mark a video as unsuitable for ambient playback after a runtime failure (frozen frame, error,
 * unstarted embed) and cache the track as having no usable ambient video so the next open falls
 * straight back to the gradient/mesh background without retrying the same broken clip.
 */
export function rejectAmbientVideo(trackId: string, videoId: string): void {
  ensureRejectedLoaded()
  if (videoId && VIDEO_ID.test(videoId)) {
    rejectedVideos.add(videoId)
    persistRejected()
  }
  if (trackId) store(trackId, null)
}

function readStored(): Record<string, CacheEntry> {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    return parsed as Record<string, CacheEntry>
  } catch {
    return {}
  }
}

function lookup(key: string): { hit: true; value: AmbientVideoMatch | null } | { hit: false } {
  const now = Date.now()
  const inMemory = memory.get(key)
  if (inMemory && now - inMemory.at < CACHE_TTL_MS) return { hit: true, value: inMemory.value }
  const stored = readStored()[key]
  if (stored && typeof stored.at === 'number' && now - stored.at < CACHE_TTL_MS) {
    memory.set(key, stored)
    return { hit: true, value: stored.value }
  }
  return { hit: false }
}

function store(key: string, value: AmbientVideoMatch | null): void {
  const now = Date.now()
  memory.set(key, { value, at: now })
  if (memory.size > MAX_CACHE_ENTRIES) {
    const oldest = [...memory.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, memory.size - MAX_CACHE_ENTRIES)
    for (const [entryKey] of oldest) memory.delete(entryKey)
  }
  try {
    const all = readStored()
    all[key] = { value, at: now }
    const fresh = Object.entries(all)
      .filter(([, entry]) => entry && typeof entry.at === 'number' && now - entry.at < CACHE_TTL_MS)
      .sort((a, b) => a[1].at - b[1].at)
      .slice(-MAX_CACHE_ENTRIES)
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(fresh)))
  } catch {
    /* disabled / full session storage: the in-memory cache still serves this tab */
  }
}

function tokens(value: string): string[] {
  return foldText(value).split(' ').filter(Boolean)
}

/** Strict artist ownership: both credits must token-match in one direction. */
function artistMatches(candidateArtist: string, expectedArtist: string): boolean {
  const candidate = tokens(candidateArtist)
  const expected = tokens(expectedArtist)
  if (candidate.length === 0 || expected.length === 0) return false
  if (normalizeArtist(candidateArtist) === normalizeArtist(expectedArtist)) return true
  const candidateSet = new Set(candidate)
  const expectedSet = new Set(expected)
  return expected.every((token) => candidateSet.has(token)) || candidate.every((token) => expectedSet.has(token))
}

/** Strict title match on the canonical core title. */
function titleMatches(candidateTitle: string, expectedTitle: string): boolean {
  const candidate = normalizeCoreTitle(candidateTitle)
  const expected = normalizeCoreTitle(expectedTitle)
  if (!candidate || !expected) return false
  if (candidate === expected) return true
  const candidateTokens = new Set(candidate.split(' ').filter(Boolean))
  return expected.split(' ').every((token) => candidateTokens.has(token))
}

function candidateMatchesTrack(entry: YouTubeEntry, track: Track, officialDuration: number): boolean {
  const rawTitle = entry.title ?? ''
  const channel = entry.channel ?? ''
  if (!rawTitle || !VIDEO_ID.test(entry.videoId ?? '')) return false
  if (entry.liveStatus && entry.liveStatus !== 'not_live') return false
  if (isRejectedVideo(entry.videoId)) return false
  // Reject cover / single-artwork / lyric / static-audio / non-studio markers across the title,
  // channel, description snippet and tags when the provider supplies them.
  const extras = [entry.description ?? '', ...(entry.tags ?? [])].join('\n')
  const haystack = `${rawTitle}\n${channel}\n${extras}`
  if (REJECT.test(haystack)) return false
  if (VISUALIZER.test(haystack) && !LIVE_MARKER.test(rawTitle)) return false
  // Require a positive official-clip marker.
  if (!CLIP.test(rawTitle)) return false
  const duration = typeof entry.duration === 'number' && entry.duration > 0 ? entry.duration : 0
  if (officialDuration > 0) {
    if (!duration) return false
    if (Math.abs(duration - officialDuration) > DURATION_TOLERANCE_SECONDS) return false
  }
  const parsed = parseTrackTitle(rawTitle, channel)
  const cleanedChannel = cleanArtistName(channel)
  // The upload must come from the artist's own channel (or an artist VEVO channel, which folds to
  // the artist name): a title match on a random re-upload channel is not enough for ambient use.
  if (!artistMatches(cleanedChannel, track.artist)) return false
  if (!artistMatches(parsed.artist ?? '', track.artist)) return false
  const expectedTitle = cleanTrackMetadata(track.title, track.artist).title || track.title
  return titleMatches(parsed.title, expectedTitle)
}

function scoreCandidate(entry: YouTubeEntry, track: Track, officialDuration: number): number {
  const rawTitle = entry.title ?? ''
  const channel = entry.channel ?? ''
  let score = 0
  if (/official\s+music\s+video/i.test(rawTitle)) score += 40
  else if (/official\s+video|official\s+mv/i.test(rawTitle)) score += 28
  else if (/music\s+video/i.test(rawTitle)) score += 20
  else score += 12
  if (/клип/i.test(rawTitle)) score += 22
  const cleanedChannel = normalizeArtist(cleanArtistName(channel))
  if (cleanedChannel && cleanedChannel === normalizeArtist(track.artist)) score += 25
  else if (/vevo/i.test(channel)) score += 10
  const views = typeof entry.viewCount === 'number' ? entry.viewCount : 0
  if (views > 0) score += Math.min(20, Math.max(0, Math.log10(views)) * 4)
  if (officialDuration > 0 && entry.duration) score -= Math.abs(entry.duration - officialDuration) * 0.4
  return score
}

/**
 * Find and verify an official music video for a track. Returns null when no candidate passes every
 * strict rule (title/channel markers, artist + title ownership, duration tolerance). Positive and
 * negative results are cached per track id in memory and `sessionStorage`.
 */
export async function findAmbientVideo(
  track: Track,
  durationHint = 0,
  signal?: AbortSignal,
): Promise<AmbientVideoMatch | null> {
  if (signal?.aborted) return null
  const cached = lookup(track.id)
  if (cached.hit) {
    if (!cached.value) return null
    if (!isRejectedVideo(cached.value.videoId)) return cached.value
    store(track.id, null)
    return null
  }
  const { title, artist } = cleanTrackMetadata(track.title, track.artist)
  if (!title || !artist) return null
  const officialDuration = track.duration && track.duration > 0 ? track.duration : durationHint
  const query = `${artist} ${title} official music video`
  const entries = await searchYouTubeVideoEntries(query, MAX_RESULTS, signal)
  if (signal?.aborted) return null
  const candidates = entries.filter((entry) => candidateMatchesTrack(entry, track, officialDuration))
  if (candidates.length === 0) {
    // Only cache a miss when the official length was known (so the strict check actually ran).
    if (officialDuration > 0) store(track.id, null)
    return null
  }
  candidates.sort(
    (a, b) =>
      scoreCandidate(b, track, officialDuration) - scoreCandidate(a, track, officialDuration),
  )
  const best = candidates[0]
  const match: AmbientVideoMatch = {
    videoId: best.videoId ?? '',
    title: best.title ?? '',
    channel: best.channel ?? '',
    duration: typeof best.duration === 'number' ? best.duration : 0,
  }
  store(track.id, match)
  return match
}
