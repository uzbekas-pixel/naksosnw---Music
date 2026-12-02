/**
 * Local YouTube backend for the dev / preview server (`/api/music/*`).
 *
 * Public Invidious / Piped instances are flaky and hand out audio URLs that expire, so search and
 * audio extraction run locally through `yt-dlp` (bundled by `youtube-dl-exec`). The audio itself is
 * proxied — never redirected — so the browser only ever sees a same-origin, non-expiring
 * `/api/music/stream?id=…` URL that supports Range requests and keeps the Web Audio graph audible.
 *
 * Routes (mounted by the `musicApi` Vite plugin):
 *   GET /api/music/search?q=…&limit=15  → { tracks: [{ videoId, title, artist, duration, thumbnail }] }
 *   GET /api/music/video?id=…           → { videoId, title, artist, duration, thumbnail }
 *   GET /api/music/stream?id=…          → forwards the audio bytes (Range-aware)
 *   GET /api/music/health               → { ok: true } — a cheap liveness probe for the middleware
 *
 * Every failure answers with a non-2xx JSON `{ error }`, which the frontend treats as "backend
 * unavailable" and falls back to the public providers. Failures are also logged to the Vite
 * terminal under the `[music-api]` prefix, since a JSON error alone is easy to miss.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Connect, Plugin } from 'vite'
// `youtube-dl-exec` is CommonJS; under `nodenext` only its named export is typed as callable.
import { youtubeDl } from 'youtube-dl-exec'

/** Must match `API_BASE` in `src/services/discovery.ts`. */
const MOUNT = '/api/music'
const DEFAULT_LIMIT = 15
/** Kept short so a slow extractor call still answers well inside the frontend's fetch timeout. */
const UPSTREAM_TIMEOUT_MS = 20_000
/** googlevideo stream URLs are IP-locked and time-limited; refresh them well before they expire. */
const STREAM_TTL_MS = 10 * 60_000
/** googlevideo rejects requests that don't look like they come from a browser. */
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const VIDEO_ID = /^[\w-]{11}$/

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
function cleanTitle(raw: string): string {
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
function cleanChannel(channel?: string): string | undefined {
  const name = channel?.replace(TOPIC_CHANNEL, '').trim()
  return name || undefined
}

/**
 * Split a cleaned "Artist - Title" title into its parts. Returns just the title when there is no
 * separator, or when the left-hand side is too long to plausibly be an artist name.
 */
function splitArtistTitle(raw: string): { artist?: string; title: string } {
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
function parseTrackTitle(raw: string, channel?: string): { title: string; artist: string } {
  const split = splitArtistTitle(raw)
  const artist = split.artist ?? cleanChannel(channel) ?? 'YouTube'
  return { title: split.title, artist }
}


interface Thumbnail {
  url?: string
  width?: number
}

interface SearchEntry {
  id?: string
  title?: string
  duration?: number
  uploader?: string
  channel?: string
  thumbnails?: Thumbnail[]
}

interface SearchPayload {
  entries?: SearchEntry[]
}

interface VideoPayload {
  id?: string
  title?: string
  duration?: number
  uploader?: string
  channel?: string
  thumbnail?: string
  thumbnails?: Thumbnail[]
}

/** The wire shape the frontend consumes. */
interface ApiTrack {
  videoId: string
  title: string
  artist: string
  duration?: number
  thumbnail?: string
}

/** Widest thumbnail, falling back to YouTube's always-available still. */
function thumbnailFor(videoId: string, thumbs: Thumbnail[] | undefined, fallback?: string): string {
  let best: Thumbnail | undefined
  for (const thumb of thumbs ?? []) {
    if (!thumb.url) continue
    if (!best || (thumb.width ?? 0) > (best.width ?? 0)) best = thumb
  }
  return best?.url ?? fallback ?? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
}

function toApiTrack(entry: SearchEntry): ApiTrack | null {
  if (!entry.id || !VIDEO_ID.test(entry.id) || !entry.title) return null
  const { title, artist } = parseTrackTitle(entry.title, entry.uploader ?? entry.channel)
  return {
    videoId: entry.id,
    title,
    artist,
    duration: typeof entry.duration === 'number' && entry.duration > 0 ? Math.round(entry.duration) : undefined,
    thumbnail: thumbnailFor(entry.id, entry.thumbnails),
  }
}

/** First line of a possibly multi-line error, so the JSON payload stays readable. */
function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.split('\n')[0] || 'yt-dlp failed'
  return 'yt-dlp failed'
}

/** Prefixed logging so every backend line stands out in the Vite terminal output. */
function log(message: string): void {
  console.log(`[music-api] ${message}`)
}

/**
 * Fallback log for a failure the client only sees as a generic 502. Without this a failing yt-dlp
 * extraction leaves no trace in the dev server, which is exactly the "stream not reachable" symptom.
 */
function logFailure(what: string, error: unknown): void {
  console.error(`[music-api] ${what}: ${errorMessage(error)}`)
}

function isHttp(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('http://')
}

/* ---------------------------------------- yt-dlp calls ---------------------------------------- */

async function searchYouTube(query: string, limit: number): Promise<ApiTrack[]> {
  const payload = (await youtubeDl(
    `ytsearch${limit}:${query}`,
    { dumpSingleJson: true, flatPlaylist: true, skipDownload: true, noWarnings: true },
    { timeout: UPSTREAM_TIMEOUT_MS },
  )) as SearchPayload
  return (payload.entries ?? []).map(toApiTrack).filter((t): t is ApiTrack => t !== null)
}

async function videoInfo(videoId: string): Promise<ApiTrack | null> {
  const payload = (await youtubeDl(
    `https://www.youtube.com/watch?v=${videoId}`,
    { dumpSingleJson: true, skipDownload: true, noWarnings: true },
    { timeout: UPSTREAM_TIMEOUT_MS },
  )) as VideoPayload
  if (!payload.title) return null
  const { title, artist } = parseTrackTitle(payload.title, payload.uploader ?? payload.channel)
  return {
    videoId,
    title,
    artist,
    duration: typeof payload.duration === 'number' && payload.duration > 0 ? Math.round(payload.duration) : undefined,
    thumbnail: thumbnailFor(videoId, payload.thumbnails, payload.thumbnail),
  }
}

/* ------------------------------------- stream URL + proxying ----------------------------------- */

const streamCache = new Map<string, { url: string; at: number }>()

/** Extract (and cache) the direct audio URL for a video, refreshing it before it goes stale. */
async function directStreamUrl(videoId: string): Promise<string | null> {
  const hit = streamCache.get(videoId)
  if (hit && Date.now() - hit.at < STREAM_TTL_MS) return hit.url

  let raw: unknown
  try {
    raw = await youtubeDl(
      `https://www.youtube.com/watch?v=${videoId}`,
      { getUrl: true, format: 'bestaudio/best', noWarnings: true },
      { timeout: UPSTREAM_TIMEOUT_MS },
    )
  } catch (error) {
    // yt-dlp is often rate-limited / bot-gated; surface the real reason instead of a bare 502.
    logFailure(`yt-dlp extraction failed for ${videoId}`, error)
    throw error
  }

  const url = String(raw)
    .split('\n')
    .map((line) => line.trim())
    .find(isHttp)
  if (!url) {
    log(`yt-dlp returned no playable audio URL for ${videoId}`)
    return null
  }

  streamCache.set(videoId, { url, at: Date.now() })
  return url
}

/** Content type for the proxy response; googlevideo advertises it on the URL as `mime=audio%2F…`. */
function contentType(target: string, upstream: string | null): string {
  if (upstream) return upstream
  const mime = new URL(target).searchParams.get('mime')
  if (mime) return mime
  return 'audio/webm'
}

/**
 * Copy the audio bytes upstream → client, preserving Range semantics so seeking works. The upstream
 * connection is bounded by a time-to-first-byte timeout — without it a hung googlevideo socket would
 * leave the audio element "playing" forever with no sound and no error event.
 */
async function proxyAudio(
  req: IncomingMessage,
  res: ServerResponse,
  videoId: string,
  target: string,
): Promise<void> {
  const range = req.headers.range
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)
  let upstream: Response
  try {
    upstream = await fetch(target, {
      headers: {
        ...(range ? { Range: range } : {}),
        'User-Agent': USER_AGENT,
        Referer: 'https://www.youtube.com/',
      },
      signal: controller.signal,
    })
  } catch (error) {
    if (controller.signal.aborted) throw new Error(`Upstream timed out after ${UPSTREAM_TIMEOUT_MS}ms`)
    throw error
  } finally {
    clearTimeout(timer)
  }

  if (!upstream.ok && upstream.status !== 206) {
    // A cached googlevideo URL that has gone stale is the usual culprit: drop it so we re-extract.
    streamCache.delete(videoId)
    sendJson(res, 502, { error: `Upstream responded ${upstream.status}` })
    return
  }

  const headers: Record<string, string> = {
    'Content-Type': contentType(target, upstream.headers.get('content-type')),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  }
  const length = upstream.headers.get('content-length')
  if (length) headers['Content-Length'] = length
  const contentRange = upstream.headers.get('content-range')
  if (contentRange) headers['Content-Range'] = contentRange

  res.writeHead(upstream.status, headers)
  if (req.method === 'HEAD' || !upstream.body) {
    res.end()
    return
  }
  // `pipeline` tears the upstream stream down when the client aborts, seeking away, or closes.
  await pipeline(Readable.fromWeb(upstream.body as unknown as Parameters<typeof Readable.fromWeb>[0]), res)
}

/* -------------------------------------------- router ------------------------------------------ */

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function handleSearch(res: ServerResponse, url: URL): Promise<void> {
  const query = url.searchParams.get('q')?.trim()
  if (!query) {
    sendJson(res, 400, { error: 'Missing q' })
    return
  }
  const requested = Number(url.searchParams.get('limit'))
  const limit = Math.min(Math.max(Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_LIMIT, 1), 30)
  try {
    sendJson(res, 200, { tracks: await searchYouTube(query, limit) })
  } catch (error) {
    logFailure(`search "${query}" failed`, error)
    sendJson(res, 502, { error: errorMessage(error) })
  }
}

async function handleVideo(res: ServerResponse, url: URL): Promise<void> {
  const id = url.searchParams.get('id') ?? ''
  if (!VIDEO_ID.test(id)) {
    sendJson(res, 400, { error: 'Invalid video id' })
    return
  }
  try {
    const track = await videoInfo(id)
    if (!track) sendJson(res, 502, { error: 'Video not found' })
    else sendJson(res, 200, track)
  } catch (error) {
    logFailure(`video ${id} failed`, error)
    sendJson(res, 502, { error: errorMessage(error) })
  }
}

async function handleStream(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const id = url.searchParams.get('id') ?? ''
  if (!VIDEO_ID.test(id)) {
    sendJson(res, 400, { error: 'Invalid video id' })
    return
  }
  try {
    const target = await directStreamUrl(id)
    if (!target) {
      sendJson(res, 502, { error: 'No audio stream for this video' })
      return
    }
    await proxyAudio(req, res, id, target)
  } catch (error) {
    logFailure(`stream ${id} failed`, error)
    // The client may already be receiving bytes; only fall back to JSON when nothing was sent.
    if (!res.headersSent) sendJson(res, 502, { error: errorMessage(error) })
    else res.end()
  }
}

function handler(req: Connect.IncomingMessage, res: ServerResponse, next: Connect.NextFunction): void {
  // Seeking away or closing the tab aborts the response mid-stream. Without a listener the socket
  // error would surface as an uncaught exception and take the whole dev server down with it — which
  // reads to the client as "the stream endpoint is not reachable".
  req.on('error', () => undefined)
  res.on('error', () => undefined)

  try {
    // Vite mounts us at MOUNT and strips the prefix, but tolerate both shapes.
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = url.pathname.replace(/^\/api\/music/, '') || '/'

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next()
      return
    }
    if (path === '/health') sendJson(res, 200, { ok: true })
    else if (path === '/search') void handleSearch(res, url)
    else if (path === '/video') void handleVideo(res, url)
    else if (path === '/stream') void handleStream(req, res, url)
    else next()
  } catch (error) {
    logFailure('unhandled request error', error)
    if (!res.headersSent) sendJson(res, 500, { error: 'Backend error' })
    else res.end()
  }
}

/**
 * Vite plugin that serves the local YouTube API on both `npm run dev` and `npm run preview`, so the
 * frontend and the audio backend share one origin and one process — no CORS, no extra command.
 */
export function musicApi(): Plugin {
  const attach = (middlewares: Connect.Server, where: string) => {
    // Mounted as early middleware, so `/api/music/*` is answered before Vite's transform / SPA
    // fallback middlewares ever see it — on `npm run dev` and `npm run preview` alike.
    middlewares.use(MOUNT, handler)
    log(`mounted at ${MOUNT} (${where}) — yt-dlp stream backend ready`)
  }
  return {
    name: 'monolith:music-api',
    configureServer(server) {
      attach(server.middlewares, 'dev')
    },
    configurePreviewServer(server) {
      attach(server.middlewares, 'preview')
    },
  }
}
