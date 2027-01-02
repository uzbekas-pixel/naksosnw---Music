/**
 * Same-origin image relay shared by the Vercel function (`api/image.ts`) and the local dev /
 * preview middleware (`server/imageApi.ts`).
 *
 *   GET /api/image?url=<encoded http(s) image URL>
 *
 * Artwork from Deezer, iTunes, Audius, YouTube and admin cover URLs is fetched server-side, so the
 * browser only talks to its own origin. An unreachable, timed-out or non-image host returns a
 * 1×1 transparent GIF with HTTP 200 (never a failed status), which keeps the console clean; the
 * `<img>` wrapper checks `naturalWidth <= 1` and steps to the next candidate or the built-in cover.
 *
 * Only public hosts are allowed (no localhost, private ranges or literal IPs), only image
 * responses are accepted, and the body is capped, so this cannot be used to read internal pages.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

const TIMEOUT_MS = 3500
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
/** A dead artwork host is skipped for ten minutes instead of retried on every card render. */
const FAILED_TTL_MS = 10 * 60 * 1000
const FAILED_MAX = 300
const failedImages = new Map<string, number>()
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
/** 1×1 transparent GIF: a successful image load that callers recognise as "no picture". */
const TRANSPARENT_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

function imageHostFailed(url: string): boolean {
  const until = failedImages.get(url)
  if (until === undefined) return false
  if (until > Date.now()) return true
  failedImages.delete(url)
  return false
}

function rememberImageFailure(url: string): void {
  failedImages.set(url, Date.now() + FAILED_TTL_MS)
  if (failedImages.size <= FAILED_MAX) return
  const now = Date.now()
  for (const [key, until] of failedImages) {
    if (until <= now) failedImages.delete(key)
  }
  if (failedImages.size > FAILED_MAX) {
    const oldest = [...failedImages.entries()].sort((a, b) => a[1] - b[1]).slice(0, failedImages.size - FAILED_MAX)
    for (const [key] of oldest) failedImages.delete(key)
  }
}

function sendPlaceholder(res: ServerResponse): void {
  res.writeHead(200, {
    'Content-Type': 'image/gif',
    'Content-Length': String(TRANSPARENT_GIF.length),
    'Cache-Control': 'no-store',
  })
  res.end(TRANSPARENT_GIF)
}

/** Reject hosts that could point at the local machine or a private network. */
function isPublicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost')) return false
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa')) return false
  // Literal IPv6 hosts and credentials are never used by artwork URLs.
  if (host.startsWith('[') || host.includes(':')) return false
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const parts = host.split('.').map(Number)
    if (parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return false
    const [a, b] = parts
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false
    if (a === 100 && b >= 64 && b <= 127) return false
    if (a === 169 && b === 254) return false
    if (a === 172 && b >= 16 && b <= 31) return false
    if (a === 192 && b === 168) return false
    return true
  }
  // Single-label hostnames are internal names.
  return host.includes('.')
}

function isPublicHttpUrl(url: URL): boolean {
  return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password && isPublicHostname(url.hostname)
}

/** `GET /api/image?url=…` — stream one public image, or a transparent GIF when it is unavailable. */
export async function handleImageRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Method not allowed')
    return
  }
  let target: URL
  try {
    const raw = new URL(req.url ?? '/', 'http://localhost').searchParams.get('url') ?? ''
    target = new URL(raw)
  } catch {
    sendPlaceholder(res)
    return
  }
  if (!isPublicHttpUrl(target)) {
    sendPlaceholder(res)
    return
  }
  const targetKey = target.toString()
  if (imageHostFailed(targetKey)) {
    sendPlaceholder(res)
    return
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const upstream = await fetch(target, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { Accept: 'image/avif,image/webp,image/*,*/*;q=0.8', 'User-Agent': USER_AGENT },
    })
    // A redirect must also stay on a public host.
    let finalUrl: URL
    try {
      finalUrl = new URL(upstream.url || target.toString())
    } catch {
      sendPlaceholder(res)
      return
    }
    if (!isPublicHttpUrl(finalUrl)) {
      rememberImageFailure(targetKey)
      sendPlaceholder(res)
      return
    }
    const type = (upstream.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
    if (!upstream.ok || !type.startsWith('image/')) {
      rememberImageFailure(targetKey)
      sendPlaceholder(res)
      return
    }
    const declared = Number(upstream.headers.get('content-length') ?? '0')
    if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
      rememberImageFailure(targetKey)
      sendPlaceholder(res)
      return
    }
    const bytes = Buffer.from(await upstream.arrayBuffer())
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
      rememberImageFailure(targetKey)
      sendPlaceholder(res)
      return
    }
    failedImages.delete(targetKey)
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
    })
    res.end(req.method === 'HEAD' ? undefined : bytes)
  } catch {
    rememberImageFailure(targetKey)
    sendPlaceholder(res)
  } finally {
    clearTimeout(timer)
  }
}
