import { artistKey } from '@/lib/artists'

/**
 * Public artist audience lookup.
 *
 * Data source: Deezer's public artist search (`nb_fan`, the artist's fan count). The project
 * already talks to Deezer for artist portraits and search; here it is queried through the
 * same-origin `/api/artist-search` proxy when available, then directly through Deezer's JSONP
 * endpoint, which works in the browser without CORS or an API key.
 *
 * Results are cached per normalized artist name in memory and in localStorage for 24 hours.
 * Offline, a failed request, a missing match or an API error all resolve to `null`, so the card
 * falls back to the honest local play count.
 */

const DEEZER_API = 'https://api.deezer.com'
const TIMEOUT_MS = 5000
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const CACHE_PREFIX = 'monolith:artist-fans-v1:'

interface DeezerArtistHit {
  name?: string
  nb_fan?: number
}

interface DeezerArtistResponse {
  data?: DeezerArtistHit[]
}

interface CacheEntry {
  fans: number | null
  at: number
}

const memoryCache = new Map<string, CacheEntry>()

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

function readCache(key: string): CacheEntry | null {
  const now = Date.now()
  const cached = memoryCache.get(key)
  if (cached && now - cached.at < CACHE_TTL_MS) return cached
  try {
    const raw = window.localStorage.getItem(CACHE_PREFIX + key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as CacheEntry
    if (!parsed || typeof parsed.at !== 'number' || now - parsed.at >= CACHE_TTL_MS) return null
    const fans = typeof parsed.fans === 'number' && parsed.fans > 0 ? parsed.fans : null
    const entry = { fans, at: parsed.at }
    memoryCache.set(key, entry)
    return entry
  } catch {
    return null
  }
}

function writeCache(key: string, fans: number | null): void {
  const entry: CacheEntry = { fans, at: Date.now() }
  memoryCache.set(key, entry)
  try {
    window.localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(entry))
  } catch {
    // Storage may be full or blocked; the memory cache still works for this session.
  }
}

async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown | null> {
  if (signal?.aborted || isOffline()) return null
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    return (await res.json()) as unknown
  } catch {
    return null
  } finally {
    window.clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

let jsonpSeq = 0

/** JSONP loader for Deezer, which does not always send CORS headers to browser fetches. */
function fetchJsonp(buildUrl: (callback: string) => string, signal?: AbortSignal): Promise<unknown | null> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || signal?.aborted || isOffline()) {
      resolve(null)
      return
    }
    const callbackName = `__monolithArtistFans${++jsonpSeq}`
    const script = document.createElement('script')
    const win = window as unknown as Record<string, unknown>
    let timer = 0
    let done = false
    const finish = (value: unknown | null) => {
      if (done) return
      done = true
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      script.remove()
      try {
        delete win[callbackName]
      } catch {
        win[callbackName] = undefined
      }
      resolve(value)
    }
    const onAbort = () => finish(null)
    win[callbackName] = (data: unknown) => finish(data ?? null)
    timer = window.setTimeout(() => finish(null), TIMEOUT_MS)
    signal?.addEventListener('abort', onAbort)
    script.onerror = () => finish(null)
    script.async = true
    script.src = buildUrl(callbackName)
    document.head.appendChild(script)
  })
}

function compact(value: string): string {
  return artistKey(value).replace(/[^\p{L}\p{N}]+/gu, '')
}

/** Picks the fan count of the best name match, rejecting unrelated hits. */
function pickFans(hits: readonly DeezerArtistHit[], query: string): number | null {
  const queryKey = artistKey(query)
  if (!queryKey) return null
  const queryCompact = compact(query)
  let best: { score: number; fans: number } | null = null
  for (const hit of hits) {
    const name = typeof hit.name === 'string' ? hit.name.trim() : ''
    const fans = typeof hit.nb_fan === 'number' && Number.isFinite(hit.nb_fan) ? hit.nb_fan : 0
    if (!name || fans <= 0) continue
    const key = artistKey(name)
    let score = 0
    if (key === queryKey) score = 3
    else if (key.startsWith(queryKey) || queryKey.startsWith(key)) score = 2
    else if (queryCompact && compact(name) === queryCompact) score = 2
    if (score === 0) continue
    if (!best || score > best.score || (score === best.score && fans > best.fans)) {
      best = { score, fans }
    }
  }
  return best ? best.fans : null
}

/**
 * Real public fan/listener count for an artist, or `null` when unavailable. Uses a 24-hour cache
 * per normalized artist name. Never throws.
 */
export async function fetchArtistFans(name: string, signal?: AbortSignal): Promise<number | null> {
  const trimmed = name.trim()
  const key = artistKey(trimmed)
  if (!key) return null
  if (signal?.aborted) return null

  const cached = readCache(key)
  if (cached) return cached.fans
  if (isOffline()) return null

  // Prefer the same-origin proxy (already used for artist search), then Deezer directly.
  let hits: DeezerArtistHit[] | null = null
  const fromServer = (await fetchJson(
    `/api/artist-search?q=${encodeURIComponent(trimmed)}`,
    signal,
  )) as { deezer?: DeezerArtistHit[] } | null
  if (fromServer && Array.isArray(fromServer.deezer)) {
    hits = fromServer.deezer
  } else if (!signal?.aborted) {
    const base = `${DEEZER_API}/search/artist?q=${encodeURIComponent(trimmed)}&limit=10`
    hits = null
    const jsonp = (await fetchJsonp(
      (callback) => `${base}&output=jsonp&callback=${callback}`,
      signal,
    )) as DeezerArtistResponse | null
    if (jsonp && Array.isArray(jsonp.data)) hits = jsonp.data
  }
  if (signal?.aborted) return null
  if (!hits) return null

  const fans = pickFans(hits, trimmed)
  writeCache(key, fans)
  return fans
}
