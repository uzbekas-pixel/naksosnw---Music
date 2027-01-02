/**
 * `GET /api/music/stream?id=<videoId>` — proxy the resolved audio bytes.
 *
 * The stream is proxied (never redirected) so the browser only ever sees a same-origin URL: CORS
 * headers are set on every response and Range requests are forwarded, so seeking works and the
 * shared Web Audio graph stays audible. Resolving the upstream URL server-side also sidesteps the
 * browser CORS block and the dead public instances that break direct playback on `vercel.app`.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  audioStreamUrl,
  clearStreamFailure,
  CORS_HEADERS,
  forgetStream,
  isStreamGone,
  markStreamGone,
  noteStreamFailure,
  preflight,
  requestUrl,
  sendJson,
  streamCooldownRemaining,
  type AudioStream,
} from './_providers.ts'
import { VIDEO_ID } from '../../src/services/youtubeFilter.ts'

/** Fail fast so a dead upstream never hangs the audio element near 30 seconds. */
const UPSTREAM_TIMEOUT_MS = 7_000
/** A stream body that stops sending chunks for this long is treated as dead. */
const IDLE_BODY_TIMEOUT_MS = 8_000
/** A cached googlevideo URL rejects requests that don't look like they come from a browser. */
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

/** Structured stream error: a stable code and retryable flag let the client fail fast when final. */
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

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Seeking away or closing the tab aborts the response mid-stream; swallow the socket error so it
  // never surfaces as an uncaught exception.
  req.on('error', () => undefined)
  res.on('error', () => undefined)

  if (preflight(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendStreamError(res, 405, 'method_not_allowed', 'Method not allowed', false)
    return
  }

  const params = requestUrl(req).searchParams
  const id = params.get('id') ?? ''
  if (!VIDEO_ID.test(id)) {
    sendStreamError(res, 400, 'invalid_video_id', 'Invalid video id', false)
    return
  }
  // A retry request forces a fresh upstream extraction instead of reusing a stale cached URL.
  const forcedRetry = params.has('retry')
  if (forcedRetry) forgetStream(id)
  // Cooldown: a failing video gets a fast, non-blocking 503 (with Retry-After) for a short window
  // instead of re-running the whole extraction race on every rapid retry. An explicit `retry`
  // request bypasses the cooldown once so the listener can still ask for a clean attempt.
  if (!forcedRetry) {
    const cooldown = streamCooldownRemaining(id)
    if (cooldown > 0) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(cooldown / 1000))))
      sendStreamError(res, 503, 'stream_cooldown', 'Stream source is cooling down', true)
      return
    }
  }

  let stream: AudioStream | null = null
  try {
    stream = await audioStreamUrl(id)
  } catch {
    stream = null
  }
  if (res.writableEnded || res.destroyed) return
  if (!stream) {
    if (isStreamGone(id)) {
      res.setHeader('Cache-Control', 'no-store')
      sendStreamError(res, 410, 'video_unavailable', 'Video is unavailable', false)
    } else {
      noteStreamFailure(id)
      sendStreamError(res, 502, 'stream_unavailable', 'No audio stream for this video', false)
    }
    return
  }

  try {
    await proxy(req, res, stream, id)
  } catch {
    // A stale cached URL is the usual cause: drop it so the next attempt re-resolves a fresh one.
    forgetStream(id)
    noteStreamFailure(id)
    // The client may already be receiving bytes; never end a broken body as if it were complete.
    if (!res.headersSent) {
      sendStreamError(res, 502, 'stream_failed', 'Stream failed', true)
    } else if (!res.destroyed) {
      res.destroy()
    }
  }
}

/**
 * Content type for the proxy response. The resolved MIME (from the actual format) wins, so the
 * browser sees exactly what it is being fed — `audio/mp4` vs `audio/webm` decides whether iOS can
 * decode it at all. The upstream header is the next best signal, then googlevideo's `mime=` query.
 */
function contentType(stream: AudioStream, upstream: string | null): string {
  if (stream.mime) return stream.mime
  if (upstream && /^(?:audio|video)\//i.test(upstream)) return upstream
  try {
    const mime = new URL(stream.url).searchParams.get('mime')
    if (mime) return mime
  } catch {
    /* not a parseable URL: fall through to the default */
  }
  return 'audio/mp4'
}

/**
 * Copy the audio bytes upstream -> client, preserving Range semantics so seeking works. The upstream
 * connection is bounded by a time-to-first-byte timeout, each body read by an idle timeout, and the
 * whole transfer is aborted the moment the client disconnects.
 */
async function proxy(req: IncomingMessage, res: ServerResponse, stream: AudioStream, id: string): Promise<void> {
  const target = stream.url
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
  } finally {
    clearTimeout(timer)
  }

  if (clientClosed || res.writableEnded || res.destroyed) return

  if (!upstream.ok && upstream.status !== 206) {
    // A stale / IP-locked googlevideo URL answers 403 or 404 all the time while the video itself
    // is fine. Treat only 410 (Gone) as permanent; everything else drops the cached URL and stays
    // retryable so a fresh extraction can recover without blocking playback for 30 minutes.
    forgetStream(id)
    const gone = upstream.status === 410
    if (gone) markStreamGone(id)
    else noteStreamFailure(id)
    sendStreamError(
      res,
      gone ? 410 : 503,
      gone ? 'video_unavailable' : 'upstream_error',
      `Upstream responded ${upstream.status}`,
      !gone,
    )
    return
  }
  clearStreamFailure(id)

  // Only trust `Content-Length` when the body is sent verbatim: a decoded/encoded body (gzip,
  // br, …) has a different byte count than the header, which would surface as a length mismatch.
  const encoding = upstream.headers.get('content-encoding')
  const verbatim = !encoding || encoding.toLowerCase() === 'identity'
  const rawLength = upstream.headers.get('content-length')
  const parsedLength = rawLength !== null ? Number(rawLength) : Number.NaN
  const expectedBytes = verbatim && Number.isFinite(parsedLength) && parsedLength >= 0 ? parsedLength : null

  const headers: Record<string, string> = {
    'Content-Type': contentType(stream, upstream.headers.get('content-type')),
    'Accept-Ranges': 'bytes',
    ...CORS_HEADERS,
  }
  if (expectedBytes !== null) headers['Content-Length'] = String(expectedBytes)
  const contentRange = upstream.headers.get('content-range')
  if (contentRange) headers['Content-Range'] = contentRange

  res.writeHead(upstream.status, headers)
  if (req.method === 'HEAD' || !upstream.body) {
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
        // Idle timeout, upstream failure or client disconnect: stop reading and mark the body
        // incomplete so a truncated transfer is never passed off as a complete one.
        upstreamFailed = true
        break
      }
      if (result.done) break
      if (!result.value || result.value.byteLength === 0) continue
      if (clientClosed || res.writableEnded || res.destroyed) break
      sentBytes += result.value.byteLength
      // Respect backpressure so a slow client doesn't balloon the function's memory. The wait also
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
      // The upstream body stopped early or was cut off mid-transfer. Aborting the socket lets the
      // browser see a real network error instead of a "successful" response with a wrong length.
      forgetStream(id)
      noteStreamFailure(id)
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
