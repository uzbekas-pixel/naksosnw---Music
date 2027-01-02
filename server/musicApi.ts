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
import type { Connect, Plugin } from 'vite'
// `youtube-dl-exec` is CommonJS; under `nodenext` only its named export is typed as callable.
import { youtubeDl } from 'youtube-dl-exec'
// Shared with the browser provider in `src/services/discovery.ts`, so a search is ranked and
// filtered identically whether it ran through yt-dlp here or a public API on a static deploy.
import { VIDEO_ID, parseTrackTitle, rankEntries, type YouTubeEntry } from '../src/services/youtubeFilter.ts'
// Server-side public-instance fallback: when yt-dlp is bot-gated or rate-limited, the same
// Invidious / Piped resolution the production functions use still finds a full-length stream.
import {
  audioStreamUrl,
  clearStreamFailure,
  forgetStream,
  isStreamGone,
  markStreamGone,
  noteStreamFailure,
  searchYouTube as searchYouTubePublic,
  streamCooldownRemaining,
} from '../api/music/_providers.ts'

/** Must match `API_BASE` in `src/services/discovery.ts`. */
const MOUNT = '/api/music'
const DEFAULT_LIMIT = 15
/** Kept short so a slow extractor call still answers well inside the frontend's fetch timeout. */
const UPSTREAM_TIMEOUT_MS = 6_000
/** A stream body that stops sending chunks for this long is treated as dead. */
const IDLE_BODY_TIMEOUT_MS = 8_000
/** Search answers before the client's backend timeout so a slow yt-dlp search is not dropped. */
const SEARCH_TIMEOUT_MS = 15_000
/** googlevideo stream URLs are IP-locked and time-limited; refresh them well before they expire. */
const STREAM_TTL_MS = 10 * 60_000
/** googlevideo rejects requests that don't look like they come from a browser. */
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

// Title / artist cleanup and the relevance filter live in `src/services/youtubeFilter.ts`, shared
// with the browser-side provider so both rank identically.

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
  live_status?: string
  /** Present on YouTube search results; the strongest signal that an upload is the popular original. */
  view_count?: number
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
  /** Original upload title before cleaning, so the Hub can parse episode markers. */
  rawTitle?: string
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

/** yt-dlp's search-result shape -> the provider-neutral entry the shared relevance filter consumes. */
function toEntry(entry: SearchEntry): YouTubeEntry {
  return {
    videoId: entry.id,
    title: entry.title,
    duration: entry.duration,
    channel: entry.uploader ?? entry.channel,
    thumbnails: entry.thumbnails,
    liveStatus: entry.live_status,
    viewCount: entry.view_count,
  }
}

function toApiTrack(entry: YouTubeEntry): ApiTrack | null {
  const id = entry.videoId
  if (!id || !VIDEO_ID.test(id) || !entry.title) return null
  const { title, artist } = parseTrackTitle(entry.title, entry.channel)
  return {
    videoId: id,
    title,
    artist,
    duration: typeof entry.duration === 'number' && entry.duration > 0 ? Math.round(entry.duration) : undefined,
    thumbnail: thumbnailFor(id, entry.thumbnails),
    rawTitle: entry.title,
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

/** Verbose diagnostics stay off unless PLAYBACK_TRACE=1 is set for the dev server. */
const TRACE_ENABLED = process.env.PLAYBACK_TRACE === '1'
/** Structured playback diagnostics in the server terminal. */
function traceLog(event: string, data: Record<string, unknown>): void {
  if (!TRACE_ENABLED) return
  console.warn(`[playback-trace] ${event}`, { at: new Date().toISOString(), ...data })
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

/** Host name of a URL for concise trace logs, never the full signed URL. */
function safeHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return 'invalid-url'
  }
}

/* ---------------------------------------- yt-dlp calls ---------------------------------------- */

async function searchYouTube(
  query: string,
  limit: number,
  targetDuration = 0,
  category = false,
  hub = false,
): Promise<ApiTrack[]> {
  // Ask for extra rows: the song / length / music-classification filters and the relevance sort can
  // drop or reorder many, so a wider net keeps the returned page full.
  const ask = Math.min(limit * 3, 100)
  const payload = (await youtubeDl(
    `ytsearch${ask}:${query}`,
    { dumpSingleJson: true, flatPlaylist: true, skipDownload: true, noWarnings: true, noPlaylist: true },
    { timeout: SEARCH_TIMEOUT_MS },
  )) as SearchPayload
  const entries = (payload.entries ?? []).map(toEntry)
  // Hub searches need podcasts, audiobooks and cartoons, which the music-only filter drops. Keep
  // the raw provider order and rows for Hub requests instead of applying the music ranking.
  if (hub) {
    return entries
      .slice(0, limit * 3)
      .map(toApiTrack)
      .filter((t): t is ApiTrack => t !== null)
      .slice(0, limit)
  }
  // The relevance / music filter is shared with the browser provider, so a search resolves to the
  // same tracks whether it ran through yt-dlp here or a public API on a static deploy.
  return rankEntries(entries, query, limit, targetDuration, { category })
    .map(toApiTrack)
    .filter((t): t is ApiTrack => t !== null)
}

async function videoInfo(videoId: string): Promise<ApiTrack | null> {
  const payload = (await youtubeDl(
    `https://www.youtube.com/watch?v=${videoId}`,
    // `noPlaylist` keeps a mix/radio parameter from ever expanding into a whole playlist.
    { dumpSingleJson: true, skipDownload: true, noWarnings: true, noPlaylist: true },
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
/** Concurrent extractions of one video share a single yt-dlp run (prefetch + play, Range retries). */
const extracting = new Map<string, Promise<string | null>>()
/** Bound the URL cache so a long dev session cannot grow it without limit. */
const MAX_STREAM_CACHE = 200

function rememberStreamUrl(videoId: string, url: string): void {
  streamCache.set(videoId, { url, at: Date.now() })
  if (streamCache.size > MAX_STREAM_CACHE) {
    const oldest = [...streamCache.entries()]
      .sort((a, b) => a[1].at - b[1].at)
      .slice(0, streamCache.size - MAX_STREAM_CACHE)
    for (const [key] of oldest) streamCache.delete(key)
  }
}

/** Extract (and cache) the direct audio URL for a video, refreshing it before it goes stale. */
async function directStreamUrl(videoId: string, force = false): Promise<string | null> {
  if (isStreamGone(videoId)) return null
  if (force) {
    streamCache.delete(videoId)
    forgetStream(videoId)
  }
  const hit = streamCache.get(videoId)
  if (hit && Date.now() - hit.at < STREAM_TTL_MS) return hit.url
  const pending = extracting.get(videoId)
  if (pending) return pending
  const task = (async (): Promise<string | null> => {
    const startedAt = Date.now()
    let raw: unknown = null
    let ytDlpError: unknown = null
    try {
      raw = await youtubeDl(
        `https://www.youtube.com/watch?v=${videoId}`,
        // Prefer an m4a/AAC audio-only stream: it decodes on every browser, while yt-dlp's default
        // `bestaudio` is often webm/opus, which iOS, Safari and Android WebViews reject outright.
        { getUrl: true, format: 'bestaudio[ext=m4a]/bestaudio', noWarnings: true, noPlaylist: true },
        { timeout: UPSTREAM_TIMEOUT_MS },
      )
    } catch (error) {
      // yt-dlp is often rate-limited / bot-gated; log it and try the public instances below.
      ytDlpError = error
      logFailure(`yt-dlp extraction failed for ${videoId}`, error)
      traceLog('server:yt-dlp-extract:fail', {
        videoId,
        ms: Date.now() - startedAt,
        error: errorMessage(error),
      })
    }

    const url = String(raw ?? '')
      .split('\n')
      .map((line) => line.trim())
      .find(isHttp)
    if (url) {
      rememberStreamUrl(videoId, url)
      traceLog('server:yt-dlp-extract:ok', { videoId, ms: Date.now() - startedAt, host: safeHost(url) })
      return url
    }
    if (!ytDlpError) {
      log(`yt-dlp returned no playable audio URL for ${videoId}`)
      traceLog('server:yt-dlp-extract:empty', { videoId, ms: Date.now() - startedAt })
    }

    // yt-dlp failed or gave nothing: ask the public Invidious / Piped instances, verifying the URL
    // before returning it, so a blocked extractor no longer turns every track into a 502 + skip.
    const fallbackStartedAt = Date.now()
    const fallback = await audioStreamUrl(videoId).catch(() => null)
    if (fallback?.url) {
      rememberStreamUrl(videoId, fallback.url)
      traceLog('server:public-fallback:ok', {
        videoId,
        ms: Date.now() - fallbackStartedAt,
        host: safeHost(fallback.url),
        mime: fallback.mime,
      })
      return fallback.url
    }
    traceLog('server:public-fallback:fail', {
      videoId,
      ms: Date.now() - fallbackStartedAt,
      reason: 'no public Invidious / Piped stream verified',
      ytDlpError: ytDlpError ? errorMessage(ytDlpError) : null,
    })
    if (ytDlpError) throw ytDlpError
    return null
  })()
  extracting.set(videoId, task)
  try {
    return await task
  } finally {
    if (extracting.get(videoId) === task) extracting.delete(videoId)
  }
}

/** Content type for the proxy response; googlevideo advertises it on the URL as `mime=audio%2F…`. */
function contentType(target: string, upstream: string | null): string {
  if (upstream) return upstream
  const mime = new URL(target).searchParams.get('mime')
  if (mime) return mime
  return 'audio/mp4'
}

/**
 * Copy the audio bytes upstream → client, preserving Range semantics so seeking works. The upstream
 * connection is bounded by a time-to-first-byte timeout and each body read by an idle timeout, and
 * the transfer is aborted the moment the client disconnects. The byte count is checked against the
 * forwarded `Content-Length`: an early/failed upstream end destroys the socket instead of ending a
 * short body cleanly (which surfaced as `net::ERR_CONTENT_LENGTH_MISMATCH` and a hung player).
 */
async function proxyAudio(
  req: IncomingMessage,
  res: ServerResponse,
  videoId: string,
  target: string,
): Promise<void> {
  const range = req.headers.range
  const controller = new AbortController()
  let clientClosed = false
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  let cancelIdle: (() => void) | null = null

  const closeClient = () => {
    if (res.writableEnded && !res.destroyed) return
    clientClosed = true
    controller.abort()
    if (reader) void reader.cancel().catch(() => undefined)
    if (cancelIdle) cancelIdle()
  }
  res.on('close', closeClient)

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
    // A failed or timed-out upstream request means the cached URL may be stale or IP-locked:
    // drop it so the next attempt re-extracts a fresh one, and start a short cooldown so rapid
    // retries do not re-extract the same failing video in a loop.
    res.off('close', closeClient)
    streamCache.delete(videoId)
    forgetStream(videoId)
    noteStreamFailure(videoId)
    if (controller.signal.aborted) throw new Error(`Upstream timed out after ${UPSTREAM_TIMEOUT_MS}ms`)
    throw error
  } finally {
    clearTimeout(timer)
  }

  if (clientClosed || res.writableEnded || res.destroyed) {
    void upstream.body?.cancel().catch(() => undefined)
    res.off('close', closeClient)
    return
  }

  if (!upstream.ok && upstream.status !== 206) {
    // A cached googlevideo URL that has gone stale is the usual culprit: drop it so we re-extract.
    // 403 / 404 from an expired or IP-locked media URL does not mean the video is gone, so only
    // 410 marks it unavailable; every other status stays retryable.
    traceLog('server:upstream:http-error', { videoId, status: upstream.status, host: safeHost(target) })
    res.off('close', closeClient)
    streamCache.delete(videoId)
    forgetStream(videoId)
    const gone = upstream.status === 410
    if (gone) markStreamGone(videoId)
    else noteStreamFailure(videoId)
    void upstream.body?.cancel().catch(() => undefined)
    sendStreamError(
      res,
      gone ? 410 : 503,
      gone ? 'video_unavailable' : 'upstream_error',
      `Upstream responded ${upstream.status}`,
      !gone,
    )
    return
  }
  clearStreamFailure(videoId)

  // Only trust `Content-Length` when the body is sent verbatim: a decoded/encoded body has a
  // different byte count than the header, which would surface as a length mismatch.
  const encoding = upstream.headers.get('content-encoding')
  const verbatim = !encoding || encoding.toLowerCase() === 'identity'
  const rawLength = upstream.headers.get('content-length')
  const parsedLength = rawLength !== null ? Number(rawLength) : Number.NaN
  const expectedBytes = verbatim && Number.isFinite(parsedLength) && parsedLength >= 0 ? parsedLength : null

  const headers: Record<string, string> = {
    'Content-Type': contentType(target, upstream.headers.get('content-type')),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  }
  if (expectedBytes !== null) headers['Content-Length'] = String(expectedBytes)
  const contentRange = upstream.headers.get('content-range')
  if (contentRange) headers['Content-Range'] = contentRange

  res.writeHead(upstream.status, headers)
  if (req.method === 'HEAD' || !upstream.body) {
    res.off('close', closeClient)
    res.end()
    return
  }

  reader = upstream.body.getReader()
  /** Wait for one body chunk, giving up when the idle timeout or client disconnect fires. */
  const readWithIdleTimeout = (): Promise<{ done: boolean; value?: Uint8Array }> => {
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (fn: () => void) => {
        if (settled) return
        settled = true
        clearTimeout(idle)
        cancelIdle = null
        fn()
      }
      const idle = setTimeout(() => {
        finish(() => {
          void reader?.cancel().catch(() => undefined)
          controller.abort()
          reject(new Error('Upstream body idle timeout'))
        })
      }, IDLE_BODY_TIMEOUT_MS)
      cancelIdle = () => finish(() => reject(new Error('Client closed')))
      reader!
        .read()
        .then((result) => finish(() => resolve(result)))
        .catch((error) => finish(() => reject(error)))
    })
  }

  let sentBytes = 0
  let upstreamFailed = false
  try {
    for (;;) {
      if (clientClosed || res.writableEnded || res.destroyed) break
      let result: Awaited<ReturnType<typeof readWithIdleTimeout>>
      try {
        result = await readWithIdleTimeout()
      } catch {
        // Idle timeout, upstream failure or client disconnect: mark the body incomplete.
        upstreamFailed = true
        break
      }
      if (result.done) break
      if (!result.value || result.value.byteLength === 0) continue
      if (clientClosed || res.writableEnded || res.destroyed) break
      sentBytes += result.value.byteLength
      // Respect backpressure so a slow client doesn't balloon the server's memory. The wait also
      // resolves on client close, so a disconnected client can never leave the handler hanging.
      if (!res.write(result.value)) {
        const drained = await new Promise<boolean>((resolve) => {
          const done = (ok: boolean) => {
            res.off('drain', onDrain)
            res.off('close', onClose)
            resolve(ok)
          }
          const onDrain = () => done(true)
          const onClose = () => done(false)
          res.once('drain', onDrain)
          res.once('close', onClose)
        })
        if (!drained || clientClosed) {
          upstreamFailed = true
          break
        }
      }
    }
  } finally {
    cancelIdle = null
    void reader.cancel().catch(() => undefined)
    if (!clientClosed) controller.abort()
    res.off('close', closeClient)
    const incomplete = expectedBytes !== null && sentBytes !== expectedBytes
    const broken = !clientClosed && (upstreamFailed || incomplete)
    if (broken) {
      // The upstream body stopped early or was cut off mid-transfer. Destroy the socket so the
      // browser gets a real network error instead of a "complete" body with the wrong length.
      traceLog('server:upstream:body-broken', {
        videoId,
        host: safeHost(target),
        sentBytes,
        expectedBytes,
        upstreamFailed,
      })
      streamCache.delete(videoId)
      forgetStream(videoId)
      noteStreamFailure(videoId)
      if (!res.destroyed) res.destroy()
    } else if (!res.writableEnded && !res.destroyed) {
      try {
        res.end()
      } catch {
        // The socket is already gone; nothing left to close.
      }
    }
  }
}

/* -------------------------------------------- router ------------------------------------------ */

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** Structured stream error with a stable code and retryable flag. */
function sendStreamError(
  res: ServerResponse,
  status: number,
  code: string,
  error: string,
  retryable: boolean,
): void {
  res.setHeader('X-Stream-Error-Code', code)
  res.setHeader('X-Stream-Retryable', retryable ? '1' : '0')
  sendJson(res, status, { error, code, retryable })
}

/**
 * Search yt-dlp first, then fall back to the public Invidious / Piped pool used in production when
 * yt-dlp fails (bot gate, rate limit, network) or returns nothing. A temporary extractor failure
 * therefore no longer turns every search into a 502; only when both tiers fail does the route error.
 */
async function searchWithFallback(
  query: string,
  limit: number,
  targetDuration: number,
  category: boolean,
  hub: boolean,
): Promise<ApiTrack[]> {
  const startedAt = Date.now()
  let ytDlpFailed = false
  try {
    const tracks = await searchYouTube(query, limit, targetDuration, category, hub)
    if (tracks.length > 0 || hub) return tracks
  } catch (error) {
    ytDlpFailed = true
    logFailure(`search "${query}" failed`, error)
    traceLog('server:yt-dlp-search:fail', {
      query,
      ms: Date.now() - startedAt,
      error: errorMessage(error),
    })
  }
  const fallbackStartedAt = Date.now()
  try {
    const fallback = await searchYouTubePublic(query, limit, targetDuration, category, hub)
    if (fallback.length > 0) {
      traceLog('server:public-search:ok', {
        query,
        ms: Date.now() - fallbackStartedAt,
        rows: fallback.length,
      })
      return fallback
    }
  } catch (error) {
    logFailure(`public search fallback "${query}" failed`, error)
  }
  if (ytDlpFailed) throw new Error('Search providers are temporarily unavailable')
  return []
}

async function handleSearch(res: ServerResponse, url: URL): Promise<void> {
  const query = url.searchParams.get('q')?.trim()
  if (!query) {
    sendJson(res, 400, { error: 'Missing q' })
    return
  }
  const requested = Number(url.searchParams.get('limit'))
  const limit = Math.min(Math.max(Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_LIMIT, 1), 60)
  const wantedDuration = Number(url.searchParams.get('duration'))
  const targetDuration = Number.isFinite(wantedDuration) && wantedDuration > 0 ? wantedDuration : 0
  const category = url.searchParams.get('category') === '1'
  const hub = url.searchParams.get('hub') === '1'
  try {
    sendJson(res, 200, { tracks: await searchWithFallback(query, limit, targetDuration, category, hub) })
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
  const startedAt = Date.now()
  if (!VIDEO_ID.test(id)) {
    traceLog('server:stream:bad-id', { id, status: 400 })
    sendJson(res, 400, { error: 'Invalid video id' })
    return
  }
  try {
    // A retry request forces a fresh extraction instead of reusing a stale cached URL.
    const force = url.searchParams.has('retry')
    // Cooldown: after a transient upstream failure, answer quickly with a retryable 503 (plus
    // Retry-After) instead of re-running yt-dlp and hammering the same failing video in a loop.
    // An explicit `retry` request bypasses the cooldown once for a clean retry.
    if (!force && !isStreamGone(id)) {
      const cooldown = streamCooldownRemaining(id)
      if (cooldown > 0) {
        traceLog('server:stream:cooldown', { videoId: id, ms: Date.now() - startedAt, cooldown })
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil(cooldown / 1000))))
        sendStreamError(res, 503, 'stream_cooldown', 'Stream source is cooling down', true)
        return
      }
    }
    const target = await directStreamUrl(id, force)
    if (!target) {
      const gone = isStreamGone(id)
      traceLog('server:stream:no-target', { videoId: id, ms: Date.now() - startedAt, status: gone ? 410 : 502 })
      if (gone) sendStreamError(res, 410, 'video_unavailable', 'Video is unavailable', false)
      else {
        noteStreamFailure(id)
        sendStreamError(res, 502, 'stream_unavailable', 'No audio stream for this video', false)
      }
      return
    }
    traceLog('server:stream:proxy-start', {
      videoId: id,
      ms: Date.now() - startedAt,
      host: safeHost(target),
      range: req.headers.range ?? null,
    })
    await proxyAudio(req, res, id, target)
  } catch (error) {
    logFailure(`stream ${id} failed`, error)
    traceLog('server:stream:fail', {
      videoId: id,
      ms: Date.now() - startedAt,
      error: errorMessage(error),
      headersSent: res.headersSent,
      status: res.headersSent ? null : 502,
    })
    // The client may already be receiving bytes; destroy the socket instead of ending a broken
    // body as if it were complete. Only fall back to JSON when nothing was sent yet.
    if (!res.headersSent) {
      noteStreamFailure(id)
      const timedOut = /timed out/i.test(errorMessage(error))
      sendStreamError(
        res,
        timedOut ? 504 : 502,
        timedOut ? 'upstream_timeout' : 'stream_failed',
        errorMessage(error),
        true,
      )
    } else if (!res.destroyed) {
      res.destroy()
    }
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
