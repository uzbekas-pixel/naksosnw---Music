import { STARTER_ARTISTS, type StarterArtistTag } from '@/data/starterArtists'
import { artistKey } from '@/lib/artists'
import { peek, put } from '@/services/onlineCache'
import { cleanArtistName } from '@/services/trackMetadata'

/** Where one selectable artist came from. */
export type ArtistSource = 'curated' | 'library' | 'online'

/** One artist option shown in the favorite-artists selector. */
export interface ArtistOption {
  name: string
  /** Regional group, when known (curated picks only). */
  tag?: StarterArtistTag
  /** Portrait URL supplied directly by an online search, when available. */
  image?: string
  source: ArtistSource
}

export interface ArtistSearchOutcome {
  artists: ArtistOption[]
  /** True when every online provider failed (or the device is offline). */
  failed: boolean
  offline: boolean
}

const DEEZER_API = 'https://api.deezer.com'
const ITUNES_API = 'https://itunes.apple.com'
const TIMEOUT_MS = 5000
const CACHE_TTL_MS = 5 * 60 * 1000
const CACHE_PREFIX = 'artist-search:v1:'

interface DeezerArtistHit {
  name?: string
  picture_medium?: string
  picture_big?: string
  picture_xl?: string
}

interface DeezerArtistResponse {
  data?: DeezerArtistHit[]
}

interface ItunesArtistHit {
  artistName?: string
}

interface ItunesArtistResponse {
  results?: ItunesArtistHit[]
}

function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim()) && value.trim().length > 12
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

/** Curated starter picks plus every distinct artist found in the user's own saved tracks. */
export function buildKnownArtists(localNames: readonly string[]): ArtistOption[] {
  const seen = new Set<string>()
  const out: ArtistOption[] = []
  const add = (option: ArtistOption) => {
    const key = artistKey(option.name)
    if (!key || seen.has(key)) return
    seen.add(key)
    out.push(option)
  }
  for (const starter of STARTER_ARTISTS) {
    add({ name: starter.name, tag: starter.tag, source: 'curated' })
  }
  for (const raw of localNames) {
    const name = cleanArtistName(raw)
    if (!name) continue
    add({ name, source: 'library' })
  }
  return out
}

/** True when an artist name matches a typed query, ignoring case, spacing and punctuation. */
export function artistMatchesQuery(name: string, query: string): boolean {
  const raw = query.trim().toLocaleLowerCase()
  if (!raw) return true
  if (name.toLocaleLowerCase().includes(raw)) return true
  const key = artistKey(query)
  return Boolean(key) && artistKey(name).includes(key)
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

/**
 * JSONP loader: Deezer and iTunes do not always send CORS headers for direct browser fetch, and a
 * script tag is not blocked by CORS. The callback resolves with the parsed payload or `null` on
 * timeout, error or abort.
 */
function fetchJsonp(buildUrl: (callback: string) => string, signal?: AbortSignal): Promise<unknown | null> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || signal?.aborted || isOffline()) {
      resolve(null)
      return
    }
    const callbackName = `__monolithArtistSearch${++jsonpSeq}`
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

function pickDeezerImage(hit: DeezerArtistHit): string | undefined {
  for (const candidate of [hit.picture_xl, hit.picture_big, hit.picture_medium]) {
    if (isHttpUrl(candidate)) return candidate.trim()
  }
  return undefined
}

/** Free artist name lookup from Deezer. `null` means the provider failed or was unreachable. */
async function deezerArtists(query: string, signal?: AbortSignal): Promise<ArtistOption[] | null> {
  const base = `${DEEZER_API}/search/artist?q=${encodeURIComponent(query)}&limit=10`
  let data = (await fetchJson(base, signal)) as DeezerArtistResponse | null
  if (!data && !signal?.aborted) {
    data = (await fetchJsonp(
      (callback) => `${base}&output=jsonp&callback=${callback}`,
      signal,
    )) as DeezerArtistResponse | null
  }
  if (!data || !Array.isArray(data.data)) return null
  const out: ArtistOption[] = []
  for (const hit of data.data) {
    const name = typeof hit.name === 'string' ? hit.name.trim() : ''
    if (!name) continue
    out.push({ name, image: pickDeezerImage(hit), source: 'online' })
  }
  return out
}

/** Free artist name lookup from iTunes (strong for regional catalogues). `null` on failure. */
async function itunesArtists(query: string, signal?: AbortSignal): Promise<ArtistOption[] | null> {
  const base = `${ITUNES_API}/search?term=${encodeURIComponent(query)}&entity=musicArtist&limit=10`
  let data = (await fetchJson(base, signal)) as ItunesArtistResponse | null
  if (!data && !signal?.aborted) {
    data = (await fetchJsonp((callback) => `${base}&callback=${callback}`, signal)) as ItunesArtistResponse | null
  }
  if (!data || !Array.isArray(data.results)) return null
  const out: ArtistOption[] = []
  for (const hit of data.results) {
    const name = typeof hit.artistName === 'string' ? hit.artistName.trim() : ''
    if (!name) continue
    out.push({ name, source: 'online' })
  }
  return out
}

/**
 * Search Deezer and iTunes for artists in parallel, cache successful non-empty results for a few
 * minutes, and merge them without duplicates. Never throws: failures are reported through `failed`
 * (and `offline` when the device has no connection), so the caller can show local matches plus a
 * retry instead of an empty dead end.
 */
export async function searchArtistsOnline(query: string, signal?: AbortSignal): Promise<ArtistSearchOutcome> {
  const q = query.trim()
  if (!q) return { artists: [], failed: false, offline: false }
  if (isOffline()) return { artists: [], failed: true, offline: true }

  const key = `${CACHE_PREFIX}${artistKey(q)}`
  const cached = peek<ArtistOption[]>(key, CACHE_TTL_MS)
  if (cached && !cached.stale) return { artists: cached.value, failed: false, offline: false }
  if (signal?.aborted) return { artists: [], failed: false, offline: false }

  const [deezer, itunes] = await Promise.all([deezerArtists(q, signal), itunesArtists(q, signal)])
  if (signal?.aborted) return { artists: [], failed: false, offline: false }

  const failed = deezer === null && itunes === null
  if (failed) {
    if (cached?.value.length) return { artists: cached.value, failed: false, offline: false }
    return { artists: [], failed: true, offline: false }
  }

  const seen = new Set<string>()
  const artists: ArtistOption[] = []
  for (const list of [deezer ?? [], itunes ?? []]) {
    for (const item of list) {
      const itemKey = artistKey(item.name)
      if (!itemKey || seen.has(itemKey)) continue
      seen.add(itemKey)
      artists.push(item)
    }
  }
  if (artists.length > 0) put(key, artists)
  return { artists, failed: false, offline: false }
}
