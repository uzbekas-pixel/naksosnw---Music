import { create } from 'zustand'
import { artistKey } from '@/lib/artists'
import { forget, peek, put } from '@/services/onlineCache'

/**
 * Automatic artist portraits from the free, key-less Deezer public API.
 *
 * Manual / shared admin overrides always win (see `useArtistImage` in `hooks/useArtistImage.ts`);
 * this store only fills the gap for artists without a stored photo. Lookups are deterministic:
 * exact/normalized full-name match first, then primary-artist matches with collaboration separators
 * removed (`&`, `x`, `×`, `и`, `feat.`, `ft.`, ...), scored by name similarity and portrait quality.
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
const CACHE_VERSION = 'v2'
const TIMEOUT_MS = 4500
const IMAGE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MATCH_THRESHOLD = 0.82
const STRONG_MATCH = 0.95

interface DeezerArtistHit {
  name?: string
  picture_xl?: string
  picture_big?: string
  picture_medium?: string
}

interface DeezerArtistSearch {
  data?: DeezerArtistHit[]
}

interface ScoredCandidate {
  candidates: string[]
  score: number
  nameScore: number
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
    return Boolean(parsed.hostname) && parsed.pathname.length > 1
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

  const reqPrimaryLoose = looseKey(primaryArtistName(requested))
  const candPrimaryLoose = looseKey(primaryArtistName(candidate))
  if (candPrimaryLoose && (candPrimaryLoose === reqLoose || candPrimaryLoose === reqPrimaryLoose)) return 0.96
  if (reqPrimaryLoose && reqPrimaryLoose === candLoose) return 0.95

  return Math.max(
    diceCoefficient(compactKey(primaryArtistName(requested)), compactKey(primaryArtistName(candidate))),
    diceCoefficient(compactKey(requested), compactKey(candidate)),
  )
}

function isUsableHit(hit: DeezerArtistHit | null | undefined): hit is DeezerArtistHit {
  return Boolean(hit && typeof hit.name === 'string' && hit.name.trim())
}

/** Portrait candidates from largest to smallest, without duplicates or unusable URLs. */
function pickPortraitCandidates(hit: DeezerArtistHit): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const candidate of [hit.picture_xl, hit.picture_big, hit.picture_medium]) {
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
  if (isUsableImageUrl(hit.picture_medium)) return 1
  return 0
}

function scoreHits(hits: DeezerArtistHit[], requested: string): ScoredCandidate | null {
  let best: ScoredCandidate | null = null
  for (const hit of hits) {
    if (!isUsableHit(hit)) continue
    const candidates = pickPortraitCandidates(hit)
    if (candidates.length === 0) continue
    const nameScore = candidateNameScore(requested, hit.name ?? '')
    if (nameScore < MATCH_THRESHOLD) continue
    const score = nameScore + portraitQuality(hit) * 0.01
    if (!best || score > best.score) best = { candidates, score, nameScore }
  }
  return best
}

/** Query variants in priority order: raw full name, primary artist, descriptor-cleaned name. */
function queryVariants(name: string): string[] {
  const raw = tidyCredit(name)
  if (!raw) return []
  const primary = primaryArtistName(raw)
  const clean = stripDescriptors(raw)
  const cleanPrimary = primaryArtistName(clean)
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
    let best: ScoredCandidate | null = null
    for (const query of queryVariants(name)) {
      if (controller.signal.aborted) break
      const hits = (await fetchDeezerHits(query, controller.signal)) ?? (await fetchDeezerHitsJsonp(query, TIMEOUT_MS))
      if (!hits) continue
      const scored = scoreHits(hits, name)
      if (scored && (!best || scored.score > best.score)) best = scored
      // Exact or clear primary-artist match found: no need to try more query variants.
      if (best && best.nameScore >= STRONG_MATCH) break
    }
    return best ? best.candidates : []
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
            console.debug(`[artistImages] no Deezer portrait for "${name}" (key: ${key}); using track artwork / icon fallback`)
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

    // Forget the persisted positive entry, so a broken URL is not loaded again across sessions.
    forget(cacheKey(key))

    set((s) => {
      const rejected = [...new Set([...(s.rejected[key] ?? []), url])]
      const list = s.candidates[key] ?? (s.images[key] ? [s.images[key]] : [])
      const remaining = list.filter((candidate) => !rejected.includes(candidate))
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
