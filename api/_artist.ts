/**
 * Same-origin artist lookup endpoints shared by the Vercel functions (`api/artist-*.ts`) and the
 * local dev / preview middleware (`server/artistApi.ts`).
 *
 * Deezer and iTunes do not send CORS headers for direct browser `fetch`, and JSONP is blocked by a
 * strict `script-src` policy. Running the lookup on the server removes both problems: the browser
 * only talks to its own origin on `localhost` and on `vercel.app`.
 *
 *   GET /api/artist-image?name=<artist>  -> { hits: [{ id, name, picture_xl, picture_big, nb_fan, nb_album }] }
 *   GET /api/artist-search?q=<query>     -> { deezer: [...], itunes: [...] }
 *
 * The client still ranks, name-matches and de-duplicates the rows; this module only fetches them.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

const DEEZER_API = 'https://api.deezer.com'
const ITUNES_API = 'https://itunes.apple.com'
const TIMEOUT_MS = 5000
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export interface ArtistImageHit {
  id?: number
  name?: string
  picture_xl?: string
  picture_big?: string
  picture_medium?: string
  nb_fan?: number
  nb_album?: number
  rank?: number
}

export interface ArtistSearchHit {
  id?: number
  name?: string
  artistName?: string
  picture_xl?: string
  picture_big?: string
  picture_medium?: string
  nb_fan?: number
  nb_album?: number
}

export function sendArtistJson(res: ServerResponse, status: number, body: unknown, cacheable = false): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheable ? 'public, max-age=300, s-maxage=600' : 'no-store',
    ...CORS_HEADERS,
  })
  res.end(JSON.stringify(body))
}

export function artistPreflight(req: { method?: string }, res: ServerResponse): boolean {
  if (req.method !== 'OPTIONS') return false
  res.writeHead(204, CORS_HEADERS)
  res.end()
  return true
}

function requestUrl(req: { url?: string }): URL {
  return new URL(req.url ?? '/', 'http://localhost')
}

/** GET + parse JSON with a hard timeout; null on any network, HTTP or parse failure. */
async function getJson<T>(url: string): Promise<T | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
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

async function deezerArtistHits(query: string, limit = 15): Promise<ArtistImageHit[] | null> {
  const data = await getJson<{ data?: ArtistImageHit[] }>(
    `${DEEZER_API}/search/artist?q=${encodeURIComponent(query)}&limit=${limit}`,
  )
  if (!data || !Array.isArray(data.data)) return null
  return data.data.map((hit) => ({
    id: hit.id,
    name: hit.name,
    picture_xl: hit.picture_xl,
    picture_big: hit.picture_big,
    picture_medium: hit.picture_medium,
    nb_fan: hit.nb_fan,
    nb_album: hit.nb_album,
    rank: hit.rank,
  }))
}

async function itunesArtistHits(query: string): Promise<ArtistSearchHit[] | null> {
  const data = await getJson<{ results?: { artistName?: string }[] }>(
    `${ITUNES_API}/search?term=${encodeURIComponent(query)}&entity=musicArtist&limit=15`,
  )
  if (!data || !Array.isArray(data.results)) return null
  return data.results.map((hit) => ({ artistName: hit.artistName }))
}

/** `GET /api/artist-image?name=…` — raw high-resolution Deezer artist hits for client-side ranking. */
export async function handleArtistImageRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (artistPreflight(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendArtistJson(res, 405, { error: 'Method not allowed' })
    return
  }
  const name = requestUrl(req).searchParams.get('name')?.trim() ?? ''
  if (!name) {
    sendArtistJson(res, 400, { error: 'Missing name' })
    return
  }
  const hits = await deezerArtistHits(name.slice(0, 200), 25)
  if (!hits) {
    sendArtistJson(res, 502, { error: 'Artist image lookup failed' })
    return
  }
  sendArtistJson(res, 200, { hits }, true)
}

/** `GET /api/artist-search?q=…` — Deezer + iTunes artist rows for the picker search. */
export async function handleArtistSearchRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (artistPreflight(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendArtistJson(res, 405, { error: 'Method not allowed' })
    return
  }
  const query = requestUrl(req).searchParams.get('q')?.trim() ?? ''
  if (!query) {
    sendArtistJson(res, 400, { error: 'Missing q' })
    return
  }
  const q = query.slice(0, 200)
  const [deezer, itunes] = await Promise.all([deezerArtistHits(q), itunesArtistHits(q)])
  if (deezer === null && itunes === null) {
    sendArtistJson(res, 502, { error: 'Artist search failed' })
    return
  }
  sendArtistJson(res, 200, { deezer: deezer ?? [], itunes: itunes ?? [] }, true)
}
