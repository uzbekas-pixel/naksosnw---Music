/**
 * Artist photos from free, key-less public APIs. Wikipedia's lead image (ru → uz → en) is preferred,
 * with Deezer's artist search as a backup. Only a *verified* portrait is ever returned: a result has
 * to match the requested artist name with high confidence, otherwise the lookup resolves to `null`
 * and the UI shows its plain dark surface. Lookups — including genuine misses — are cached in
 * localStorage, so later visits and offline sessions render instantly without touching the net.
 */

const CACHE_KEY = 'monolith:artist-avatars-v5'
const CACHE_LIMIT = 250
const TIMEOUT_MS = 6000
/** Ask for a handful of hits so a better-matching artist can win over the top-ranked stranger. */
const RESULT_LIMIT = 10
/** High-confidence similarity floor; below this the hit is treated as a different artist. */
const STRICT_THRESHOLD = 0.9

const deezerUrl = (name: string) =>
  `https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=${RESULT_LIMIT}`

// --- localStorage cache -------------------------------------------------------------------------

interface CacheEntry {
  at: number
  /** Resolved photo URL, or `null` for a cached miss (no photo exists for this artist). */
  url: string | null
}

type AvatarCache = Record<string, CacheEntry>

let cache: AvatarCache | null = null

/** Artists are matched on a trimmed, case-folded name so "Гио Пика" and "гио пика" share an entry. */
function cacheKey(name: string): string {
  return name.trim().toLowerCase()
}

/** Lazily read (and memoise) the cache, so a banner mount never re-parses the whole blob. */
function cacheMap(): AvatarCache {
  if (cache) return cache
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    cache = raw ? (JSON.parse(raw) as AvatarCache) : {}
  } catch {
    cache = {} // disabled storage / corrupt JSON: behave as an empty cache
  }
  return cache
}

/** Cached photo for an artist: the URL, `null` for a known miss, `undefined` when never looked up. */
export function readCachedArtistAvatar(name: string): string | null | undefined {
  const entry = cacheMap()[cacheKey(name)]
  return entry ? entry.url : undefined
}

function remember(name: string, url: string | null): void {
  const map = cacheMap()
  map[cacheKey(name)] = { at: Date.now(), url }
  // Keep the cache bounded: drop the least recently written entries when it overflows.
  const keys = Object.keys(map)
  if (keys.length > CACHE_LIMIT) {
    keys.sort((a, b) => map[a].at - map[b].at)
    for (const key of keys.slice(0, keys.length - CACHE_LIMIT)) delete map[key]
  }
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(map))
  } catch {
    // Out of quota — start over rather than letting avatar writes break the app's own storage.
    cache = {}
    try {
      localStorage.removeItem(CACHE_KEY)
    } catch {
      /* nothing else we can do */
    }
  }
}

// --- name matching ------------------------------------------------------------------------------

/** Fold an artist name for comparison: drop accents, lowercase, turn punctuation into spaces. */
function foldName(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip combining accents
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ') // punctuation → space
    .replace(/\s+/g, ' ')
    .trim()
}

/** Levenshtein edit distance over two already-folded names. */
function levenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (!m) return n
  if (!n) return m
  let prev: number[] = []
  for (let j = 0; j <= n; j++) prev[j] = j
  for (let i = 1; i <= m; i++) {
    const curr: number[] = [i]
    for (let j = 1; j <= n; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    prev = curr
  }
  return prev[n]
}

/** 0–1 similarity of two folded names, measured against the longer one's length. */
function similarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length)
}

/**
 * High-confidence name check: the folded names must be identical, or differ by so little that only a
 * typo, an accent, or a transliteration variant can explain it. Substring and loose matches are
 * deliberately rejected — "Aga" must never resolve to a page about Agata, and a similarly spelled
 * stranger is worse than no photo at all.
 */
function isVerifiedMatch(requested: string, candidate: string): boolean {
  const want = foldName(requested)
  const got = foldName(candidate)
  if (!want || !got) return false
  return want === got || similarity(want, got) >= STRICT_THRESHOLD
}

// --- network ------------------------------------------------------------------------------------

interface Lookup {
  /** Photo URL, or `null` when the provider answered but had no match. */
  url: string | null
  /** True when the provider actually answered — separates a real miss from a network failure. */
  reachable: boolean
}

/** GET with a hard timeout; any failure resolves to a miss so the next provider can be tried. */
async function getJson<T>(url: string): Promise<{ reachable: boolean; data: T | null }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) return { reachable: true, data: null }
    return { reachable: true, data: (await res.json()) as T }
  } catch {
    // Offline, CORS, or timeout: report unreachable so the result is not cached as a miss.
    return { reachable: false, data: null }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Rewrite a known music-CDN thumbnail to its largest variant, so hero banners and avatars stay crisp
 * on retina screens. Deezer carries the size in the path ("…/<hash>/250x250-000000-80-0-0.jpg") and
 * iTunes artwork ends in an "<n>x<n>bb" suffix; both are widened to 1000px. Any other host is
 * returned untouched, so a URL we do not understand is never mangled.
 */
function hiResArtwork(url: string): string {
  return url
    .replace(/(dzcdn\.net\/[^?#]*?\/)\d+x\d+/, '$11000x1000')
    .replace(/\/\d+x\d+bb\.(jpe?g|png|webp)/i, '/1000x1000bb.$1')
}

// --- Wikipedia ----------------------------------------------------------------------------------

/** Lead-image sources, tried in order: the artist's likely home language first, then the others. */
const WIKI_LANGS = ['ru', 'uz', 'en'] as const

const wikiUrl = (lang: string, name: string) =>
  `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search` +
  `&gsrsearch=${encodeURIComponent(name)}&gsrlimit=3` +
  `&prop=pageimages|extracts&exintro=1&explaintext=1` +
  `&piprop=original|thumbnail&pithumbsize=1000&format=json&origin=*`

interface WikiPage {
  title?: string
  /** Search rank; 1 is the most relevant hit. */
  index?: number
  extract?: string
  thumbnail?: { source?: string }
  original?: { source?: string }
}

interface WikiResponse {
  query?: { pages?: Record<string, WikiPage> }
}

/** Apostrophe variants used across the three wikis, folded to a plain quote before matching. */
const APOSTROPHE = /[\u2018\u2019\u02BB\u02BC`\u00B4]/g

const MUSICIAN_HINTS = [
  // ru
  'певец', 'певица', 'музыкант', 'группа', 'рэпер', 'дуэт', 'композитор', 'исполнитель', 'вокалист', 'ансамбль',
  // uz
  "qo'shiqchi", 'xonanda', 'musiqachi', 'guruh', 'muzikant',
  // en
  'singer', 'musician', 'rapper', 'band', 'songwriter', 'vocalist', 'composer', 'duo',
]

/**
 * Whether any of the given texts — a Wikipedia description and/or its lead paragraph — reads as a
 * description of a musician, singer, rapper or band. Shared with the biography lookup, which must
 * reject a namesake (Aga is also a toad) exactly as an avatar must.
 */
export function readsAsMusician(...texts: (string | undefined)[]): boolean {
  const text = texts
    .filter((part): part is string => Boolean(part))
    .join(' ')
    .toLowerCase()
    .replace(APOSTROPHE, "'")
  return MUSICIAN_HINTS.some((hint) => text.includes(hint))
}

/**
 * Wikipedia's action API, searched in ru → uz → en. Its lead image is a curated, high-resolution
 * portrait, so it is tried before the music databases — but only for a page whose title closely
 * matches the artist *and* whose intro reads as a musician, so a namesake's article is never
 * mistaken for them. Returns the 1000px thumbnail (large enough for the hero and avatars, but far
 * lighter than a multi-megabyte original), or the original image when no thumbnail was generated.
 */
async function fromWikipedia(name: string): Promise<Lookup> {
  let reachable = false
  for (const lang of WIKI_LANGS) {
    const { reachable: ok, data } = await getJson<WikiResponse>(wikiUrl(lang, name))
    if (!ok) continue
    reachable = true
    const pages = Object.values(data?.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    for (const page of pages) {
      if (!page.title || !isVerifiedMatch(name, page.title)) continue
      // Exact title, or a musical intro: a same-named non-musician's article is not our artist.
      if (foldName(name) !== foldName(page.title) && !readsAsMusician(page.extract)) continue
      const url = page.thumbnail?.source ?? page.original?.source
      if (url) return { url: hiResArtwork(url), reachable: true }
    }
  }
  return { url: null, reachable }
}

// --- music databases ----------------------------------------------------------------------------

interface DeezerArtist {
  name?: string
  picture_xl?: string
  picture_big?: string
  picture_medium?: string
  picture?: string
}

/**
 * Deezer's artist search, deliberately strict: only a hit whose name verifies against the query is
 * accepted, so a better-ranked but different artist can never supply the portrait. The largest
 * available square picture among the verified hits wins.
 */
async function fromDeezer(name: string): Promise<Lookup> {
  const { reachable, data } = await getJson<{ data?: DeezerArtist[] }>(deezerUrl(name))
  if (!reachable) return { url: null, reachable: false }
  const match = (data?.data ?? []).find(
    (hit) =>
      hit.name !== undefined &&
      isVerifiedMatch(name, hit.name) &&
      Boolean(hit.picture_xl || hit.picture_big || hit.picture_medium || hit.picture),
  )
  const url = match?.picture_xl || match?.picture_big || match?.picture_medium || match?.picture || null
  return { url: url ? hiResArtwork(url) : null, reachable: true }
}

// A single in-flight lookup per artist, so several components asking at once share one request.
const inFlight = new Map<string, Promise<string | null>>()

/**
 * Look up a verified portrait for `artistName`. Resolves from the cache when possible (a cached miss
 * resolves to `null`), otherwise tries Wikipedia → Deezer. If neither produces a high-confidence
 * match the result is `null` — never a partial match or a stand-in cover. A result is only cached
 * when a provider actually answered, so a temporary outage doesn't poison the cache with a miss.
 */
export function fetchArtistAvatar(artistName: string): Promise<string | null> {
  const id = cacheKey(artistName)
  if (!id) return Promise.resolve(null)

  const cached = readCachedArtistAvatar(artistName)
  if (cached !== undefined) return Promise.resolve(cached)

  const pending = inFlight.get(id)
  if (pending) return pending

  const request = (async () => {
    const wikipedia = await fromWikipedia(artistName)
    if (wikipedia.url) {
      remember(artistName, wikipedia.url)
      return wikipedia.url
    }
    const deezer = await fromDeezer(artistName)
    if (deezer.url) {
      remember(artistName, deezer.url)
      return deezer.url
    }
    if (wikipedia.reachable || deezer.reachable) remember(artistName, null)
    return null
  })().finally(() => inFlight.delete(id))

  inFlight.set(id, request)
  return request
}
