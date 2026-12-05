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
const TIMEOUT_MS = 6000
/** The early-header CORS surface every endpoint shares; the audio proxy adds its own on top. */
export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type',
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
]
const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.private.coffee',
]

/** The wire shape the frontend's `backendSearch` / `backendVideo` consume. */
export interface ApiTrack {
  videoId: string
  title: string
  artist: string
  duration?: number
  thumbnail?: string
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

/** One Invidious instance's search rows, or null when it is down / empty. */
async function invidiousSearchHost(host: string, query: string, ask: number): Promise<YouTubeEntry[] | null> {
  const path = `/api/v1/search?q=${encodeURIComponent(query)}&type=video&sort_by=relevance`
  const data = await getJson<InvidiousSearchItem[]>(`${host}${path}`)
  if (!Array.isArray(data)) return null
  const entries = data.slice(0, ask).map(invidiousItemToEntry)
  return entries.length > 0 ? entries : null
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
export async function searchYouTube(query: string, limit: number): Promise<ApiTrack[]> {
  const ask = Math.min(limit * 3, 50)
  const entries = await firstResult<YouTubeEntry[]>([
    ...INVIDIOUS_INSTANCES.map((host) => invidiousSearchHost(host, query, ask)),
    ...PIPED_INSTANCES.map((host) => pipedSearchHost(host, query, ask)),
  ])
  return rankEntries(entries ?? [], query, limit)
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

/** What an instance can tell us about one video, in one request. */
interface ProviderVideo {
  title?: string
  artist?: string
  duration?: number
  thumbnail?: string
  streamUrl?: string
}

/** Highest-bitrate audio-only stream with a usable URL, or undefined when none qualify. */
function bestInvidiousAudio(formats: InvidiousFormat[]): InvidiousFormat | undefined {
  let best: InvidiousFormat | undefined
  for (const format of formats) {
    if (!(format.type ?? '').startsWith('audio') || !isStreamUrl(format.url)) continue
    if (!best || Number(format.bitrate ?? 0) > Number(best.bitrate ?? 0)) best = format
  }
  return best
}

/** Highest-bitrate Piped audio-only stream with a usable URL, or undefined when none qualify. */
function bestPipedAudio(formats: PipedStream[]): PipedStream | undefined {
  let best: PipedStream | undefined
  for (const format of formats) {
    if (!(format.mimeType ?? '').startsWith('audio') || !isStreamUrl(format.url)) continue
    if (!best || (format.bitrate ?? 0) > (best.bitrate ?? 0)) best = format
  }
  return best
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
    streamUrl: bestInvidiousAudio(data.adaptiveFormats ?? [])?.url,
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
    streamUrl: bestPipedAudio(data.audioStreams ?? [])?.url,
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

/** The best audio-only stream URL for a video, from whichever instance returns one first. */
export async function audioStreamUrl(id: string): Promise<string | null> {
  if (!VIDEO_ID.test(id)) return null
  const tasks = [
    ...INVIDIOUS_INSTANCES.map((host) => invidiousVideoHost(host, id)),
    ...PIPED_INSTANCES.map((host) => pipedVideoHost(host, id)),
  ].map((video) => video.then((hit) => (hit?.streamUrl ? { url: hit.streamUrl } : null)))
  const result = await firstResult<{ url: string }>(tasks)
  return result?.url ?? null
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
