/**
 * `GET /api/music/stream?id=<videoId>` — proxy the resolved audio bytes.
 *
 * The stream is proxied (never redirected) so the browser only ever sees a same-origin URL: CORS
 * headers are set on every response and Range requests are forwarded, so seeking works and the
 * shared Web Audio graph stays audible. Resolving the upstream URL server-side also sidesteps the
 * browser CORS block and the dead public instances that break direct playback on `vercel.app`.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { audioStreamUrl, CORS_HEADERS, preflight, requestUrl, sendJson, type AudioStream } from './_providers.ts'
import { VIDEO_ID } from '../../src/services/youtubeFilter.ts'

/** A hung upstream socket must not leave the audio element "playing" forever with no sound. */
const UPSTREAM_TIMEOUT_MS = 20_000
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
  if (!stream) {
    sendJson(res, 502, { error: 'No audio stream for this video' })
    return
  }

  try {
    await proxy(req, res, stream)
  } catch {
    // The client may already be receiving bytes; only fall back to JSON when nothing was sent.
    if (!res.headersSent) sendJson(res, 502, { error: 'Stream failed' })
    else res.end()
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
 * connection is bounded by a time-to-first-byte timeout.
 */
async function proxy(req: IncomingMessage, res: ServerResponse, stream: AudioStream): Promise<void> {
  const target = stream.url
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
  } finally {
    clearTimeout(timer)
  }

  if (!upstream.ok && upstream.status !== 206) {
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

  const reader = upstream.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (res.writableEnded) {
        void reader.cancel()
        break
      }
      // Respect backpressure so a slow client doesn't balloon the function's memory.
      if (!res.write(value)) await new Promise<void>((resolve) => res.once('drain', () => resolve()))
    }
  } finally {
    res.end()
  }
}
