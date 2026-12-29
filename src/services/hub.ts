import type { Track } from '@/data/types'
import { searchHubChecked } from '@/services/discovery'
import { groupHubCards, type HubCard, type HubItem, type HubKind } from '@/services/hubSeries'
import { peek, put } from '@/services/onlineCache'
import { useLibrary } from '@/store/library'
import { useOnlineTracks } from '@/store/onlineTracks'
import type { Language } from '@/store/settings'

export type { HubCard, HubItem, HubKind, HubPart, HubSeries } from '@/services/hubSeries'

/** Active Hub tab: one kind, or `all` for a merged view. */
export type HubTab = 'all' | HubKind

export const HUB_KINDS: HubKind[] = ['podcasts', 'audiobooks', 'cartoons']

export interface HubOutcome {
  items: HubItem[]
  /** Unified cards: one series card per multi-part show, single cards for the rest. */
  cards: HubCard[]
  /** True when no online or local items could be produced (outage / offline with no saved items). */
  failed: boolean
  /** True when items came from the local library / saved tracks as an offline or outage fallback. */
  localFallback: boolean
  /** True when the browser reports it is offline. */
  offline: boolean
}

export interface HubSearchRequest {
  query: string
  tab: HubTab
  language: Language
  /** Per-kind result cap (default 12; a text search asks for more to collect all episodes). */
  limit?: number
  signal?: AbortSignal
}

/** Category hints double as the curated default catalog queries, in the listener's language. */
const QUERIES: Record<Language, Record<HubKind, string>> = {
  en: { podcasts: 'podcast episode', audiobooks: 'audiobook chapter', cartoons: 'cartoon songs' },
  uz: { podcasts: 'podkast', audiobooks: 'audiokitob', cartoons: "multfilm qo'shiqlari" },
  ru: { podcasts: 'подкаст выпуск', audiobooks: 'аудиокнига глава', cartoons: 'песни из мультфильмов' },
}

/** Cached provider results stay fresh for five minutes (sessionStorage via onlineCache). */
const HUB_TTL_MS = 5 * 60 * 1000
const DEFAULT_LIMIT = 12
/** A typed search asks for more rows per kind so a multi-part show brings all its episodes. */
const QUERY_LIMIT = 20

const KIND_PATTERNS: Record<HubKind, RegExp> = {
  podcasts: /(podcast|podkast|подкаст|episode|выпуск|ep\.?\s*\d|radio show|talk show)/i,
  audiobooks: /(audiobook|audio book|аудиокниг|аудиокнига|chapter|глава|книга|\bbook\b)/i,
  cartoons:
    /(cartoon|multfilm|multik|мультфильм|мультик|мультсериал|animation|animated|disney|pixar|soundtrack|саундтрек|песн[яи] из|fiksiki|фиксик)/i,
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

function cacheKey(language: Language, kind: HubKind, query: string): string {
  return `hub:${language}:${kind}:${query.trim().toLowerCase()}`
}

/** Append the category hint unless the query already asks for that kind. */
function scopedQuery(query: string, kind: HubKind, language: Language): string {
  const hint = QUERIES[language][kind]
  const lower = query.toLowerCase()
  const hintWords = hint.toLowerCase().split(/\s+/).filter((word) => word.length > 2)
  if (hintWords.some((word) => lower.includes(word))) return query
  return `${query} ${hint}`.trim()
}

function mergeTracks(lists: Track[][], limit: number): Track[] {
  const seen = new Set<string>()
  const out: Track[] = []
  for (const list of lists) {
    for (const track of list) {
      if (!track || seen.has(track.id)) continue
      seen.add(track.id)
      out.push(track)
      if (out.length >= limit) return out
    }
  }
  return out
}

/**
 * One kind for one query: fresh cache first, then the scoped provider query (e.g. `query podcast
 * episode`). When a specific query is too narrow for the scoped query, the plain query is tried
 * too so broad and multi-part matches still appear. Failed requests are never cached.
 */
async function fetchKind(
  kind: HubKind,
  query: string,
  language: Language,
  limit: number,
  signal?: AbortSignal,
): Promise<{ tracks: Track[]; failed: boolean }> {
  const key = cacheKey(language, kind, query)
  const hit = peek<Track[]>(key, HUB_TTL_MS)
  if (hit && !hit.stale) return { tracks: hit.value, failed: false }
  const scoped = query ? scopedQuery(query, kind, language) : QUERIES[language][kind]
  const primary = await searchHubChecked(scoped, limit, signal)
  if (signal?.aborted) return { tracks: hit?.value ?? [], failed: false }
  let tracks = primary.tracks
  let failed = primary.failed
  // A typed query may span several episodes with different wording, so widen to the plain query
  // unless the scoped query already returned a healthy batch.
  if (query && tracks.length < 4) {
    const broad = await searchHubChecked(query, limit, signal)
    if (signal?.aborted) return { tracks: hit?.value ?? [], failed: false }
    if (broad.tracks.length > 0) {
      tracks = mergeTracks([tracks, broad.tracks], limit)
      failed = false
    } else if (!failed) {
      failed = broad.failed
    }
  }
  if (tracks.length > 0) put(key, tracks)
  // Stale-while-revalidate: a failed refresh keeps the last good cached pool instead of blanking.
  if (tracks.length === 0 && hit?.value.length) return { tracks: hit.value, failed: false }
  return { tracks, failed }
}

/** Local library + saved online tracks, deduplicated and safe to play. */
function localPool(): Track[] {
  const seen = new Set<string>()
  const out: Track[] = []
  const add = (track: Track) => {
    if (!track || typeof track.id !== 'string' || !track.id || seen.has(track.id)) return
    if (typeof track.title !== 'string' || !track.title.trim()) return
    if (typeof track.src !== 'string' || !track.src) return
    if (/^(blob:|javascript:)/i.test(track.src)) return
    seen.add(track.id)
    out.push(track)
  }
  for (const track of useLibrary.getState().tracks) add(track)
  for (const track of useOnlineTracks.getState().tracks) add(track)
  return out
}

function classifyTrack(track: Track): HubKind | null {
  const hay = `${track.title} ${track.artist}`
  for (const kind of HUB_KINDS) {
    if (KIND_PATTERNS[kind].test(hay)) return kind
  }
  return null
}

/**
 * Saved / local items matching the query (and the active tab). With no query, only tracks whose
 * metadata clearly looks like a podcast, audiobook or cartoon are shown, so the offline list stays
 * on-topic.
 */
function localFallback(tab: HubTab, query: string, limit: number): HubItem[] {
  const lower = query.trim().toLowerCase()
  const out: HubItem[] = []
  const seen = new Set<string>()
  for (const track of localPool()) {
    const hay = `${track.title} ${track.artist}`.toLowerCase()
    if (lower && !hay.includes(lower)) continue
    const classified = classifyTrack(track)
    if (!classified) {
      // Unknown kind: only use it for an explicit query inside a specific tab.
      if (!lower || tab === 'all') continue
    }
    const kind = classified ?? (tab === 'all' ? 'podcasts' : tab)
    if (tab !== 'all' && kind !== tab) continue
    if (seen.has(track.id)) continue
    seen.add(track.id)
    out.push({ track, kind })
    if (out.length >= limit) break
  }
  return out
}

/** Round-robin merge so the All tab shows a mix of kinds instead of a long block of one kind. */
function interleave(groups: HubItem[][], cap: number): HubItem[] {
  const out: HubItem[] = []
  const seen = new Set<string>()
  const max = Math.max(0, ...groups.map((group) => group.length))
  for (let i = 0; i < max; i += 1) {
    for (const group of groups) {
      const item = group[i]
      if (!item || seen.has(item.track.id)) continue
      seen.add(item.track.id)
      out.push(item)
      if (out.length >= cap) return out
    }
  }
  return out
}

function makeOutcome(
  items: HubItem[],
  flags: { failed: boolean; localFallback: boolean; offline: boolean },
): HubOutcome {
  return { items, cards: groupHubCards(items), ...flags }
}

/**
 * Search the Hub for one tab (All, Podcasts, Audiobooks, Cartoon Songs) and query. With no query
 * the curated per-language catalog queries load. Every kind query is category-scoped, results are
 * cached for instant repeats, stale requests are dropped through `signal`, and when the device is
 * offline or the providers fail the local library / saved tracks are used as a graceful fallback.
 * Matching multi-part shows are grouped into unified series cards (`cards`).
 */
export async function searchHub(request: HubSearchRequest): Promise<HubOutcome> {
  const { query, tab, language, signal } = request
  const trimmed = query.trim()
  const limit = trimmed ? Math.max(request.limit ?? DEFAULT_LIMIT, QUERY_LIMIT) : (request.limit ?? DEFAULT_LIMIT)
  const kinds = tab === 'all' ? HUB_KINDS : [tab]
  const offline = isOffline()

  if (offline) {
    const local = localFallback(tab, trimmed, limit)
    return makeOutcome(local, { failed: local.length === 0, localFallback: local.length > 0, offline: true })
  }

  const settled = await Promise.all(
    kinds.map(async (kind) => {
      const result = await fetchKind(kind, trimmed, language, limit, signal)
      return { kind, ...result }
    }),
  )
  if (signal?.aborted) return { items: [], cards: [], failed: false, localFallback: false, offline: false }

  const anyFailed = settled.some((group) => group.failed)
  const groups = settled.map((group) => group.tracks.map((track) => ({ track, kind: group.kind })))
  const onlineItems = interleave(groups, limit * kinds.length)

  if (onlineItems.length === 0) {
    const local = localFallback(tab, trimmed, limit)
    if (local.length > 0) return makeOutcome(local, { failed: false, localFallback: true, offline: false })
    return makeOutcome([], { failed: true, localFallback: false, offline: false })
  }

  // A partial provider failure: append matching local items so the list stays useful.
  if (anyFailed) {
    const local = localFallback(tab, trimmed, limit)
    if (local.length > 0) {
      const seen = new Set(onlineItems.map((item) => item.track.id))
      for (const item of local) {
        if (seen.has(item.track.id)) continue
        seen.add(item.track.id)
        onlineItems.push(item)
      }
      return makeOutcome(onlineItems, { failed: false, localFallback: true, offline: false })
    }
  }

  return makeOutcome(onlineItems, { failed: false, localFallback: false, offline: false })
}
