/**
 * Same-origin JSON relay shared by the Vercel function (`api/proxy.ts`) and the local dev / preview
 * middleware (`server/proxyApi.ts`).
 *
 * Public metadata APIs (Deezer, iTunes, Audius discovery nodes, Invidious / Piped mirrors, LRCLIB)
 * either do not send CORS headers or fail as opaque browser network errors. The browser asks this
 * route on its own origin instead, so a dead or blocked upstream is a normal JSON error response
 * and never a console CORS / `net::ERR_FAILED` entry.
 *
 *   GET /api/proxy?url=<encoded https URL>
 *
 * Only an allowlist of provider hosts is forwarded, so this cannot be used as an open proxy.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

const ALLOWED_HOSTS = new Set([
  'api.deezer.com',
  'itunes.apple.com',
  'api.audius.co',
  'lrclib.net',
  'inv.nadeko.net',
  'invidious.nerdvpn.de',
  'yewtu.be',
  'yt.chocolatemoo53.com',
  // Dead Piped mirrors (410 / 502) were removed; these are current public API mirrors.
  'pipedapi.kavin.rocks',
  'api.piped.private.coffee',
  'pipedapi.ducks.party',
])

let audiusHosts = new Set<string>()
let audiusHostsAt = 0
const AUDIUS_HOSTS_TTL_MS = 10 * 60 * 1000
const AUDIUS_GATEWAY = 'https://api.audius.co'
/** One upstream attempt stays well under the client timeout so a retry still fits in the budget. */
const ATTEMPT_TIMEOUT_MS = 3500
const MAX_ATTEMPTS = 2
const RETRY_DELAY_MS = 200
/** Successful JSON replies are held briefly, so repeated lookups for the same URL skip the upstream. */
const RESPONSE_CACHE_TTL_MS = 15_000
const RESPONSE_CACHE_MAX = 100
const responseCache = new Map<string, { body: string; at: number }>()
const MAX_BODY_CHARS = 4_000_000
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

const JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, JSON_HEADERS)
  res.end(JSON.stringify(body))
}

/** Audius content nodes live on changing domains, so the gateway's current list is the allowlist. */
async function isAllowedAudiusNode(hostname: string): Promise<boolean> {
  if (audiusHosts.has(hostname)) return true
  if (Date.now() - audiusHostsAt < AUDIUS_HOSTS_TTL_MS) return false
  audiusHostsAt = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 4000)
  try {
    const res = await fetch(AUDIUS_GATEWAY, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    })
    if (!res.ok) return false
    const data = (await res.json()) as { data?: unknown } | null
    const next = new Set<string>()
    if (Array.isArray(data?.data)) {
      for (const value of data.data) {
        if (typeof value !== 'string') continue
        try {
          const url = new URL(value)
          if (url.protocol === 'https:') next.add(url.hostname)
        } catch {
          /* skip malformed row */
        }
      }
    }
    if (next.size > 0) audiusHosts = next
    return audiusHosts.has(hostname)
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

async function isAllowedHost(hostname: string): Promise<boolean> {
  const host = hostname.toLowerCase()
  if (ALLOWED_HOSTS.has(host)) return true
  if (audiusHosts.has(host)) return true
  return isAllowedAudiusNode(host)
}

/** `GET /api/proxy?url=…` — forward one allowlisted JSON GET and return its body or a clean error. */
export async function handleProxyRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return
  }
  let target: URL
  try {
    const raw = new URL(req.url ?? '/', 'http://localhost').searchParams.get('url') ?? ''
    target = new URL(raw)
  } catch {
    sendJson(res, 400, { error: 'Invalid url' })
    return
  }
  if (target.protocol !== 'https:') {
    sendJson(res, 400, { error: 'Only https is allowed' })
    return
  }
  if (!(await isAllowedHost(target.hostname))) {
    sendJson(res, 400, { error: 'Host not allowed' })
    return
  }

  const cacheKey = target.toString()
  const cached = responseCache.get(cacheKey)
  if (cached && Date.now() - cached.at < RESPONSE_CACHE_TTL_MS) {
    res.writeHead(200, JSON_HEADERS)
    res.end(cached.body)
    return
  }
  if (cached) responseCache.delete(cacheKey)

  // A client that navigates away drops the response socket; stop the upstream call in that case.
  // Listening on the response (not the request) avoids aborting a normal GET that already ended.
  const clientAbort = new AbortController()
  const onClientClose = () => {
    if (!res.writableEnded) clientAbort.abort()
  }
  res.on('close', onClientClose)
  const canRespond = () => !clientAbort.signal.aborted && !res.writableEnded && !res.destroyed
  let lastStatus: number | undefined
  try {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (clientAbort.signal.aborted) return
      const controller = new AbortController()
      const onClientAbort = () => controller.abort()
      clientAbort.signal.addEventListener('abort', onClientAbort, { once: true })
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, ATTEMPT_TIMEOUT_MS)
      let retry = false
      try {
        const upstream = await fetch(target, {
          signal: controller.signal,
          redirect: 'follow',
          headers: { Accept: 'application/json, text/plain;q=0.9, */*;q=0.8', 'User-Agent': USER_AGENT },
        })
        // A redirect must stay on an allowlisted host as well.
        const finalUrl = new URL(upstream.url || target.toString())
        if (finalUrl.protocol !== 'https:' || !(await isAllowedHost(finalUrl.hostname))) {
          // Provider failures ride inside HTTP 200 as `{ proxyError: true }`, so the browser console
          // shows no red "502 / 410" lines while the client still gets the real upstream status.
          if (canRespond()) {
            sendJson(res, 200, { proxyError: true, error: 'Upstream redirected to a blocked host', status: 502 })
          }
          return
        }
        if (!upstream.ok) {
          lastStatus = upstream.status
          if (upstream.status === 429 || upstream.status >= 500) {
            void upstream.body?.cancel().catch(() => undefined)
            retry = true
          } else {
            if (canRespond()) {
              sendJson(res, 200, {
                proxyError: true,
                error: `Upstream responded ${upstream.status}`,
                status: upstream.status,
              })
            }
            return
          }
        } else {
          const text = await upstream.text()
          if (text.length > MAX_BODY_CHARS) {
            if (canRespond()) sendJson(res, 200, { proxyError: true, error: 'Upstream body too large', status: 502 })
            return
          }
          if (!text.trim()) {
            if (canRespond()) sendJson(res, 200, { proxyError: true, error: 'Empty upstream body', status: 502 })
            return
          }
          responseCache.set(cacheKey, { body: text, at: Date.now() })
          if (responseCache.size > RESPONSE_CACHE_MAX) {
            const oldest = [...responseCache.entries()]
              .sort((a, b) => a[1].at - b[1].at)
              .slice(0, responseCache.size - RESPONSE_CACHE_MAX)
            for (const [key] of oldest) responseCache.delete(key)
          }
          if (canRespond()) {
            res.writeHead(200, JSON_HEADERS)
            res.end(text)
          }
          return
        }
      } catch {
        // A genuine client disconnect is silent; a network error or timeout gets one retry.
        if (clientAbort.signal.aborted) return
        lastStatus = timedOut ? 504 : undefined
        retry = true
      } finally {
        clearTimeout(timer)
        clientAbort.signal.removeEventListener('abort', onClientAbort)
      }
      if (retry && attempt < MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
        continue
      }
      break
    }
    if (canRespond()) {
      sendJson(res, 200, {
        proxyError: true,
        error: lastStatus === 504 ? 'Upstream timed out' : 'Upstream request failed',
        status: lastStatus ?? 502,
      })
    }
  } finally {
    res.off('close', onClientClose)
  }
}
