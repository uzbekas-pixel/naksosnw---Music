/**
 * Short artist biographies from Wikipedia's REST summary API. A summary is only trusted when the
 * page title folds to the requested name *and* the page reads as a musician, so a namesake's article
 * — "Aga" is also a toad — is never shown. Lookups, including genuine misses, are cached in
 * localStorage, so later visits render instantly offline.
 */

import { readsAsMusician } from '@/services/artistImage'

const CACHE_KEY = 'monolith:artist-bios-v1'
const CACHE_LIMIT = 250
const TIMEOUT_MS = 6000
/** Likely home language first, so a regional artist resolves on their own wiki before the others. */
const WIKI_LANGS = ['ru', 'uz', 'en'] as const

export interface ArtistBio {
  text: string
  /** Canonical page URL, for the "read more" link. */
  url: string
}

interface CacheEntry {
  at: number
  /** The bio, or `null` for a cached miss (no matching page exists). */
  bio: ArtistBio | null
}

type BioCache = Record<string, CacheEntry>

let cache: BioCache | null = null

/** Artists are matched on a trimmed, case-folded name so "Гио Пика" and "гио пика" share an entry. */
function cacheKey(name: string): string {
  return name.trim().toLowerCase()
}

/** Lazily read (and memoise) the cache, so a page mount never re-parses the whole blob. */
function cacheMap(): BioCache {
  if (cache) return cache
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    cache = raw ? (JSON.parse(raw) as BioCache) : {}
  } catch {
    cache = {} // disabled storage / corrupt JSON: behave as an empty cache
  }
  return cache
}

/** Cached bio for an artist: the bio, `null` for a known miss, `undefined` when never looked up. */
export function readCachedArtistBio(name: string): ArtistBio | null | undefined {
  const entry = cacheMap()[cacheKey(name)]
  return entry ? entry.bio : undefined
}

function remember(name: string, bio: ArtistBio | null): void {
  const map = cacheMap()
  map[cacheKey(name)] = { at: Date.now(), bio }
  // Keep the cache bounded: drop the least recently written entries when it overflows.
  const keys = Object.keys(map)
  if (keys.length > CACHE_LIMIT) {
    keys.sort((a, b) => map[a].at - map[b].at)
    for (const key of keys.slice(0, keys.length - CACHE_LIMIT)) delete map[key]
  }
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(map))
  } catch {
    // Out of quota — start over rather than letting bio writes break the app's own storage.
    cache = {}
    try {
      localStorage.removeItem(CACHE_KEY)
    } catch {
      /* nothing else we can do */
    }
  }
}

/** Fold a name for comparison: drop accents, lowercase, turn punctuation into spaces. */
function foldName(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip combining accents
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ') // punctuation → space
    .replace(/\s+/g, ' ')
    .trim()
}

interface WikiSummary {
  title?: string
  extract?: string
  /** Short Wikidata description, e.g. "Uzbek singer-songwriter" — a strong musician signal. */
  description?: string
  /** `disambiguation` pages are rejected — they describe no single artist. */
  type?: string
  content_urls?: { desktop?: { page?: string } }
}

/** GET a page summary with a hard timeout; a 404 is still an answer (the page simply is absent). */
async function getSummary(lang: string, name: string): Promise<{ reachable: boolean; data: WikiSummary | null }> {
  const url =
    `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name)}?redirect=true`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) return { reachable: true, data: null }
    return { reachable: true, data: (await res.json()) as WikiSummary }
  } catch {
    // Offline, CORS or timeout: report unreachable so the miss is not cached permanently.
    return { reachable: false, data: null }
  } finally {
    clearTimeout(timer)
  }
}

// A single in-flight lookup per artist, so several components asking at once share one request.
const inFlight = new Map<string, Promise<ArtistBio | null>>()

/**
 * Look up a short biography for `artistName`. Resolves from the cache when possible (a cached miss
 * resolves to `null`), otherwise queries the ru → uz → en wikis. A result is only cached when a
 * provider actually answered, so a temporary outage doesn't poison the cache with a miss.
 */
export function fetchArtistBio(artistName: string): Promise<ArtistBio | null> {
  const id = cacheKey(artistName)
  if (!id) return Promise.resolve(null)

  const cached = readCachedArtistBio(artistName)
  if (cached !== undefined) return Promise.resolve(cached)

  const pending = inFlight.get(id)
  if (pending) return pending

  const request = (async () => {
    let reachable = false
    const want = foldName(artistName)
    for (const lang of WIKI_LANGS) {
      const { reachable: ok, data } = await getSummary(lang, artistName)
      if (ok) reachable = true
      if (!data || data.type === 'disambiguation') continue
      const title = data.title ?? ''
      const extract = data.extract?.trim() ?? ''
      // Only a page whose title matches the artist is trusted, so a stranger's bio is never shown.
      if (!extract || !title || foldName(title) !== want) continue
      // …and only a *musician's* page: "Aga" is also a toad, so a namesake article is rejected and
      // the caller falls back to the library stats instead of showing an animal's description.
      if (!readsAsMusician(data.description, extract)) continue
      const url =
        data.content_urls?.desktop?.page ?? `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title)}`
      const bio: ArtistBio = { text: extract, url }
      remember(artistName, bio)
      return bio
    }
    if (reachable) remember(artistName, null)
    return null
  })().finally(() => inFlight.delete(id))

  inFlight.set(id, request)
  return request
}
