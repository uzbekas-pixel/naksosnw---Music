import { create } from 'zustand'
import { artistKey } from '@/lib/artists'
import { forget, peek, put } from '@/services/onlineCache'
import { scorePortraitImage } from '@/services/portraitQuality'

/**
 * Automatic artist portraits from the free, key-less Deezer public API.
 *
 * Manual / shared admin overrides always win (see `useArtistImage` in `hooks/useArtistImage.ts`);
 * this store only fills the gap for artists without a stored photo. Lookups are deterministic:
 * exact/normalized full-name match first, then primary-artist matches with collaboration separators
 * removed (`&`, `x`, `×`, `и`, `feat.`, `ft.`, ...), scored by name similarity, artist popularity and
 * visual portrait quality (centered subject, calm dark background, readable lower area).
 *
 * Only successful portrait candidates are persisted (in `sessionStorage` through
 * `services/onlineCache`). Empty results, network failures and broken images are never kept as
 * dead ends across sessions. Broken images advance to the next candidate size; when none remains,
 * the components fall back to their generated / initial artwork.
 */

const DEEZER_API = 'https://api.deezer.com'
/**
 * Bumped whenever the stored entry shape or lookup logic changes. Old-version entries (including
 * stale misses / dead URLs cached by earlier builds) are never read again and are dropped on sight.
 */
const CACHE_VERSION = 'v5'
const OLD_CACHE_VERSIONS = ['v4']
const TIMEOUT_MS = 4500
const IMAGE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MATCH_THRESHOLD = 0.86
const STRONG_MATCH = 0.95

interface DeezerArtistHit {
  id?: number
  name?: string
  picture_xl?: string
  picture_big?: string
  picture_medium?: string
  nb_fan?: number
  nb_album?: number
  rank?: number
}

interface DeezerArtistSearch {
  data?: DeezerArtistHit[]
}

interface RankedHit {
  candidates: string[]
  score: number
  nameScore: number
}

interface CandidateEntry {
  url: string
  hitScore: number
}

const inflight = new Map<string, Promise<void>>()

/**
 * Small global queue (max 4 live lookups) so a screen with many artist avatars — such as the Admin
 * Panel artist list — never fires hundreds of Deezer requests at once and trips its rate limit.
 */
const MAX_LIVE_LOOKUPS = 4
let liveLookups = 0
const lookupQueue: (() => void)[] = []

function runLimited<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      liveLookups += 1
      void task()
        .then(resolve, reject)
        .finally(() => {
          liveLookups -= 1
          const next = lookupQueue.shift()
          if (next) next()
        })
    }
    if (liveLookups < MAX_LIVE_LOOKUPS) start()
    else lookupQueue.push(start)
  })
}

function cacheKey(key: string): string {
  return `artist-image:${CACHE_VERSION}:${key}`
}

/** Cache key used by earlier builds (pre-versioning), cleared so old misses cannot linger. */
function legacyCacheKey(key: string): string {
  return `artist-image:${key}`
}

/** Reject empty, non-HTTP or obvious placeholder / blank image URLs. */
function isUsableImageUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const url = value.trim()
  if (!url || url.length < 16) return false
  if (!/^https?:\/\//i.test(url)) return false
  if (/\b(?:blank|placeholder|no[-_]?image|default[-_]?avatar)\b/i.test(url)) return false
  try {
    const parsed = new URL(url)
    if (!parsed.hostname || parsed.pathname.length <= 1) return false
    // Album / single poster art is never an artist portrait: keep only real artist-image paths.
    if (/\/(?:cover|album|single|playlist|mix)\//i.test(parsed.pathname)) return false
    return true
  } catch {
    return false
  }
}

/** Collapse spacing and normalise ampersands before splitting a collaboration credit. */
function tidyCredit(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/＆/g, '&')
    .replace(/\s*&\s*/g, ' & ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Collaboration separators (`&`, `x`, `×`, `и`, `feat.`, `ft.`, `with`, `vs`). */
const COLLAB_SPLIT = /\s+(?:&|x|×|и|feat(?:uring)?\.?|ft\.?|with|vs\.?)\s+/i
const CREDIT_SPLIT = /\s*[,;]\s*|\s+(?:feat(?:uring)?|ft)\.?\s+/i

/** The primary / main artist name before any collaboration or featuring part. */
function primaryArtistName(raw: string): string {
  const tidy = tidyCredit(raw)
  const first = tidy.split(COLLAB_SPLIT)[0] ?? tidy
  return (first.split(CREDIT_SPLIT)[0] ?? first).trim()
}

/**
 * True when a credit names a duo / group (ampersand, "x", "×", "и", comma or semicolon) rather
 * than a solo act with a featuring credit. A group must match as a whole, so one member's solo
 * portrait can never stand in for the group (or the reverse).
 */
function isGroupCredit(raw: string): boolean {
  const tidy = tidyCredit(raw)
  if (!tidy) return false
  return /[,;]/.test(tidy) || /\s(?:&|x|×|и)\s/i.test(tidy)
}

/** Normalised letters/digits only (punctuation and spacing ignored) for similarity checks. */
function looseKey(value: string): string {
  return artistKey(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function compactKey(value: string): string {
  return looseKey(value).replace(/\s+/g, '')
}

/** Remove common channel / uploader descriptors when a raw credit is noisy. */
function stripDescriptors(value: string): string {
  return value
    .replace(/[([][^)\]]*\b(?:official|vevo|topic|channel|records|recordings|audio|video|lyrics?)\b[^)\]]*[)\]]/gi, ' ')
    .replace(/\b(?:official|vevo|topic|channel|records|recordings)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function bigramCounts(value: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (let i = 0; i < value.length - 1; i++) {
    const gram = value.slice(i, i + 2)
    counts.set(gram, (counts.get(gram) ?? 0) + 1)
  }
  return counts
}

/** Sørensen-Dice similarity of two compact names, stable across punctuation/formatting changes. */
function diceCoefficient(a: string, b: string): number {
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
 * Similarity between the requested artist name and one Deezer candidate:
 * exact key / punctuation-folded key, primary-artist matches on either side, then Dice similarity.
 */
function candidateNameScore(requested: string, candidate: string): number {
  const reqKey = artistKey(requested)
  const candKey = artistKey(candidate)
  if (!reqKey || !candKey) return 0
  if (reqKey === candKey) return 1

  const reqLoose = looseKey(requested)
  const candLoose = looseKey(candidate)
  if (reqLoose && reqLoose === candLoose) return 0.99

  const requestedGroup = isGroupCredit(requested)
  const candidateGroup = isGroupCredit(candidate)
  // Only a solo-to-solo / featuring comparison may use the primary-name match. A group on either
  // side must match by its full name, otherwise "Wham" could receive a solo portrait or a duo
  // page could receive one member's photo.
  if (!requestedGroup && !candidateGroup) {
    const reqPrimaryLoose = looseKey(primaryArtistName(requested))
    const candPrimaryLoose = looseKey(primaryArtistName(candidate))
    if (candPrimaryLoose && (candPrimaryLoose === reqLoose || candPrimaryLoose === reqPrimaryLoose)) return 0.96
    if (reqPrimaryLoose && reqPrimaryLoose === candLoose) return 0.95
    return Math.max(
      diceCoefficient(compactKey(primaryArtistName(requested)), compactKey(primaryArtistName(candidate))),
      diceCoefficient(compactKey(requested), compactKey(candidate)),
    )
  }
  return Math.max(
    diceCoefficient(compactKey(requested), compactKey(candidate)),
    diceCoefficient(compactKey(stripDescriptors(requested)), compactKey(stripDescriptors(candidate))),
  )
}

function isUsableHit(hit: DeezerArtistHit | null | undefined): hit is DeezerArtistHit {
  return Boolean(hit && typeof hit.name === 'string' && hit.name.trim())
}

/** Portrait candidates from largest to smallest, without duplicates or unusable URLs. */
function pickPortraitCandidates(hit: DeezerArtistHit): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  // High-resolution portraits only: xl (1000 px) first, big (720 px) as the next step. Medium
  // thumbnails are soft on phones and are skipped in favour of the clean monogram fallback.
  for (const candidate of [hit.picture_xl, hit.picture_big]) {
    if (!isUsableImageUrl(candidate)) continue
    const url = candidate.trim()
    if (seen.has(url)) continue
    seen.add(url)
    out.push(url)
  }
  return out
}

/** Resolution bonus: xl > big > medium, used only to break ties between similar-name candidates. */
function portraitQuality(hit: DeezerArtistHit): number {
  if (isUsableImageUrl(hit.picture_xl)) return 3
  if (isUsableImageUrl(hit.picture_big)) return 2
  return 0
}

/** Popularity bonus: breaks same-name collisions in favour of the known artist. */
function popularityScore(hit: DeezerArtistHit): number {
  const fans = typeof hit.nb_fan === 'number' && Number.isFinite(hit.nb_fan) ? Math.max(0, hit.nb_fan) : 0
  const albums = typeof hit.nb_album === 'number' && Number.isFinite(hit.nb_album) ? Math.max(0, hit.nb_album) : 0
  const rank = typeof hit.rank === 'number' && Number.isFinite(hit.rank) ? Math.max(0, hit.rank) : 0
  const fanScore = Math.min(1, Math.log10(fans + 1) / 6)
  const albumScore = Math.min(1, Math.log10(albums + 1) / 2)
  const rankScore = Math.min(1, rank / 900000)
  return fanScore * 0.6 + albumScore * 0.25 + rankScore * 0.15
}

/**
 * Rank every hit that passes the strict identity gate. The best name match sets the floor: an exact
 * name only competes against other exact hits, a strong match against strong matches, and fuzzy
 * matches are used only when nothing better exists. This prevents a name collision from winning.
 */
function rankHits(hits: DeezerArtistHit[], requested: string): RankedHit[] {
  const shortRequested = compactKey(requested).length <= 4
  const ranked: RankedHit[] = []
  for (const hit of hits) {
    if (!isUsableHit(hit)) continue
    const candidates = pickPortraitCandidates(hit)
    if (candidates.length === 0) continue
    const nameScore = candidateNameScore(requested, hit.name ?? '')
    if (nameScore < MATCH_THRESHOLD) continue
    // Short names are the most common source of a wrong portrait: require a near-exact match.
    if (shortRequested && nameScore < 0.95) continue
    const score = nameScore + popularityScore(hit) * 0.04 + portraitQuality(hit) * 0.01
    ranked.push({ candidates, score, nameScore })
  }
  if (ranked.length === 0) return []
  ranked.sort((a, b) => b.score - a.score || b.candidates.length - a.candidates.length)
  const bestName = ranked[0].nameScore
  const floor = bestName >= 0.99 ? 0.99 : bestName >= STRONG_MATCH ? STRONG_MATCH : MATCH_THRESHOLD
  return ranked.filter((entry) => entry.nameScore >= floor)
}

/** Query variants in priority order: raw full name, primary artist, descriptor-cleaned name. */
function queryVariants(name: string): string[] {
  const raw = tidyCredit(name)
  if (!raw) return []
  // Group / duo names are searched as a whole; only solo acts try their primary-name variant.
  const group = isGroupCredit(raw)
  const primary = group ? raw : primaryArtistName(raw)
  const clean = stripDescriptors(raw)
  const cleanPrimary = group ? clean : primaryArtistName(clean)
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of [raw, primary, clean, cleanPrimary]) {
    const key = artistKey(value)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(value)
  }
  return out.slice(0, 3)
}

/**
 * Same-origin lookup through `/api/artist-image` (Vercel function in production, Vite middleware
 * locally). It avoids the browser CORS block and the JSONP script CSP entirely.
 */
async function fetchSiteHits(query: string, signal: AbortSignal): Promise<DeezerArtistHit[] | null> {
  try {
    const res = await fetch(`/api/artist-image?name=${encodeURIComponent(query)}`, {
      signal,
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return null
    const data = (await res.json()) as { hits?: DeezerArtistHit[] } | null
    return Array.isArray(data?.hits) ? data.hits : null
  } catch {
    return null
  }
}

async function fetchDeezerHits(query: string, signal: AbortSignal): Promise<DeezerArtistHit[] | null> {
  try {
    const res = await fetch(`${DEEZER_API}/search/artist?q=${encodeURIComponent(query)}&limit=10`, {
      signal,
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return null
    const data = (await res.json()) as DeezerArtistSearch | null
    return Array.isArray(data?.data) ? data.data : []
  } catch {
    return null
  }
}

let jsonpSeq = 0

/**
 * JSONP fallback for the Deezer artist search. Deezer's API does not send
 * `Access-Control-Allow-Origin`, so a cross-origin browser `fetch` always rejects; its `output=jsonp`
 * mode loads the same JSON through a `<script>` tag, which CORS does not block.
 */
function fetchDeezerHitsJsonp(query: string, timeoutMs: number): Promise<DeezerArtistHit[] | null> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve(null)
      return
    }
    const callbackName = `__monolithDeezerArtist${++jsonpSeq}`
    const script = document.createElement('script')
    const win = window as unknown as Record<string, unknown>
    let timer = 0
    let done = false
    const finish = (hits: DeezerArtistHit[] | null) => {
      if (done) return
      done = true
      window.clearTimeout(timer)
      script.remove()
      try {
        delete win[callbackName]
      } catch {
        win[callbackName] = undefined
      }
      resolve(hits)
    }
    win[callbackName] = (data: DeezerArtistSearch | null) => {
      finish(Array.isArray(data?.data) ? data.data : [])
    }
    timer = window.setTimeout(() => finish(null), timeoutMs)
    script.onerror = () => finish(null)
    script.async = true
    script.src = `${DEEZER_API}/search/artist?q=${encodeURIComponent(query)}&limit=10&output=jsonp&callback=${callbackName}`
    document.head.appendChild(script)
  })
}

async function fetchArtistPortraitCandidates(name: string): Promise<string[]> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    let bestName = 0
    const byUrl = new Map<string, CandidateEntry>()
    for (const query of queryVariants(name)) {
      if (controller.signal.aborted) break
      const hits =
        (await fetchSiteHits(query, controller.signal)) ??
        (await fetchDeezerHits(query, controller.signal)) ??
        (await fetchDeezerHitsJsonp(query, TIMEOUT_MS))
      if (!hits) continue
      const ranked = rankHits(hits, name)
      for (const hit of ranked) {
        if (hit.nameScore > bestName) bestName = hit.nameScore
        hit.candidates.forEach((url, index) => {
          // Prefer the larger size first when two URLs belong to the same hit.
          const hitScore = hit.score - index * 0.003
          const existing = byUrl.get(url)
          if (!existing || hitScore > existing.hitScore) byUrl.set(url, { url, hitScore })
        })
      }
      // Exact or clear primary-artist match found: no need to try more query variants.
      if (bestName >= STRONG_MATCH) break
    }
    if (byUrl.size === 0) return []

    const initial = [...byUrl.values()].sort((a, b) => b.hitScore - a.hitScore)
    // Analyse a small set of the best candidates: cheap on phones, enough to skip a crowd shot.
    const mobile = typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
    const probeLimit = mobile ? 3 : 5
    const shortlist = initial.slice(0, probeLimit)
    const analyzed = await Promise.all(
      shortlist.map(async (entry) => {
        const quality = await scorePortraitImage(entry.url).catch(() => ({
          score: 0.4,
          reject: false,
          readable: false,
        }))
        return { ...entry, quality }
      }),
    )
    return analyzed
      .filter((entry) => !entry.quality.reject)
      .map((entry) => ({
        url: entry.url,
        score: Math.min(1, entry.hitScore) * 0.55 + entry.quality.score * 0.45,
      }))
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.url)
  } finally {
    window.clearTimeout(timer)
  }
}

/** Read both the current `{ candidates }` shape and older cached URL strings / empty entries. */
function readCachedCandidates(value: unknown): string[] {
  if (typeof value === 'string') return isUsableImageUrl(value) ? [value.trim()] : []
  if (Array.isArray(value)) {
    return value.filter(isUsableImageUrl).map((url) => url.trim())
  }
  if (value && typeof value === 'object') {
    const nested = (value as { candidates?: unknown }).candidates
    if (Array.isArray(nested)) {
      return nested.filter(isUsableImageUrl).map((url) => url.trim())
    }
  }
  return []
}

interface ArtistImagesState {
  /** key -> currently displayed automatic portrait URL (only present after a successful lookup). */
  images: Record<string, string>
  /** key -> ordered fallback candidates (xl, big, medium) for the resolved artist. */
  candidates: Record<string, string[]>
  /** Broken URLs rejected in this session, so a retry does not pick the same dead image again. */
  rejected: Record<string, string[]>
  /** Look up one artist's portrait once (cached, deduplicated, never throws). */
  request: (name: string) => void
  /** Drop a broken automatic image and advance to the next candidate. */
  reject: (name: string, url: string) => void
}

export const useArtistImages = create<ArtistImagesState>((set, get) => ({
  images: {},
  candidates: {},
  rejected: {},

  request: (name) => {
    const key = artistKey(name)
    if (!key || inflight.has(key) || get().images[key]) return

    // Drop any pre-version entry so an old empty / failed miss cannot linger in this tab.
    forget(legacyCacheKey(key))
    for (const old of OLD_CACHE_VERSIONS) forget(`artist-image:${old}:${key}`)

    const rejected = new Set(get().rejected[key] ?? [])
    const cached = peek<unknown>(cacheKey(key), IMAGE_CACHE_TTL_MS)
    const cachedList = readCachedCandidates(cached?.value).filter((url) => !rejected.has(url))
    if (cachedList.length > 0) {
      set((s) => ({
        images: { ...s.images, [key]: cachedList[0] },
        candidates: { ...s.candidates, [key]: cachedList },
      }))
      if (cached && !cached.stale) return
    } else if (cached) {
      // Stale empty / unusable entry: remove it instead of letting it block a fresh lookup.
      forget(cacheKey(key))
    }

    const task = runLimited(() => fetchArtistPortraitCandidates(name))
      .then((list) => {
        const rejectedNow = new Set(get().rejected[key] ?? [])
        const usable = list.filter((url) => !rejectedNow.has(url))
        // Never persist a miss or failure: a later visit may succeed.
        if (usable.length === 0) {
          if (import.meta.env.DEV) {
            console.debug(`[artistImages] no suitable portrait for "${name}" (key: ${key}); using monogram fallback`)
          }
          return
        }
        put(cacheKey(key), { candidates: usable })
        set((s) => ({
          images: { ...s.images, [key]: usable[0] },
          candidates: { ...s.candidates, [key]: usable },
        }))
      })
      .catch(() => undefined)
      .finally(() => {
        inflight.delete(key)
      })
    inflight.set(key, task)
  },

  reject: (name, url) => {
    const key = artistKey(name)
    if (!key || !url) return
    const current = get().images[key]
    const known = get().candidates[key] ?? []
    if (current !== url && !known.includes(url)) return

    const rejected = [...new Set([...(get().rejected[key] ?? []), url])]
    const list = known.length > 0 ? known : current ? [current] : []
    const remaining = list.filter((candidate) => !rejected.includes(candidate))
    // Persist only the still-usable candidates; never keep the broken URL as a hit.
    if (remaining.length > 0) put(cacheKey(key), { candidates: remaining })
    else forget(cacheKey(key))

    set((s) => {
      const images = { ...s.images }
      if (remaining.length > 0) images[key] = remaining[0]
      else delete images[key]
      return {
        images,
        candidates: { ...s.candidates, [key]: remaining },
        rejected: { ...s.rejected, [key]: rejected },
      }
    })
  },
}))
