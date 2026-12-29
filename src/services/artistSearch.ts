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
const CACHE_PREFIX = 'artist-search:v3:'

interface DeezerArtistHit {
  id?: number
  name?: string
  picture_medium?: string
  picture_big?: string
  picture_xl?: string
  nb_fan?: number
  nb_album?: number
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

/** Punctuation-free compact key used for fuzzy artist-name comparison. */
function compactName(value: string): string {
  return artistKey(value).replace(/[^\p{L}\p{N}]+/gu, '')
}

function bigramCounts(value: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (let i = 0; i < value.length - 1; i++) {
    const gram = value.slice(i, i + 2)
    counts.set(gram, (counts.get(gram) ?? 0) + 1)
  }
  return counts
}

/** Sørensen-Dice similarity of two compact names. */
function diceScore(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0
  const left = bigramCounts(a)
  const right = bigramCounts(b)
  let overlap = 0
  for (const [gram, count] of left) overlap += Math.min(count, right.get(gram) ?? 0)
  return (2 * overlap) / (a.length - 1 + (b.length - 1))
}

/**
 * Relevance of one provider hit to the typed query. Exact, normalized, prefix and token matches
 * score highest; fuzzy matches only pass when they are close. Short queries (up to 4 letters)
 * require an exact/prefix match, so unrelated names with a similar shape are never offered.
 * Returns 0 for an unrelated hit.
 */
function artistHitScore(name: string, query: string): number {
  const queryKey = artistKey(query)
  const nameKey = artistKey(name)
  if (!queryKey || !nameKey) return 0
  if (queryKey === nameKey) return 1
  const queryCompact = compactName(query)
  const nameCompact = compactName(name)
  if (!queryCompact || !nameCompact) return 0
  if (nameCompact.startsWith(queryCompact)) return 0.94
  if (nameKey.startsWith(queryKey)) return 0.92
  const queryTokens = queryKey.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const nameTokens = nameKey.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (
    queryTokens.length > 0 &&
    queryTokens.every((token) =>
      nameTokens.some((word) =>
        // Very short queries must match a whole word; longer ones may be a word prefix.
        word === token || (token.length >= 4 && word.startsWith(token)),
      ),
    )
  ) {
    return 0.88
  }
  const dice = diceScore(queryCompact, nameCompact)
  if (queryCompact.length <= 4) return dice >= 0.95 ? dice : 0
  return dice >= 0.8 ? dice : 0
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

/**
 * True when an artist name matches a typed query by whole words (or word prefixes for longer
 * words), ignoring case, spacing and punctuation. A short query like "aga" never matches
 * "Magazine" or "BAGA".
 */
export function artistMatchesQuery(name: string, query: string): boolean {
  const raw = query.trim()
  if (!raw) return true
  const queryKey = artistKey(raw)
  const nameKey = artistKey(name)
  if (!queryKey || !nameKey) return false
  if (queryKey === nameKey) return true
  const queryTokens = queryKey.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const nameTokens = nameKey.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (queryTokens.length === 0) return false
  return queryTokens.every((token) =>
    nameTokens.some((word) => word === token || (token.length >= 4 && word.startsWith(token))),
  )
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

function imageSizeBonus(url: string): number {
  const parsed = new URL(url)
  const match = /\/(\d{2,4})x(\d{2,4})[-/]/i.exec(parsed.pathname)
  // Only xl/big fields reach here; an unrecognised URL shape is accepted as a neutral candidate.
  if (!match) return 1
  const size = Math.min(Number(match[1]), Number(match[2]))
  if (!Number.isFinite(size)) return 1
  if (size >= 900) return 3
  if (size >= 600) return 2
  if (size >= 400) return 1
  return 0
}

function pickDeezerImage(hit: DeezerArtistHit): string | undefined {
  // High-resolution square artist portraits only (xl, then big); never a small cover or poster.
  let best: string | undefined
  let bestScore = -1
  for (const candidate of [hit.picture_xl, hit.picture_big]) {
    if (!isHttpUrl(candidate)) continue
    const url = candidate.trim()
    try {
      const parsed = new URL(url)
      if (/\/(?:cover|album|single|playlist|mix)\//i.test(parsed.pathname)) continue
      const score = imageSizeBonus(url)
      if (score < 1) continue
      if (score > bestScore) {
        best = url
        bestScore = score
      }
    } catch {
      continue
    }
  }
  return best
}

function mapDeezerHits(hits: DeezerArtistHit[]): ArtistOption[] {
  const out: ArtistOption[] = []
  for (const hit of hits) {
    const name = typeof hit.name === 'string' ? hit.name.trim() : ''
    if (!name) continue
    out.push({ name, image: pickDeezerImage(hit), source: 'online' })
  }
  return out
}

function mapItunesHits(hits: ItunesArtistHit[]): ArtistOption[] {
  const out: ArtistOption[] = []
  for (const hit of hits) {
    const name = typeof hit.artistName === 'string' ? hit.artistName.trim() : ''
    if (!name) continue
    out.push({ name, source: 'online' })
  }
  return out
}

/**
 * Same-origin lookup through `/api/artist-image`-style server endpoint (`/api/artist-search`). It
 * removes the browser CORS / CSP problem in production; `null` means the endpoint is absent or
 * failed, so the caller can still try the direct providers.
 */
async function serverArtists(
  query: string,
  signal?: AbortSignal,
): Promise<{ deezer: ArtistOption[]; itunes: ArtistOption[] } | null> {
  const data = (await fetchJson(
    `/api/artist-search?q=${encodeURIComponent(query)}`,
    signal,
  )) as { deezer?: DeezerArtistHit[]; itunes?: ItunesArtistHit[] } | null
  if (!data || typeof data !== 'object') return null
  const hasDeezer = Array.isArray(data.deezer)
  const hasItunes = Array.isArray(data.itunes)
  if (!hasDeezer && !hasItunes) return null
  return {
    deezer: hasDeezer ? mapDeezerHits(data.deezer ?? []) : [],
    itunes: hasItunes ? mapItunesHits(data.itunes ?? []) : [],
  }
}

/** Free artist name lookup from Deezer. `null` means the provider failed or was unreachable. */
async function deezerArtists(query: string, signal?: AbortSignal): Promise<ArtistOption[] | null> {
  const base = `${DEEZER_API}/search/artist?q=${encodeURIComponent(query)}&limit=15`
  let data = (await fetchJson(base, signal)) as DeezerArtistResponse | null
  if (!data && !signal?.aborted) {
    data = (await fetchJsonp(
      (callback) => `${base}&output=jsonp&callback=${callback}`,
      signal,
    )) as DeezerArtistResponse | null
  }
  if (!data || !Array.isArray(data.data)) return null
  return mapDeezerHits(data.data)
}

/** Free artist name lookup from iTunes (strong for regional catalogues). `null` on failure. */
async function itunesArtists(query: string, signal?: AbortSignal): Promise<ArtistOption[] | null> {
  const base = `${ITUNES_API}/search?term=${encodeURIComponent(query)}&entity=musicArtist&limit=15`
  let data = (await fetchJson(base, signal)) as ItunesArtistResponse | null
  if (!data && !signal?.aborted) {
    data = (await fetchJsonp((callback) => `${base}&callback=${callback}`, signal)) as ItunesArtistResponse | null
  }
  if (!data || !Array.isArray(data.results)) return null
  return mapItunesHits(data.results)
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

  // Prefer the same-origin server endpoint (works on Vercel without CORS / CSP issues); fall back
  // to the direct provider calls only when that endpoint is not available.
  let deezer: ArtistOption[] | null = null
  let itunes: ArtistOption[] | null = null
  const fromServer = await serverArtists(q, signal)
  if (fromServer) {
    deezer = fromServer.deezer
    itunes = fromServer.itunes
  } else {
    const [directDeezer, directItunes] = await Promise.all([
      deezerArtists(q, signal),
      itunesArtists(q, signal),
    ])
    deezer = directDeezer
    itunes = directItunes
  }
  if (signal?.aborted) return { artists: [], failed: false, offline: false }

  const failed = deezer === null && itunes === null
  if (failed) {
    if (cached?.value.length) return { artists: cached.value, failed: false, offline: false }
    return { artists: [], failed: true, offline: false }
  }

  // Merge both providers, drop unrelated rows, prefer a hit that carries its own portrait, and
  // sort by relevance so the closest artist match always comes first.
  const seen = new Map<string, { option: ArtistOption; score: number }>()
  for (const list of [deezer ?? [], itunes ?? []]) {
    for (const item of list) {
      const itemKey = artistKey(item.name)
      if (!itemKey) continue
      const score = artistHitScore(item.name, q)
      if (score <= 0) continue
      const existing = seen.get(itemKey)
      if (!existing) {
        seen.set(itemKey, { option: item, score })
      } else if (!existing.option.image && item.image) {
        existing.option = { ...existing.option, image: item.image }
      }
    }
  }
  const artists = [...seen.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.option.image ? 1 : 0) - (a.option.image ? 1 : 0) ||
        a.option.name.localeCompare(b.option.name),
    )
    .map((entry) => entry.option)
    .slice(0, 18)
  if (artists.length > 0) put(key, artists)
  return { artists, failed: false, offline: false }
}
