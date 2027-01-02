/**
 * Server-side YouTube resolution for the Vercel functions under `/api/music`.
 *
 * The dev / preview server extracts audio locally with `yt-dlp` (see `server/musicApi.ts`), which
 * has no place inside a Vercel Serverless Function. Production therefore talks to public
 * Invidious / Piped instances natively from the function: server-side there is no browser CORS
 * block, and a dead instance costs nothing but a fast, per-instance timeout. Instances are raced in
 * parallel and the first real answer wins; YouTube's oEmbed endpoint is the metadata safety net
 * when every instance is down.
 *
 * The relevance / title cleanup is the *same* dependency-free module the browser provider uses
 * (`src/services/youtubeFilter.ts`), so a search is filtered and ranked identically whether it ran
 * through yt-dlp locally or a public API in production — one provider logic, one fallback chain.
 */

import type { ServerResponse } from 'node:http'
import { VIDEO_ID, parseTrackTitle, rankEntries, type YouTubeEntry } from '../../src/services/youtubeFilter.ts'

/** Must match `API_BASE` in `src/services/discovery.ts`. */
export const MOUNT = '/api/music'
/** How many rows a search returns when the caller does not ask for a size. */
export const DEFAULT_LIMIT = 15

/** Short enough that a dead instance never stalls a request, long enough for a slow one to answer. */
const TIMEOUT_MS = 4000
/** The early-header CORS surface every endpoint shares; the audio proxy adds its own on top. */
export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type',
  'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range',
  'Cache-Control': 'no-store',
}
/** Instances reject requests that don't look like they come from a browser. */
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

/**
 * Public instances, raced in parallel. Invidious is preferred for stream URLs — its `local=true`
 * proxied formats are full-length — and Piped's `/streams/{id}` is the fallback. The extra entries
 * are pure redundancy: a dead host just loses the race. Mirrors the client lists in
 * `src/services/discovery.ts`, so both sides know the same pool of instances.
 */
const INVIDIOUS_INSTANCES = [
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://yewtu.be',
  'https://yt.chocolatemoo53.com',
]
// Dead Piped mirrors (410 Gone / 502 Bad Gateway) are retired; current public API mirrors are raced.
const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://api.piped.private.coffee',
  'https://pipedapi.ducks.party',
]

/** The wire shape the frontend's `backendSearch` / `backendVideo` consume. */
export interface ApiTrack {
  videoId: string
  title: string
  artist: string
  duration?: number
  thumbnail?: string
  /** Original upload title before cleaning, so the Hub can parse episode markers. */
  rawTitle?: string
}

/** One resolved import row: either a YouTube track (`yt-` id) or a direct-link stream. */
export interface ResolvedTrackPayload {
  id: string
  title: string
  artist: string
  src: string
  artwork?: string
  duration?: number
  online: true
}

export interface ResolvedImportPayload {
  name: string
  tracks: ResolvedTrackPayload[]
}

/* ------------------------------------------- transport ----------------------------------------- */

/** Write a JSON body with the shared CORS / no-store headers. */
export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS })
  res.end(JSON.stringify(body))
}

/** Answer a CORS preflight; returns true when the request was an OPTIONS and is already answered. */
export function preflight(req: { method?: string }, res: ServerResponse): boolean {
  if (req.method !== 'OPTIONS') return false
  res.writeHead(204, CORS_HEADERS)
  res.end()
  return true
}

/** The request URL, parsed against a dummy origin since a function only sees the path. */
export function requestUrl(req: { url?: string }): URL {
  return new URL(req.url ?? '/', 'http://localhost')
}

/**
 * GET + parse with a hard per-call timeout. Any failure — offline, a dead host, an `error` payload
 * (these APIs signal "not found" with HTTP 200) — resolves null rather than throwing.
 */
async function getJson<T>(url: string, timeoutMs = TIMEOUT_MS): Promise<T | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    })
    if (!res.ok) return null
    const data = (await res.json()) as (T & { error?: unknown }) | null
    if (!data || typeof data !== 'object' || 'error' in data) return null
    return data as T
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Resolve with the first non-null result; null once every task has resolved null or failed. */
function firstResult<T>(tasks: Promise<T | null>[]): Promise<T | null> {
  if (tasks.length === 0) return Promise.resolve(null)
  return new Promise((resolve) => {
    let pending = tasks.length
    for (const task of tasks) {
      void task
        .then((value) => {
          if (value !== null) resolve(value)
          else if (--pending === 0) resolve(null)
        })
        .catch(() => {
          if (--pending === 0) resolve(null)
        })
    }
  })
}

/**
 * Resolve with the first result that satisfies `preferred`; otherwise, once every task has settled,
 * with the first non-null (non-preferred) result, or null. Lets the stream race stay parallel while
 * making a browser-compatible stream beat a faster one: a decodable `audio/mp4` wins as soon as it
 * answers, and a `webm`/opus stream is only accepted after nothing better turned up anywhere.
 */
function firstPreferred<T>(tasks: Promise<T | null>[], preferred: (value: T) => boolean): Promise<T | null> {
  if (tasks.length === 0) return Promise.resolve(null)
  return new Promise((resolve) => {
    let pending = tasks.length
    let fallback: T | null = null
    let settled = false
    const finish = (value: T | null) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    for (const task of tasks) {
      void task
        .then((value) => {
          if (value !== null) {
            if (preferred(value)) { finish(value); return }
            fallback ??= value
          }
          if (--pending === 0) finish(fallback)
        })
        .catch(() => {
          if (--pending === 0) finish(fallback)
        })
    }
  })
}

/* ----------------------------------------- normalization --------------------------------------- */

interface Thumb {
  url?: string
  width?: number
}

/** Largest thumbnail available, or undefined when the provider returned none. */
function pickThumbnail(thumbs: Thumb[] | undefined): string | undefined {
  let best: Thumb | undefined
  for (const thumb of thumbs ?? []) {
    if (!thumb.url) continue
    if (!best || (thumb.width ?? 0) > (best.width ?? 0)) best = thumb
  }
  return best?.url
}

/** Widest thumbnail, falling back to YouTube's always-available still. */
function thumbnailFor(videoId: string, url: string | undefined): string {
  return url ?? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
}

/** Only a real http(s) resource can be handed to the audio element or proxied. */
function isStreamUrl(url: string | undefined): url is string {
  if (!url) return false
  try {
    const { protocol, hostname } = new URL(url)
    return (protocol === 'https:' || protocol === 'http:') && hostname.length > 0
  } catch {
    return false
  }
}

/** A filtered YouTube entry -> the wire track shape; null when it has no usable id / title. */
function toApiTrack(entry: YouTubeEntry): ApiTrack | null {
  const id = entry.videoId
  if (!id || !VIDEO_ID.test(id) || !entry.title) return null
  const { title, artist } = parseTrackTitle(entry.title, entry.channel)
  return {
    videoId: id,
    title,
    artist,
    duration: typeof entry.duration === 'number' && entry.duration > 0 ? Math.round(entry.duration) : undefined,
    thumbnail: thumbnailFor(id, pickThumbnail(entry.thumbnails)),
    rawTitle: entry.title,
  }
}

/* ------------------------------------------- search -------------------------------------------- */

interface InvidiousSearchItem {
  videoId?: string
  title?: string
  author?: string
  lengthSeconds?: number
  videoThumbnails?: Thumb[]
  liveNow?: boolean
  viewCount?: number
}

interface PipedSearchItem {
  url?: string
  title?: string
  uploaderName?: string
  duration?: number
  thumbnail?: string
  views?: number
}

interface PipedSearchResponse {
  items?: PipedSearchItem[]
}

/** An Invidious search / playlist item -> the shared entry shape. */
function invidiousItemToEntry(item: InvidiousSearchItem): YouTubeEntry {
  return {
    videoId: item.videoId,
    title: item.title,
    duration: item.lengthSeconds,
    channel: item.author,
    thumbnails: item.videoThumbnails,
    liveStatus: item.liveNow ? 'live' : undefined,
    viewCount: item.viewCount,
  }
}

/** A Piped item (`/search` or `/playlists`) -> the shared entry shape; null when it has no video id. */
function pipedItemToEntry(item: PipedSearchItem): YouTubeEntry | null {
  const videoId = item.url ? /[?&]v=([\w-]{11})/.exec(item.url)?.[1] : undefined
  if (!videoId) return null
  return {
    videoId,
    title: item.title,
    duration: item.duration,
    channel: item.uploaderName,
    thumbnails: item.thumbnail ? [{ url: item.thumbnail }] : undefined,
    viewCount: item.views,
  }
}

/**
 * One Invidious instance's search rows, or null when it is down / empty. Invidious pages are ~20
 * rows, so a widened pool fetches up to three pages in parallel and merges them without duplicate
 * video ids, keeping provider order.
 */
async function invidiousSearchHost(host: string, query: string, ask: number): Promise<YouTubeEntry[] | null> {
  const pages = Math.min(Math.max(Math.ceil(ask / 20), 1), 3)
  const data = await Promise.all(
    Array.from({ length: pages }, (_, index) =>
      getJson<InvidiousSearchItem[]>(
        `${host}/api/v1/search?q=${encodeURIComponent(query)}&type=video&sort_by=relevance&page=${index + 1}`,
      ),
    ),
  )
  if (!Array.isArray(data[0])) return null
  const seen = new Set<string>()
  const entries: YouTubeEntry[] = []
  for (const page of data) {
    if (!Array.isArray(page)) continue
    for (const item of page) {
      const entry = invidiousItemToEntry(item)
      if (!entry.videoId || seen.has(entry.videoId)) continue
      seen.add(entry.videoId)
      entries.push(entry)
    }
  }
  return entries.length > 0 ? entries.slice(0, ask) : null
}

/** The Piped equivalent of `invidiousSearchHost`. */
async function pipedSearchHost(host: string, query: string, ask: number): Promise<YouTubeEntry[] | null> {
  const path = `/search?q=${encodeURIComponent(query)}&filter=videos`
  const data = await getJson<PipedSearchResponse>(`${host}${path}`)
  const items = data?.items
  if (!Array.isArray(items)) return null
  const entries = items
    .slice(0, ask)
    .map(pipedItemToEntry)
    .filter((e): e is YouTubeEntry => e !== null)
  return entries.length > 0 ? entries : null
}

/**
 * Relevance-ranked YouTube search. Every instance is asked at once and the first non-empty answer
 * is filtered through the shared `rankEntries`, so the result set matches a local backend search.
 */
export async function searchYouTube(
  query: string,
  limit: number,
  targetDuration = 0,
  category = false,
  hub = false,
): Promise<ApiTrack[]> {
  const ask = Math.min(limit * 3, 100)
  const entries = await firstResult<YouTubeEntry[]>([
    ...INVIDIOUS_INSTANCES.map((host) => invidiousSearchHost(host, query, ask)),
    ...PIPED_INSTANCES.map((host) => pipedSearchHost(host, query, ask)),
  ])
  // Hub searches keep long-form / non-music rows; skip the music-only ranking filter.
  if (hub) {
    return (entries ?? [])
      .map(toApiTrack)
      .filter((t): t is ApiTrack => t !== null)
      .slice(0, limit)
  }
  return rankEntries(entries ?? [], query, limit, targetDuration, { category })
    .map(toApiTrack)
    .filter((t): t is ApiTrack => t !== null)
}

/* --------------------------------------- video + stream ---------------------------------------- */

interface InvidiousFormat {
  url?: string
  type?: string
  bitrate?: string
}

interface PipedStream {
  url?: string
  bitrate?: number
  mimeType?: string
}

interface InvidiousVideo {
  title?: string
  author?: string
  lengthSeconds?: number
  videoThumbnails?: Thumb[]
  adaptiveFormats?: InvidiousFormat[]
}

interface PipedStreams {
  title?: string
  uploader?: string
  duration?: number
  thumbnailUrl?: string
  audioStreams?: PipedStream[]
}

/** One resolved, browser-playable audio stream and the MIME the proxy must advertise for it. */
export interface AudioStream {
  url: string
  mime?: string
}

/** What an instance can tell us about one video, in one request. */
interface ProviderVideo {
  title?: string
  artist?: string
  duration?: number
  thumbnail?: string
  stream?: AudioStream
}

/** Strip codec parameters: `audio/mp4; codecs="…"` -> `audio/mp4`. */
function baseMime(mime: string | undefined): string | undefined {
  if (!mime) return undefined
  const base = mime.split(';')[0]?.trim().toLowerCase()
  return base || undefined
}

/**
 * Codec preference for browser playback. `audio/mp4` (m4a/AAC) plays everywhere, including iOS,
 * Safari and most Android WebViews; `webm`/`opus` is rejected by them with "Source not found or not
 * supported", so a higher-bitrate Opus stream must never win over a decodable m4a one.
 */
function codecPreference(mime: string | undefined): number {
  const base = baseMime(mime)
  if (!base) return 0
  if (base.includes('mp4') || base.includes('m4a') || base.includes('aac')) return 2
  if (base.includes('mpeg') || base.includes('mp3')) return 1
  return 0
}

/** True when candidate A is the better pick: a more compatible codec wins, then the higher bitrate. */
function isBetterAudio(
  mimeA: string | undefined,
  bitrateA: string | number | undefined,
  mimeB: string | undefined,
  bitrateB: string | number | undefined,
): boolean {
  const preference = codecPreference(mimeA) - codecPreference(mimeB)
  if (preference !== 0) return preference > 0
  return Number(bitrateA ?? 0) > Number(bitrateB ?? 0)
}

/** Best (most compatible, then highest-bitrate) audio-only Invidious format, or undefined. */
function bestInvidiousAudio(formats: InvidiousFormat[]): AudioStream | undefined {
  let best: InvidiousFormat | undefined
  for (const format of formats) {
    if (!(format.type ?? '').startsWith('audio') || !isStreamUrl(format.url)) continue
    if (!best || isBetterAudio(format.type, format.bitrate, best.type, best.bitrate)) best = format
  }
  return best?.url ? { url: best.url, mime: baseMime(best.type) } : undefined
}

/** Best (most compatible, then highest-bitrate) audio-only Piped stream, or undefined. */
function bestPipedAudio(formats: PipedStream[]): AudioStream | undefined {
  let best: PipedStream | undefined
  for (const format of formats) {
    if (!(format.mimeType ?? '').startsWith('audio') || !isStreamUrl(format.url)) continue
    if (!best || isBetterAudio(format.mimeType, format.bitrate, best.mimeType, best.bitrate)) best = format
  }
  return best?.url ? { url: best.url, mime: baseMime(best.mimeType) } : undefined
}

/** One Invidious instance's metadata + stream URL. `local=true` keeps the stream on the instance. */
async function invidiousVideoHost(host: string, id: string): Promise<ProviderVideo | null> {
  const data = await getJson<InvidiousVideo>(`${host}/api/v1/videos/${id}?local=true`)
  if (!data?.title) return null
  return {
    title: data.title,
    artist: data.author,
    duration: data.lengthSeconds,
    thumbnail: pickThumbnail(data.videoThumbnails),
    stream: bestInvidiousAudio(data.adaptiveFormats ?? []),
  }
}

/** The Piped equivalent of `invidiousVideoHost`. */
async function pipedVideoHost(host: string, id: string): Promise<ProviderVideo | null> {
  const data = await getJson<PipedStreams>(`${host}/streams/${id}`)
  if (!data?.title) return null
  return {
    title: data.title,
    artist: data.uploader,
    duration: data.duration,
    thumbnail: data.thumbnailUrl,
    stream: bestPipedAudio(data.audioStreams ?? []),
  }
}

/** YouTube's oEmbed endpoint: the metadata safety net when no instance answers. */
async function oembed(id: string): Promise<ProviderVideo | null> {
  const target = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)
  const data = await getJson<{ title?: string; author_name?: string; thumbnail_url?: string }>(
    `https://www.youtube.com/oembed?url=${target}&format=json`,
    5000,
  )
  if (!data?.title) return null
  return { title: data.title, artist: data.author_name, thumbnail: data.thumbnail_url }
}

/** Metadata for one video, from whichever instance answers first, oEmbed as the last resort. */
export async function videoInfo(id: string): Promise<ApiTrack | null> {
  if (!VIDEO_ID.test(id)) return null
  const meta =
    (await firstResult<ProviderVideo>([
      ...INVIDIOUS_INSTANCES.map((host) => invidiousVideoHost(host, id)),
      ...PIPED_INSTANCES.map((host) => pipedVideoHost(host, id)),
    ])) ?? (await oembed(id))
  if (!meta?.title) return null
  const { title, artist } = parseTrackTitle(meta.title, meta.artist)
  return {
    videoId: id,
    title,
    artist,
    duration: typeof meta.duration === 'number' && meta.duration > 0 ? Math.round(meta.duration) : undefined,
    thumbnail: thumbnailFor(id, meta.thumbnail),
  }
}

/**
 * Probe a resolved stream URL with a tiny Range request. A googlevideo URL routinely answers 403 to
 * a datacenter IP (Vercel), and handing such a URL to the audio element is precisely what surfaced
 * as "Source not found or not supported" — so only a URL that really answers 200/206 is accepted.
 */
async function verifyStream(url: string, timeoutMs = 2000): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      headers: { Range: 'bytes=0-1', 'User-Agent': USER_AGENT, Referer: 'https://www.youtube.com/' },
      signal: controller.signal,
    })
    void res.body?.cancel()
    return res.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The best audio stream for a video that both resolves *and* actually answers. Instances are asked
 * in parallel; each candidate is verified before it is handed back, so the proxy never returns a
 * 403 body. A browser-compatible `audio/mp4` (m4a/AAC) — or an mp3 — beats a faster `webm`/opus
 * stream, because iOS, Safari and Android WebViews reject webm/opus outright (see `codecPreference`);
 * the winning MIME travels with the URL so the proxy can forward it verbatim.
 */
/** Resolved streams are cached briefly: public instance URLs stay valid for minutes, and Range
 * retries / adjacent-track prefetch then skip the whole instance race. */
const STREAM_CACHE_TTL_MS = 5 * 60_000
const STREAM_CACHE_MAX = 100
/** A video with no playable stream is remembered briefly so retries do not flood all instances. */
const STREAM_MISS_TTL_MS = 30_000
/** A permanent 410/404 from the upstream audio host marks the video Gone for this session window. */
const STREAM_GONE_TTL_MS = 30 * 60_000
const resolvedStreams = new Map<string, { stream: AudioStream; at: number }>()
const missedStreams = new Map<string, number>()
const goneStreams = new Map<string, number>()
/** Concurrent resolutions of one video share a single race (prefetch + first play). */
const resolvingStreams = new Map<string, Promise<AudioStream | null>>()

/** Drop a cached stream (and any recent negative result) so the next request re-resolves it. */
export function forgetStream(id: string): void {
  resolvedStreams.delete(id)
  missedStreams.delete(id)
}

/** Remember a permanent upstream Gone response so retries do not re-extract the same video. */
export function markStreamGone(id: string): void {
  goneStreams.set(id, Date.now())
  resolvedStreams.delete(id)
  missedStreams.delete(id)
  if (goneStreams.size > STREAM_CACHE_MAX) {
    const oldest = [...goneStreams.entries()]
      .sort((a, b) => a[1] - b[1])
      .slice(0, goneStreams.size - STREAM_CACHE_MAX)
    for (const [key] of oldest) goneStreams.delete(key)
  }
}

/** True while the video is in its 410 Gone skip window. */
export function isStreamGone(id: string): boolean {
  const at = goneStreams.get(id)
  if (at === undefined) return false
  if (Date.now() - at < STREAM_GONE_TTL_MS) return true
  goneStreams.delete(id)
  return false
}

/**
 * Bounded per-video cooldown after a transient stream failure (a 503 upstream error, an aborted or
 * truncated body, or no resolvable upstream at all). Rapid Range retries from the audio element and
 * repeated client recovery attempts then get a fast 503 with `Retry-After` instead of hammering
 * yt-dlp and the upstream host for the same failing video.
 */
const STREAM_FAIL_BASE_MS = 5_000
const STREAM_FAIL_MAX_MS = 60_000
const failedStreams = new Map<string, { count: number; at: number; until: number }>()

/** Remaining cooldown (ms) for a video whose stream failed recently; 0 when a request may run. */
export function streamCooldownRemaining(id: string): number {
  const hit = failedStreams.get(id)
  if (!hit) return 0
  const left = hit.until - Date.now()
  if (left <= 0) {
    failedStreams.delete(id)
    return 0
  }
  return left
}

/** Record a transient stream failure and arm an exponentially growing, capped cooldown. */
export function noteStreamFailure(id: string): void {
  if (isStreamGone(id)) return
  const now = Date.now()
  const prev = failedStreams.get(id)
  const count = prev && now - prev.at < STREAM_FAIL_MAX_MS * 4 ? prev.count + 1 : 1
  const wait = Math.min(STREAM_FAIL_MAX_MS, STREAM_FAIL_BASE_MS * 2 ** (count - 1))
  failedStreams.set(id, { count, at: now, until: now + wait })
  if (failedStreams.size > STREAM_CACHE_MAX) {
    for (const [key, hit] of failedStreams) {
      if (hit.until <= now) failedStreams.delete(key)
    }
    if (failedStreams.size > STREAM_CACHE_MAX) {
      const oldest = [...failedStreams.entries()]
        .sort((a, b) => a[1].at - b[1].at)
        .slice(0, failedStreams.size - STREAM_CACHE_MAX)
      for (const [key] of oldest) failedStreams.delete(key)
    }
  }
}

/** Clear a video's failure cooldown once its stream actually answers. */
export function clearStreamFailure(id: string): void {
  failedStreams.delete(id)
}

function rememberResolvedStream(id: string, stream: AudioStream): void {
  resolvedStreams.set(id, { stream, at: Date.now() })
  if (resolvedStreams.size > STREAM_CACHE_MAX) {
    const oldest = [...resolvedStreams.entries()]
      .sort((a, b) => a[1].at - b[1].at)
      .slice(0, resolvedStreams.size - STREAM_CACHE_MAX)
    for (const [key] of oldest) resolvedStreams.delete(key)
  }
}

export async function audioStreamUrl(id: string): Promise<AudioStream | null> {
  if (!VIDEO_ID.test(id)) return null
  if (isStreamGone(id)) return null
  const cached = resolvedStreams.get(id)
  if (cached && Date.now() - cached.at < STREAM_CACHE_TTL_MS) return cached.stream
  if (cached) resolvedStreams.delete(id)
  const missedAt = missedStreams.get(id)
  if (missedAt !== undefined) {
    if (Date.now() - missedAt < STREAM_MISS_TTL_MS) return null
    missedStreams.delete(id)
  }
  const pending = resolvingStreams.get(id)
  if (pending) return pending
  const task = (async (): Promise<AudioStream | null> => {
    const tasks = [
      ...INVIDIOUS_INSTANCES.map((host) => invidiousVideoHost(host, id)),
      ...PIPED_INSTANCES.map((host) => pipedVideoHost(host, id)),
    ].map(async (video) => {
      const stream = (await video)?.stream
      if (!stream) return null
      return (await verifyStream(stream.url)) ? stream : null
    })
    const stream = await firstPreferred<AudioStream>(tasks, (value) => codecPreference(value.mime) >= 1)
    if (stream && !isStreamGone(id)) {
      missedStreams.delete(id)
      rememberResolvedStream(id, stream)
    } else {
      missedStreams.set(id, Date.now())
      if (missedStreams.size > STREAM_CACHE_MAX) {
        const now = Date.now()
        for (const [key, at] of missedStreams) {
          if (now - at >= STREAM_MISS_TTL_MS) missedStreams.delete(key)
        }
      }
    }
    return stream
  })()
  resolvingStreams.set(id, task)
  try {
    return await task
  } finally {
    if (resolvingStreams.get(id) === task) resolvingStreams.delete(id)
  }
}

/* ------------------------------------------ playlists ------------------------------------------ */

interface InvidiousPlaylist {
  title?: string
  videos?: InvidiousSearchItem[]
}

interface PipedPlaylist {
  name?: string
  relatedStreams?: PipedSearchItem[]
}

/** One Invidious instance's playlist rows, or null when it is down / empty. */
async function invidiousPlaylistHost(host: string, listId: string): Promise<{ name: string; entries: YouTubeEntry[] } | null> {
  const data = await getJson<InvidiousPlaylist>(`${host}/api/v1/playlists/${listId}`)
  const videos = data?.videos
  if (!Array.isArray(videos) || videos.length === 0) return null
  return { name: data?.title ?? 'YouTube playlist', entries: videos.map(invidiousItemToEntry) }
}

/** The Piped equivalent of `invidiousPlaylistHost`. */
async function pipedPlaylistHost(host: string, listId: string): Promise<{ name: string; entries: YouTubeEntry[] } | null> {
  const data = await getJson<PipedPlaylist>(`${host}/playlists/${listId}`)
  const streams = data?.relatedStreams
  if (!Array.isArray(streams) || streams.length === 0) return null
  const entries = streams
    .map(pipedItemToEntry)
    .filter((e): e is YouTubeEntry => e !== null)
  return entries.length > 0 ? { name: data?.name ?? 'YouTube playlist', entries } : null
}

/** A YouTube playlist link -> its videos as wire tracks, or null when no instance has it. */
export async function youtubePlaylist(listId: string): Promise<{ name: string; tracks: ApiTrack[] } | null> {
  const hit = await firstResult<{ name: string; entries: YouTubeEntry[] }>([
    ...INVIDIOUS_INSTANCES.map((host) => invidiousPlaylistHost(host, listId)),
    ...PIPED_INSTANCES.map((host) => pipedPlaylistHost(host, listId)),
  ])
  if (!hit) return null
  // Playlists are already ordered by the user, so they are not re-ranked.
  const tracks = hit.entries.map(toApiTrack).filter((t): t is ApiTrack => t !== null)
  return tracks.length > 0 ? { name: hit.name, tracks } : null
}

/* ---------------------------------------- direct audio ----------------------------------------- */

const AUDIO_EXT = /\.(?:mp3|m4a|wav|flac|ogg|oga|opus|aac|weba)$/i

/** True for a link that points straight at an audio file (`.mp3`, `.m4a`, …). */
export function isDirectAudioUrl(input: string): boolean {
  if (!/^https?:\/\//i.test(input)) return false
  try {
    return AUDIO_EXT.test(new URL(input).pathname)
  } catch {
    return false
  }
}

/** A stable, provider-less id derived from the link, so re-importing the same URL dedupes. */
export function linkTrackId(url: string): string {
  let hash = 5381
  for (let i = 0; i < url.length; i++) hash = ((hash << 5) + hash + url.charCodeAt(i)) >>> 0
  return `web-${hash.toString(36)}`
}

/** The file name (sans extension) behind a direct audio link, used as the track title. */
export function linkTitle(url: string): string {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '')
    return last.replace(/\.[^.]+$/, '') || 'Audio link'
  } catch {
    return 'Audio link'
  }
}
