/**
 * `GET /api/music/stream?id=<videoId>` — proxy the resolved audio bytes.
 *
 * The stream is proxied (never redirected) so the browser only ever sees a same-origin URL: CORS
 * headers are set on every response and Range requests are forwarded, so seeking works and the
 * shared Web Audio graph stays audible. Resolving the upstream URL server-side also sidesteps the
 * browser CORS block and the dead public instances that break direct playback on `vercel.app`.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { audioStreamUrl, CORS_HEADERS, forgetStream, preflight, requestUrl, sendJson, type AudioStream } from './_providers.ts'
import { VIDEO_ID } from '../../src/services/youtubeFilter.ts'

/** A hung upstream socket must not leave the audio element "playing" forever with no sound. */
const UPSTREAM_TIMEOUT_MS = 20_000
/** A stream body that stops sending chunks for this long is treated as dead. */
const IDLE_BODY_TIMEOUT_MS = 15_000
/** A cached googlevideo URL rejects requests that don't look like they come from a browser. */
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Seeking away or closing the tab aborts the response mid-stream; swallow the socket error so it
  // never surfaces as an uncaught exception.
  req.on('error', () => undefined)
  res.on('error', () => undefined)

  if (preflight(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return
  }

  const id = requestUrl(req).searchParams.get('id') ?? ''
  if (!VIDEO_ID.test(id)) {
    sendJson(res, 400, { error: 'Invalid video id' })
    return
  }

  let stream: AudioStream | null = null
  try {
    stream = await audioStreamUrl(id)
  } catch {
    stream = null
  }
  if (res.writableEnded || res.destroyed) return
  if (!stream) {
    sendJson(res, 502, { error: 'No audio stream for this video' })
    return
  }

  try {
    await proxy(req, res, stream, id)
  } catch {
    // A stale cached URL is the usual cause: drop it so the next attempt re-resolves a fresh one.
    forgetStream(id)
    // The client may already be receiving bytes; only fall back to JSON when nothing was sent.
    if (!res.headersSent) sendJson(res, 502, { error: 'Stream failed' })
    else if (!res.writableEnded) res.end()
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
    forgetStream(id)
    sendJson(res, 502, { error: `Upstream responded ${upstream.status}` })
    return
  }

  const headers: Record<string, string> = {
    'Content-Type': contentType(stream, upstream.headers.get('content-type')),
    'Accept-Ranges': 'bytes',
    ...CORS_HEADERS,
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

  try {
    for (;;) {
      if (clientClosed || res.writableEnded || res.destroyed) break
      let result: Awaited<ReturnType<typeof readWithIdleTimeout>>
      try {
        result = await readWithIdleTimeout()
      } catch {
        // Idle timeout, upstream failure or client disconnect: stop reading and finish the response.
        break
      }
      if (result.done || !result.value) break
      if (clientClosed || res.writableEnded || res.destroyed) break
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
        if (!drained || clientClosed) break
      }
    }
  } finally {
    cancelIdle = null
    void reader.cancel().catch(() => undefined)
    if (!clientClosed) controller.abort()
    res.off('close', closeClient)
    if (!res.writableEnded) {
      try {
        res.end()
      } catch {
        // The socket is already gone; nothing left to close.
      }
    }
  }
}
