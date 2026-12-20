/**
 * Track discovery from public, key-less APIs. Four providers cooperate:
 *
 *  - Audius     — full-length streams, tried first for name / artist search.
 *  - Deezer / iTunes — the 30-second preview CDNs, the free fallback tier (and the startup chart).
 *    iTunes widens the regional net, surfacing Uzbek / Russian releases Deezer's search misses.
 *  - Invidious / Piped — resolve a YouTube video id to a full-length audio stream, so pasted
 *    `youtube.com` / `youtu.be` links play directly in the audio engine.
 *
 * Full-length providers are always preferred over Deezer previews: whenever a name search yields
 * streamable Audius tracks the user hears the whole song, and only when that fails do the
 * 30-second Deezer previews stand in. The previews have one deliberate exception — the "30s Hits"
 * home mix (`searchPreviews`) queues them on purpose, marked `isShortPreview`, for instant snippets;
 * a preview reached any other way (`resolveFullLength`) is upgraded to the full-length stream first.
 *
 * Every provider answers with `Access-Control-Allow-Origin: *` on its JSON API, and the stream
 * URLs we keep are likewise CORS-enabled, so these tracks are marked `online`: the engine fetches
 * them in CORS mode and the shared Web Audio graph stays usable (see `audio/graph.ts`).
 *
 * Artwork is deliberately never the provider's remote thumbnail. Every discovered / imported track
 * is given the built-in generated cover (`defaultCover`) instead, so a card cannot 403, letterbox a
 * cropped 16:9 YouTube frame, or depend on an external host — the same clean cover renders for
 * YouTube, Deezer and Audius alike (see `services/defaultCovers.ts`).
 */

import type { Track } from '@/data/types'
import { defaultCover } from '@/services/defaultCovers'
import { peek, put } from '@/services/onlineCache'
import {
  cleanTrackMetadata,
  hasDerivativeEdit,
  isGenericTrackTitle,
  isSameTrack,
} from '@/services/trackMetadata'
import {
  isYouTubeUrl,
  parseTrackTitle,
  rankEntries,
  VIDEO_ID,
  youtubePlaylistId,
  youtubeSearchQuery,
  youtubeVideoId,
  type YouTubeEntry,
} from '@/services/youtubeFilter'

const DEEZER_API = 'https://api.deezer.com'
/** iTunes Search is the second canonical oracle — it knows many regional releases Deezer's chart misses. */
const ITUNES_API = 'https://itunes.apple.com'
/** Audius discovery-node gateway: answers with the pool of hosts to talk to. */
const AUDIUS_GATEWAY = 'https://api.audius.co'
const AUDIUS_APP = 'Monolith'
/**
 * Public instances. Rather than walking them in order — where one dead host adds its whole timeout
 * to every lookup — the healthy ones are queried *in parallel* and the first usable answer wins (see
 * `firstSuccess`). Invidious is preferred for YouTube links because its `local=true` stream URLs are
 * proxied through the instance itself (CORS-enabled, full-length); Piped's `/streams/{id}` is the
 * documented fallback.
 */
const INVIDIOUS_INSTANCES = [
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://yewtu.be',
]
const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.private.coffee',
]
const TIMEOUT_MS = 8000
/** A single mirror may take this long before the race drops it, so no one host can stall a lookup. */
const MIRROR_TIMEOUT_MS = 2800
/** The local yt-dlp backend is slower than the JSON APIs, so it gets a longer budget. */
const BACKEND_TIMEOUT_MS = 20_000
/** Local audio backend (Vite middleware): same-origin, non-expiring stream URLs. See `server/musicApi.ts`. */
export const API_BASE = '/api/music'
/** How many tracks a chart or search pull returns by default. */
const PAGE_LIMIT = 25
/** Rows requested from each artist-focused query when widening a profile lookup. */
const ARTIST_QUERY_LIMIT = 30
/** Deduplicated songs an artist profile returns at most (three widened queries). */
const ARTIST_PAGE_LIMIT = 80
/** When a provider is unreachable it is skipped for this long instead of stalling every search. */
const PROVIDER_COOLDOWN_MS = 60_000
/** Online search/artist/discovery results are cached this long before a background revalidation. */
const SEARCH_TTL_MS = 12 * 60 * 1000
/**
 * How long the Deezer / iTunes catalog oracles get before a search proceeds without them. They run in
 * parallel with the provider chain, so a slow catalogue must never hold up an answer the providers
 * have already produced — past this deadline the search continues on whatever it has.
 */
const CATALOG_TIMEOUT_MS = 3000
/**
 * How long the local extractor gets on its own before the public YouTube providers are started in
 * parallel. A fast backend still wins outright; a slow one can no longer stall the answer.
 */
const BACKEND_HEAD_START_MS = 1200
/** Extra budget for the "canonical song" promotion lookup, counted from the start of the search. */
const PROMOTE_TIMEOUT_MS = 5000

/** A `yt-<videoId>` track id: a YouTube track whose stream is re-resolved right before playback. */
const YT_TRACK_ID = /^yt-([\w-]{11})$/

/**
 * Every discovered track passes through here before it reaches the UI or the queue: the title and
 * artist are run through the central `cleanTrackMetadata` sanitiser, and pure compilation / SEO
 * spam — a row whose cleaned title is empty or reads like "Romantic Uzbek Pop Hit" — is dropped.
 * `null` means the row was not worth keeping.
 */
function sanitizeTrack(track: Track | null): Track | null {
  if (!track) return null
  const { title, artist } = cleanTrackMetadata(track.title, track.artist)
  if (!title || isGenericTrackTitle(title)) return null
  return { ...track, title, artist: artist || track.artist }
}

/** The video id behind a `yt-<id>` track id, or null for the other providers. */
export function youtubeIdOf(trackId: string): string | null {
  const match = YT_TRACK_ID.exec(trackId)
  return match ? match[1] : null
}

/**
 * A Deezer (`dz-…`) or iTunes (`it-…`) row: its `src` is that provider's 30-second `previewUrl`,
 * not a full song. Used to tell a preview apart from a full-length Audius / YouTube / backend stream
 * (see `resolveFullLength`, and the preview/full-length split in `store/player.ts`).
 */
const PREVIEW_ID = /^(?:dz|it)-/

/** True when a track's stream is a 30-second preview (Deezer / iTunes) rather than a full song. */
export function isPreviewTrack(track: Track): boolean {
  return PREVIEW_ID.test(track.id)
}

/** The local backend's stable stream route; the canonical placeholder for every YouTube track. */
function backendStreamUrl(videoId: string): string {
  return `${API_BASE}/stream?id=${videoId}`
}

let backendUp: boolean | null = null
let backendCheckedAt = 0
/** A failed probe is retried after this cooldown, so a transient startup failure never sticks. */
const BACKEND_RECHECK_MS = 60_000

/**
 * Whether the `/api/music` backend answers. A success is cached for the session; a failed probe is
 * retried after a short cooldown. Two deployments satisfy it:
 * the Vite middleware on `npm run dev` / `npm run preview` (`server/musicApi.ts`), and the Vercel
 * Serverless Functions under `api/music/` in production. When it does answer, every YouTube search,
 * stream and link import is routed through it — same-origin, CORS-free, backed by public
 * instances server-side. When it does not (a purely static deploy), the direct browser provider
 * chain below takes over.
 */
export async function backendAvailable(): Promise<boolean> {
  const now = Date.now()
  if (backendUp === true) return true
  if (backendUp === false && now - backendCheckedAt < BACKEND_RECHECK_MS) return false
  backendCheckedAt = now
  const data = await getJson<{ ok?: boolean }>(`${API_BASE}/health`, 4000)
  backendUp = data?.ok === true
  return backendUp
}

/**
 * Recently resolved stream URLs. Prefetch fills this while the previous track is still playing, so
 * an auto-advance in the background (where fresh network lookups can be throttled or slow) swaps
 * to the already-resolved URL immediately instead of repeating the whole provider race. Entries are
 * short-lived because public Invidious / Piped URLs can expire; an excluded URL is never reused.
 */
const STREAM_CACHE_TTL_MS = 8 * 60 * 1000
const streamCache = new Map<string, { url: string; at: number }>()

function cachedStream(videoId: string, exclude: ReadonlySet<string>): string | null {
  const hit = streamCache.get(videoId)
  if (!hit) return null
  if (Date.now() - hit.at > STREAM_CACHE_TTL_MS) {
    streamCache.delete(videoId)
    return null
  }
  return exclude.has(hit.url) ? null : hit.url
}

function rememberStream(videoId: string, url: string): void {
  streamCache.set(videoId, { url, at: Date.now() })
  if (streamCache.size > 80) {
    const oldest = [...streamCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, streamCache.size - 80)
    for (const [key] of oldest) streamCache.delete(key)
  }
}

/**
 * A directly playable audio URL for a YouTube video: the backend proxy when it is available
 * (same-origin, never expires — the Vite middleware locally or the Vercel function in production),
 * otherwise a public Invidious / Piped stream. Resolved right before playback so a track saved in a
 * previous session still plays once its URL has expired.
 *
 * `exclude` holds URLs already tried for this track: each call races the backend proxy and the
 * public Invidious / Piped instances and returns the first URL *not* in the set, so the player can
 * advance to another instance when a resolved URL later 403s or has expired.
 */
export async function resolveStreamSrc(
  videoId: string,
  exclude: ReadonlySet<string> = new Set(),
  signal?: AbortSignal,
): Promise<string | null> {
  const cached = cachedStream(videoId, exclude)
  if (cached) return cached
  if (await backendAvailable()) {
    const url = backendStreamUrl(videoId)
    if (!exclude.has(url)) {
      rememberStream(videoId, url)
      return url
    }
  }
  // The Invidious and Piped families race side by side: whichever returns a usable, not-yet-tried
  // URL first wins, instead of paying Invidious's full timeout before Piped is even asked.
  const [invidious, piped] = await Promise.all([
    invidiousResolve(videoId, exclude, signal),
    pipedResolve(videoId, exclude, signal),
  ])
  const url = invidious?.url ?? piped?.url ?? null
  if (url) rememberStream(videoId, url)
  return url
}

/** A resolved full-length stream: its playable URL, and the YouTube video id when one backs it. */
export interface FullLengthStream {
  url: string
  /**
   * Set when `url` came from a YouTube resolve, so the player can retry another Invidious / Piped
   * instance when this one 403s or expires (the track's own `dz-…` / `it-…` id carries no video id).
   */
  videoId?: string
}

/**
 * Resolve the *full-length* stream behind a 30-second preview row. The row is looked up again by its
 * clean `"artist - title"` — `searchOnline` runs that through the backend / YouTube / Audius
 * full-length providers and only falls back to preview catalogues when nothing else answers — and the
 * first non-preview result that is the same song wins. A YouTube hit is resolved to a concrete stream
 * URL (`resolveStreamSrc`); an Audius hit is played from its own stable stream endpoint. Returns null
 * when no full-length source exists, so the caller can fall back to the instant preview.
 */
const FULL_LENGTH_CACHE_TTL_MS = 8 * 60 * 1000
const FULL_LENGTH_MISS_TTL_MS = 2 * 60 * 1000
const fullLengthCache = new Map<string, { value: FullLengthStream | null; at: number }>()

export async function resolveFullLength(
  track: Track,
  signal?: AbortSignal,
  force = false,
): Promise<FullLengthStream | null> {
  const cached = fullLengthCache.get(track.id)
  if (cached && !force) {
    const maxAge = cached.value ? FULL_LENGTH_CACHE_TTL_MS : FULL_LENGTH_MISS_TTL_MS
    if (Date.now() - cached.at <= maxAge) return cached.value
    fullLengthCache.delete(track.id)
  } else if (force) {
    fullLengthCache.delete(track.id)
  }
  const { title, artist } = cleanTrackMetadata(track.title, track.artist)
  const targetDuration = track.duration && track.duration > 0 ? track.duration : 0
  const results = await searchOnline(`${artist} - ${title}`, PAGE_LIMIT, signal, targetDuration)
  const candidates = results.filter((row) => !isPreviewTrack(row) && sameSong(row, { artist, title }))
  const gap = (row: Track) => {
    if (targetDuration <= 0) return 0
    return row.duration && row.duration > 0 ? Math.abs(row.duration - targetDuration) : Number.POSITIVE_INFINITY
  }
  // Results are ranked studio-audio first. Keep that order whenever a candidate's length is close to
  // the known track, so a slightly closer music video / clip cannot jump over a clean studio source.
  const match =
    targetDuration > 0
      ? (candidates.find((row) => gap(row) <= 5) ?? candidates[0])
      : candidates[0]
  if (!match) {
    fullLengthCache.set(track.id, { value: null, at: Date.now() })
    return null
  }
  const videoId = youtubeIdOf(match.id)
  let result: FullLengthStream | null = null
  if (videoId) {
    const url = await resolveStreamSrc(videoId, undefined, signal)
    result = url ? { url, videoId } : null
  } else {
    result = match.src ? { url: match.src } : null
  }
  fullLengthCache.set(track.id, { value: result, at: Date.now() })
  if (fullLengthCache.size > 80) {
    const oldest = [...fullLengthCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, fullLengthCache.size - 80)
    for (const [key] of oldest) fullLengthCache.delete(key)
  }
  return result
}

/** What a resolved import produced: a label to report back and the tracks to add. */
export interface ImportResult {
  name: string
  tracks: Track[]
}

/**
 * GET + parse, with a hard timeout. Any failure — offline, CORS, an error payload — resolves null.
 * An optional `signal` lets a caller cancel the request too: aborting it (a superseded search, a
 * losing race) resolves null immediately instead of waiting out the timeout.
 */
async function getJson<T>(url: string, timeoutMs = TIMEOUT_MS, signal?: AbortSignal): Promise<T | null> {
  if (signal?.aborted) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const data = (await res.json()) as (T & { error?: unknown }) | null
    // These APIs signal "not found" with HTTP 200 and an `error` body rather than a 4xx status.
    if (!data || typeof data !== 'object' || 'error' in data) return null
    return data
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * The mirror that answered last, per family. A host that answered once is usually still the fast
 * one, so it is moved to the front of the race (and a sequential fallback) on the next request.
 */
let invidiousPreferred: string | null = null
let pipedPreferred: string | null = null

/** Instance list with the last known-good host first, so a healthy mirror is biased to the front. */
function prefer(hosts: readonly string[], preferred: string | null): string[] {
  if (!preferred || !hosts.includes(preferred)) return [...hosts]
  return [preferred, ...hosts.filter((host) => host !== preferred)]
}

/**
 * Race every host in parallel and resolve with the first one that returns a usable result, aborting
 * the losers so a slow or dead mirror never delays the answer. `run` returns null for "this host had
 * nothing", which rejects its attempt so the race keeps waiting for a better one. Returns null when
 * every host fails or its `MIRROR_TIMEOUT_MS` budget elapses.
 */
async function firstSuccess<T>(
  hosts: readonly string[],
  run: (host: string, signal: AbortSignal) => Promise<T | null>,
  signal?: AbortSignal,
): Promise<{ host: string; value: T } | null> {
  if (hosts.length === 0 || signal?.aborted) return null
  const controllers = hosts.map(() => new AbortController())
  const timers = controllers.map((controller) => setTimeout(() => controller.abort(), MIRROR_TIMEOUT_MS))
  const onOuterAbort = () => controllers.forEach((controller) => controller.abort())
  signal?.addEventListener('abort', onOuterAbort)
  try {
    return await Promise.any(
      hosts.map(async (host, i) => {
        const value = await run(host, controllers[i].signal)
        if (value === null) throw new Error('no result')
        return { host, value }
      }),
    )
  } catch {
    return null
  } finally {
    for (const timer of timers) clearTimeout(timer)
    for (const controller of controllers) controller.abort()
    signal?.removeEventListener('abort', onOuterAbort)
  }
}

/**
 * Resolve with `promise`'s value, or with `fallback` once `ms` elapses — whichever comes first. Lets a
 * best-effort lookup (the search oracles) race a short deadline without ever being able to stall the
 * caller, which proceeds on its own results the moment the deadline passes.
 */
function withDeadline<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), Math.max(0, ms))
    const settle = (value: T) => {
      clearTimeout(timer)
      resolve(value)
    }
    promise.then(settle, () => settle(fallback))
  })
}

/**
 * Resolve with the first promise that yields a non-empty list. An empty answer rejects its attempt,
 * so a fast "nothing found" never shadows a slower provider that does have results. Returns [] when
 * every provider is empty or fails.
 */
async function firstNonEmpty<T>(promises: Array<Promise<T[]>>): Promise<T[]> {
  if (promises.length === 0) return []
  try {
    return await Promise.any(
      promises.map((promise) =>
        promise.then((tracks) => {
          if (tracks.length === 0) throw new Error('empty')
          return tracks
        }),
      ),
    )
  } catch {
    return []
  }
}

/* ------------------------------------ Deezer (chart + previews) --------------------------------- */

interface DeezerArtist {
  name?: string
}

interface DeezerAlbum {
  title?: string
  cover_big?: string
  cover_medium?: string
}

interface DeezerTrack {
  id?: number
  title?: string
  /** Full song length in seconds (Deezer reports the track's real duration, not the preview's). */
  duration?: number
  preview?: string
  artist?: DeezerArtist
  album?: DeezerAlbum
}

interface DeezerTrackList {
  data?: DeezerTrack[]
}

interface DeezerPlaylist {
  title?: string
  tracks?: DeezerTrackList
}

interface DeezerAlbumDetail extends DeezerTrackList {
  title?: string
  artist?: DeezerArtist
}

/* --------------------------------------- iTunes (oracle) --------------------------------------- */

interface ItunesTrack {
  trackId?: number
  artistName?: string
  trackName?: string
  previewUrl?: string
  trackTimeMillis?: number
}

interface ItunesResponse {
  results?: ItunesTrack[]
}

/**
 * An iTunes hit -> our `Track`. iTunes attaches a 30-second `previewUrl` (HTTPS m4a) to every song, so
 * its catalogue is playable directly, not merely an oracle — and it carries many Uzbek / Russian
 * releases Deezer's search never surfaces, which is the regional gap it fills. A row without a secure
 * preview is dropped, since a cleartext URL would be blocked as mixed content.
 */
function itunesToTrack(hit: ItunesTrack): Track | null {
  if (!hit.trackId || !hit.trackName || !hit.previewUrl?.startsWith('https://')) return null
  const id = `it-${hit.trackId}`
  return sanitizeTrack({
    id,
    title: hit.trackName,
    artist: hit.artistName ?? 'Unknown artist',
    src: hit.previewUrl,
    artwork: defaultCover(id),
    duration: hit.trackTimeMillis && hit.trackTimeMillis > 0 ? Math.round(hit.trackTimeMillis / 1000) : undefined,
    online: true,
  })
}

/** Free-text search of the iTunes preview catalogue — the second, regional half of the preview tier. */
async function itunesSearch(query: string, limit: number, signal?: AbortSignal): Promise<Track[]> {
  const url = `${ITUNES_API}/search?term=${encodeURIComponent(query)}&entity=song&limit=${limit}`
  const data = await getJson<ItunesResponse>(url, TIMEOUT_MS, signal)
  const out: Track[] = []
  for (const hit of data?.results ?? []) {
    const track = itunesToTrack(hit)
    if (track) out.push(track)
  }
  return out
}

/** Deezer track -> our `Track`. Tracks without a preview can never be played, so they are dropped. */
function toTrack(dz: DeezerTrack): Track | null {
  if (!dz.id || !dz.title || !dz.preview) return null
  const id = `dz-${dz.id}`
  return sanitizeTrack({
    id,
    title: dz.title,
    artist: dz.artist?.name ?? 'Unknown artist',
    src: dz.preview,
    artwork: defaultCover(id),
    // Deezer reports the *full* song length, not the 30-second preview's. Keeping it lets the
    // lrclib.net lookup match on the real duration (and a preview offset be measured against it),
    // instead of the 0 that would otherwise leave the lyrics query unanchored.
    duration: dz.duration && dz.duration > 0 ? dz.duration : undefined,
    online: true,
  })
}

function mapAll(list: DeezerTrack[] | undefined): Track[] {
  const out: Track[] = []
  for (const dz of list ?? []) {
    const track = toTrack(dz)
    if (track) out.push(track)
  }
  return out
}

/** Free-text track search against Deezer's 30-second preview catalogue. */
export async function searchTracks(query: string, limit = PAGE_LIMIT, signal?: AbortSignal): Promise<Track[]> {
  const data = await getJson<DeezerTrackList>(
    `${DEEZER_API}/search?q=${encodeURIComponent(query)}&limit=${limit}`,
    TIMEOUT_MS,
    signal,
  )
  return mapAll(data?.data)
}

/**
 * Popular 30-second previews from Deezer and iTunes, for the dedicated "30s Hits" mix. Unlike
 * `searchOnline` — which always prefers a full-length provider and only uses previews as a last
 * resort — this deliberately returns the preview catalogue, so the mix plays instant snippets. Every
 * row is marked `isShortPreview` so the player streams its `previewUrl` directly and moves straight on
 * to the next hit. Results are de-duplicated by song, Deezer first.
 */
/** Preview pools change slowly; a short cache keeps repeated "30s Hits" opens instant. */
const PREVIEW_TTL_MS = 8 * 60 * 1000

function previewCacheKey(query: string, limit: number): string {
  return `preview:${limit}:${query.trim().toLowerCase()}`
}

export async function searchPreviews(query: string, limit = PAGE_LIMIT, signal?: AbortSignal): Promise<Track[]> {
  const key = previewCacheKey(query, limit)
  const hit = peek<Track[]>(key, PREVIEW_TTL_MS)
  if (hit && !hit.stale) return hit.value

  const load = async (requestSignal?: AbortSignal): Promise<Track[]> => {
    const [deezer, itunes] = await Promise.all([
      searchTracks(query, limit, requestSignal),
      itunesSearch(query, limit, requestSignal),
    ])
    const out: Track[] = []
    for (const track of [...deezer, ...itunes]) {
      const marked: Track = { ...track, isShortPreview: true }
      if (out.some((kept) => isSameTrack(kept, marked))) continue
      out.push(marked)
      if (out.length >= limit) break
    }
    return out
  }

  // Stale-while-revalidate for non-cancellable callers: paint the cached pool at once and refresh.
  if (hit && !signal) {
    void load()
      .then((tracks) => {
        if (tracks.length > 0) put(key, tracks)
      })
      .catch(() => undefined)
    return hit.value
  }

  const tracks = await load(signal)
  if (tracks.length > 0) put(key, tracks)
  return tracks
}

/* ------------------------------------ Audius (full-length search) ------------------------------- */

interface AudiusUser {
  name?: string
  handle?: string
}

interface AudiusTrack {
  id?: string
  title?: string
  duration?: number
  is_streamable?: boolean
  is_delete?: boolean
  user?: AudiusUser
  artwork?: Record<string, string> | null
}

interface AudiusSearchResponse {
  data?: AudiusTrack[]
}

let audiusHost: string | null = null
let audiusDownUntil = 0

/** Resolve (and cache) the Audius discovery host the gateway hands out. */
async function audiusOrigin(signal?: AbortSignal): Promise<string | null> {
  if (audiusHost) return audiusHost
  if (Date.now() < audiusDownUntil) return null
  const data = await getJson<{ data?: string[] }>(AUDIUS_GATEWAY, TIMEOUT_MS, signal)
  const host = data?.data?.find((h) => typeof h === 'string' && h.startsWith('https://'))
  if (!host) {
    audiusDownUntil = Date.now() + PROVIDER_COOLDOWN_MS
    return null
  }
  audiusHost = host.replace(/\/$/, '')
  return audiusHost
}

function audiusToTrack(host: string, tr: AudiusTrack): Track | null {
  if (!tr.id || !tr.title || tr.is_delete || tr.is_streamable === false) return null
  const id = `au-${tr.id}`
  return sanitizeTrack({
    id,
    title: tr.title,
    artist: tr.user?.name ?? tr.user?.handle ?? 'Unknown artist',
    // The stream endpoint redirects to the content node; the audio element follows it for us.
    src: `${host}/v1/tracks/${tr.id}/stream?app_name=${AUDIUS_APP}`,
    artwork: defaultCover(id),
    duration: tr.duration && tr.duration > 0 ? tr.duration : undefined,
    online: true,
  })
}

/** Full-length Audius tracks. Returns [] (and backs off for a while) when the provider is down. */
async function audiusSearch(query: string, limit: number, signal?: AbortSignal): Promise<Track[]> {
  const host = await audiusOrigin(signal)
  if (!host) return []
  const url = `${host}/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=${AUDIUS_APP}&limit=${limit}`
  const data = await getJson<AudiusSearchResponse>(url, TIMEOUT_MS, signal)
  if (!data?.data) {
    audiusHost = null
    audiusDownUntil = Date.now() + PROVIDER_COOLDOWN_MS
    return []
  }
  return data.data.map((tr) => audiusToTrack(host, tr)).filter((t): t is Track => t !== null)
}

/* ---------------------------------- YouTube (local yt-dlp backend) ------------------------------ */

/** A track as returned by the local backend. */
interface BackendTrack {
  videoId?: string
  title?: string
  artist?: string
  duration?: number
  thumbnail?: string
}

/**
 * Backend track -> our `Track`. The `src` points at the local proxy, so it is same-origin and never
 * expires — unlike an Invidious / Piped URL, which has to be re-resolved after a short while.
 */
function backendToTrack(track: BackendTrack): Track | null {
  if (!track.videoId || !track.title) return null
  const id = `yt-${track.videoId}`
  return sanitizeTrack({
    id,
    title: track.title,
    artist: track.artist || 'YouTube',
    src: `${API_BASE}/stream?id=${track.videoId}`,
    artwork: defaultCover(id),
    duration: track.duration && track.duration > 0 ? track.duration : undefined,
    online: true,
  })
}

/** YouTube search through the local backend. `null` means the backend is unavailable. */
async function backendSearch(
  query: string,
  limit: number,
  signal?: AbortSignal,
  targetDuration = 0,
): Promise<Track[] | null> {
  const params = new URLSearchParams({ q: query, limit: String(limit) })
  if (targetDuration > 0) params.set('duration', String(Math.round(targetDuration)))
  const data = await getJson<{ tracks?: BackendTrack[] }>(
    `${API_BASE}/search?${params}`,
    BACKEND_TIMEOUT_MS,
    signal,
  )
  if (!Array.isArray(data?.tracks)) return null
  return data.tracks.map(backendToTrack).filter((t): t is Track => t !== null)
}

/** Metadata for one video id from the local backend. `null` when the backend is unavailable. */
async function backendVideo(id: string): Promise<Track | null> {
  const data = await getJson<BackendTrack>(`${API_BASE}/video?id=${id}`, BACKEND_TIMEOUT_MS)
  return data ? backendToTrack(data) : null
}

/** One row as returned by `/api/music/resolve`. */
interface ResolvedApiTrack {
  id?: string
  title?: string
  artist?: string
  src?: string
  artwork?: string
  duration?: number
}

/** A resolved row -> our `Track`; null when a required field is missing. */
function resolvedToTrack(row: ResolvedApiTrack): Track | null {
  if (!row.id || !row.title || !row.src) return null
  return sanitizeTrack({
    id: row.id,
    title: row.title,
    artist: row.artist || 'YouTube',
    src: row.src,
    artwork: defaultCover(row.id),
    duration: typeof row.duration === 'number' && row.duration > 0 ? Math.round(row.duration) : undefined,
    online: true,
  })
}

/**
 * The `/api/music/resolve` backend route: the production (Vercel) path for a pasted YouTube link.
 * The server resolves it against public instances with no browser CORS block. Returns null when the
 * backend is absent or resolved nothing, so the caller keeps its client-side chain.
 */
async function backendResolve(input: string): Promise<ImportResult | null> {
  const data = await getJson<{ name?: string; tracks?: ResolvedApiTrack[] }>(
    `${API_BASE}/resolve?q=${encodeURIComponent(input)}`,
    BACKEND_TIMEOUT_MS,
  )
  const tracks = (data?.tracks ?? []).map(resolvedToTrack).filter((item): item is Track => item !== null)
  if (tracks.length === 0) return null
  return { name: data?.name || input, tracks }
}

/* ------------------------------------ YouTube (Piped / Invidious) ------------------------------- */

interface InvidiousThumbnail {
  url?: string
  width?: number
}

interface InvidiousFormat {
  url?: string
  type?: string
  bitrate?: string
}

interface InvidiousVideo {
  title?: string
  author?: string
  videoThumbnails?: InvidiousThumbnail[]
  adaptiveFormats?: InvidiousFormat[]
}

interface PipedStream {
  url?: string
  bitrate?: number
  mimeType?: string
}

interface PipedStreams {
  title?: string
  uploader?: string
  thumbnailUrl?: string
  audioStreams?: PipedStream[]
}

/**
 * Only a real http(s) resource can be handed to the audio element — a missing, relative or
 * `data:`/`blob:`-less URL would fail to load and be skipped. Guards the stream URLs we resolve.
 */
function isStreamUrl(url: string | undefined): url is string {
  if (!url) return false
  try {
    const { protocol, hostname } = new URL(url)
    return (protocol === 'https:' || protocol === 'http:') && hostname.length > 0
  } catch {
    return false
  }
}

/** Largest thumbnail available, or undefined when the provider returned none. */
function pickThumbnail(thumbs: InvidiousThumbnail[] | undefined): string | undefined {
  let best: InvidiousThumbnail | undefined
  for (const thumb of thumbs ?? []) {
    if (!thumb.url) continue
    if (!best || (thumb.width ?? 0) > (best.width ?? 0)) best = thumb
  }
  return best?.url
}

/** Strip codec parameters: `audio/mp4; codecs="…"` -> `audio/mp4`. */
function baseMime(mime: string | undefined): string {
  return (mime ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
}

/**
 * Codec preference for browser playback. `audio/mp4` (m4a/AAC) decodes on every browser, whereas
 * `webm`/`opus` fails on iOS, Safari and most Android WebViews with "Source not found or not
 * supported" — so a decodable m4a must always beat a higher-bitrate Opus stream.
 */
function codecPreference(mime: string | undefined): number {
  const base = baseMime(mime)
  if (base.includes('mp4') || base.includes('m4a') || base.includes('aac')) return 2
  if (base.includes('mpeg') || base.includes('mp3')) return 1
  return 0
}

/**
 * Audio-only format with a usable URL: the most compatible codec wins, then the highest bitrate.
 * Returns undefined when none qualify.
 */
function bestAudio<T extends { url?: string }>(
  formats: T[],
  mime: (f: T) => string | undefined,
  bitrate: (f: T) => number,
): T | undefined {
  let best: T | undefined
  for (const format of formats) {
    if (!isStreamUrl(format.url)) continue
    if (!best) {
      best = format
      continue
    }
    const preference = codecPreference(mime(format)) - codecPreference(mime(best))
    if (preference > 0 || (preference === 0 && bitrate(format) > bitrate(best))) best = format
  }
  return best
}

/** A resolved public YouTube stream plus the metadata the instances happen to hand back. */
interface ResolvedStream {
  url: string
  title?: string
  artist?: string
  thumbnail?: string
}

/**
 * Best audio-only stream URL for a video, raced across the Invidious instances: the first host that
 * answers with a URL not already in `exclude` wins and is remembered as the preferred mirror.
 */
async function invidiousResolve(
  id: string,
  exclude: ReadonlySet<string> = new Set(),
  signal?: AbortSignal,
): Promise<ResolvedStream | null> {
  const winner = await firstSuccess(
    prefer(INVIDIOUS_INSTANCES, invidiousPreferred),
    async (host, attempt) => {
      const data = await getJson<InvidiousVideo>(`${host}/api/v1/videos/${id}?local=true`, MIRROR_TIMEOUT_MS, attempt)
      const audio = (data?.adaptiveFormats ?? []).filter((f) => (f.type ?? '').startsWith('audio'))
      const best = bestAudio(audio, (f) => f.type, (f) => Number(f.bitrate ?? 0))
      if (!best?.url || exclude.has(best.url)) return null
      return {
        url: best.url,
        title: data?.title,
        artist: data?.author,
        thumbnail: pickThumbnail(data?.videoThumbnails),
      }
    },
    signal,
  )
  if (winner) invidiousPreferred = winner.host
  return winner?.value ?? null
}

/** The Piped equivalent of `invidiousResolve`; its instances race in the same way. */
async function pipedResolve(
  id: string,
  exclude: ReadonlySet<string> = new Set(),
  signal?: AbortSignal,
): Promise<ResolvedStream | null> {
  const winner = await firstSuccess(
    prefer(PIPED_INSTANCES, pipedPreferred),
    async (host, attempt) => {
      const data = await getJson<PipedStreams>(`${host}/streams/${id}`, MIRROR_TIMEOUT_MS, attempt)
      const audio = (data?.audioStreams ?? []).filter((s) => (s.mimeType ?? '').startsWith('audio'))
      const best = bestAudio(audio, (s) => s.mimeType, (s) => s.bitrate ?? 0)
      if (!best?.url || exclude.has(best.url)) return null
      return { url: best.url, title: data?.title, artist: data?.uploader, thumbnail: data?.thumbnailUrl }
    },
    signal,
  )
  if (winner) pipedPreferred = winner.host
  return winner?.value ?? null
}

function youtubeTrack(id: string, stream: ResolvedStream): Track | null {
  const trackId = `yt-${id}`
  return sanitizeTrack({
    id: trackId,
    title: stream.title ?? 'YouTube',
    artist: stream.artist ?? 'YouTube',
    src: stream.url,
    artwork: defaultCover(trackId),
    online: true,
  })
}

async function invidiousTrack(id: string): Promise<Track | null> {
  const stream = await invidiousResolve(id)
  return stream ? youtubeTrack(id, stream) : null
}

async function pipedTrack(id: string): Promise<Track | null> {
  const stream = await pipedResolve(id)
  return stream ? youtubeTrack(id, stream) : null
}

/* --------------------------- YouTube (public Invidious / Piped search) -------------------------- */

interface InvidiousSearchItem {
  videoId?: string
  title?: string
  author?: string
  lengthSeconds?: number
  videoThumbnails?: InvidiousThumbnail[]
  liveNow?: boolean
  viewCount?: number
}

interface PipedSearchItem {
  url?: string
  title?: string
  uploaderName?: string
  duration?: number
  thumbnail?: string
  views?: number
}

interface PipedSearchResponse {
  items?: PipedSearchItem[]
}

interface InvidiousPlaylist {
  title?: string
  videos?: InvidiousSearchItem[]
}

interface PipedPlaylist {
  name?: string
  relatedStreams?: PipedSearchItem[]
}

/** An Invidious search / playlist item -> the shared entry shape. */
function invidiousItemToEntry(item: InvidiousSearchItem): YouTubeEntry {
  return {
    videoId: item.videoId,
    title: item.title,
    duration: item.lengthSeconds,
    channel: item.author,
    thumbnails: item.videoThumbnails,
    liveStatus: item.liveNow ? 'live' : undefined,
    viewCount: item.viewCount,
  }
}

/**
 * Relevance-ranked video search, raced across the Invidious instances for the shared filter.
 * Invidious returns roughly 20 rows per page, so more than one page is fetched in parallel when the
 * requested pool needs continuation (widened artist / mix searches). Pages are merged without
 * duplicate video ids and keep provider order.
 */
async function invidiousSearch(query: string, limit: number, signal?: AbortSignal): Promise<YouTubeEntry[]> {
  const ask = Math.min(limit * 3, 100)
  const pages = Math.min(Math.max(Math.ceil(ask / 20), 1), 3)
  const winner = await firstSuccess(
    prefer(INVIDIOUS_INSTANCES, invidiousPreferred),
    async (host, attempt) => {
      const data = await Promise.all(
        Array.from({ length: pages }, (_, index) =>
          getJson<InvidiousSearchItem[]>(
            `${host}/api/v1/search?q=${encodeURIComponent(query)}&type=video&sort_by=relevance&page=${index + 1}`,
            MIRROR_TIMEOUT_MS,
            attempt,
          ),
        ),
      )
      if (!Array.isArray(data[0])) return null
      const seen = new Set<string>()
      const entries: YouTubeEntry[] = []
      for (const page of data) {
        if (!Array.isArray(page)) continue
        for (const item of page) {
          const entry = invidiousItemToEntry(item)
          if (!entry.videoId || seen.has(entry.videoId)) continue
          seen.add(entry.videoId)
          entries.push(entry)
        }
      }
      return entries.length > 0 ? entries.slice(0, ask) : null
    },
    signal,
  )
  if (winner) invidiousPreferred = winner.host
  return winner?.value ?? []
}

/** A Piped item (`/search` or `/playlists`) -> the shared entry shape; null when it has no video id. */
function pipedItemToEntry(item: PipedSearchItem): YouTubeEntry | null {
  const videoId = item.url ? /[?&]v=([\w-]{11})/.exec(item.url)?.[1] : undefined
  if (!videoId) return null
  return {
    videoId,
    title: item.title,
    duration: item.duration,
    channel: item.uploaderName,
    thumbnails: item.thumbnail ? [{ url: item.thumbnail }] : undefined,
    viewCount: item.views,
  }
}

/** The Piped equivalent of `invidiousSearch`; its items carry `/watch?v=<id>` links. */
async function pipedSearch(query: string, limit: number, signal?: AbortSignal): Promise<YouTubeEntry[]> {
  const ask = Math.min(limit * 3, 100)
  const path = `/search?q=${encodeURIComponent(query)}&filter=videos`
  const winner = await firstSuccess(
    prefer(PIPED_INSTANCES, pipedPreferred),
    async (host, attempt) => {
      const data = await getJson<PipedSearchResponse>(`${host}${path}`, MIRROR_TIMEOUT_MS, attempt)
      const items = data?.items
      if (!Array.isArray(items)) return null
      const entries = items.slice(0, ask).map(pipedItemToEntry).filter((e): e is YouTubeEntry => e !== null)
      return entries.length > 0 ? entries : null
    },
    signal,
  )
  if (winner) pipedPreferred = winner.host
  return winner?.value ?? []
}

/** A filtered YouTube entry -> our `Track`; the `src` is re-resolved at play time (see `resolveStreamSrc`). */
function youtubeEntryToTrack(entry: YouTubeEntry): Track | null {
  const id = entry.videoId
  if (!id || !VIDEO_ID.test(id) || !entry.title) return null
  const trackId = `yt-${id}`
  const { title, artist } = parseTrackTitle(entry.title, entry.channel)
  return sanitizeTrack({
    id: trackId,
    title,
    artist,
    // A canonical placeholder: the real URL (backend proxy or a fresh public stream) is resolved
    // right before playback, so the stored one never has to stay valid across sessions.
    src: backendStreamUrl(id),
    artwork: defaultCover(trackId),
    duration: typeof entry.duration === 'number' && entry.duration > 0 ? Math.round(entry.duration) : undefined,
    online: true,
  })
}

/**
 * YouTube search through the public Invidious / Piped APIs — the path a static deploy (Vercel) uses,
 * where the local yt-dlp backend is absent. Results run through the exact same relevance filter a
 * local backend search does, so "konsta" resolves to the same Uzbek artist tracks in both places.
 */
async function youtubeSearch(
  query: string,
  limit: number,
  signal?: AbortSignal,
  targetDuration = 0,
): Promise<Track[]> {
  // Invidious and Piped run side by side: whichever family answers with usable rows first wins, so
  // a slow Invidious race never adds its whole timeout before Piped is even asked.
  const entries = await firstNonEmpty([invidiousSearch(query, limit, signal), pipedSearch(query, limit, signal)])
  const ranked = rankEntries(entries, query, limit, targetDuration)
  return ranked.map(youtubeEntryToTrack).filter((t): t is Track => t !== null)
}

/**
 * A YouTube playlist link -> its videos as playable tracks. The public Invidious playlist endpoint
 * is tried first (it hands back the video list directly), then Piped. Used when a pasted link has a
 * `list=` id but no single video id, so a playlist import no longer fails outright.
 */
async function youtubePlaylistTracks(listId: string): Promise<ImportResult | null> {
  for (const host of INVIDIOUS_INSTANCES) {
    const data = await getJson<InvidiousPlaylist>(`${host}/api/v1/playlists/${listId}`)
    const videos = data?.videos
    if (!Array.isArray(videos) || videos.length === 0) continue
    const tracks = videos.map(invidiousItemToEntry).map(youtubeEntryToTrack).filter((t): t is Track => t !== null)
    if (tracks.length > 0) return { name: data?.title ?? 'YouTube playlist', tracks }
  }
  for (const host of PIPED_INSTANCES) {
    const data = await getJson<PipedPlaylist>(`${host}/playlists/${listId}`)
    const streams = data?.relatedStreams
    if (!Array.isArray(streams) || streams.length === 0) continue
    const tracks = streams
      .map(pipedItemToEntry)
      .filter((e): e is YouTubeEntry => e !== null)
      .map(youtubeEntryToTrack)
      .filter((t): t is Track => t !== null)
    if (tracks.length > 0) return { name: data?.name ?? 'YouTube playlist', tracks }
  }
  return null
}

/** Re-exported for `store/search.ts`; the parser now lives in the shared `youtubeFilter` module. */
export { youtubeVideoId }

/** Resolve a YouTube link to a single, full-length, playable track. */
export async function resolveYouTube(input: string): Promise<ImportResult | null> {
  const id = youtubeVideoId(input)
  if (!id) return null
  // Local backend first (reliable, non-expiring); the public instances are the last resort.
  const track = (await backendVideo(id)) ?? (await invidiousTrack(id)) ?? (await pipedTrack(id))
  return track ? { name: track.title, tracks: [track] } : null
}

/* ------------------------------------ Public search / import ------------------------------------ */

/**
 * Name / artist search. The local yt-dlp backend is tried first — it matches everything YouTube
 * has, including Uzbek and Russian uploads the metadata APIs miss. When it is absent (a static
 * build such as Vercel) the public Invidious / Piped search takes its place, running the *same*
 * relevance filter, so the result set does not change between `localhost` and production. Only when
 * no YouTube provider answers do we fall back to Audius, then Deezer previews.
 *
 * Deezer and iTunes are queried in parallel purely as "what song did the user mean" oracles: their
 * top hits name the canonical artist + title, which is promoted to #1 so the answer to "training
 * season" is Dua Lipa's original rather than a remix, cover or two-hour podcast that merely matches
 * the words. iTunes is asked alongside Deezer because it knows many regional releases (Uzbek,
 * Russian, …) that Deezer's chart never surfaces.
 *
 * Every result is cached (`services/onlineCache`) for `SEARCH_TTL_MS`, so a repeated query — the
 * search bar, a revisited artist page, a re-clicked discovery wave — resolves at 0 ms; a stale entry
 * still resolves immediately to the caller while this function refreshes it for next time.
 */
/** Options for {@link searchOnline}. */
export interface SearchOptions {
  /**
   * Skip the Deezer / iTunes "canonical song" oracle wait (and its extra promotion lookup). Used by
   * discovery mixes so a tap starts playback from the provider pool without waiting on catalogues.
   */
  skipOracles?: boolean
}

export async function searchOnline(
  query: string,
  limit = PAGE_LIMIT,
  signal?: AbortSignal,
  targetDuration = 0,
  options: SearchOptions = {},
): Promise<Track[]> {
  const key = searchCacheKey(query, limit, targetDuration)
  const hit = peek<Track[]>(key, SEARCH_TTL_MS)
  // A fresh entry is served straight from cache — the 0 ms path a repeated query or a revisited
  // artist takes.
  if (hit && !hit.stale) return hit.value

  // A cancellable caller (the search bar as the user types) gets its own request, so aborting it can
  // never tear down a shared one; the fire-and-forget callers (discovery waves, artist pages) dedupe
  // so two components asking for the same query at once issue a single network round-trip.
  // Never overwrite a non-empty cached answer with an empty result (a failed or aborted request);
  // a genuinely empty query may still be cached so it is not re-asked on every keystroke.
  const cacheResult = (tracks: Track[]): void => {
    if (tracks.length > 0 || !hit?.value.length) put(key, tracks)
  }

  if (!signal) {
    let refresh = inflightSearches.get(key)
    if (!refresh) {
      refresh = runSearch(query, limit, undefined, targetDuration, options)
        .then((tracks) => {
          cacheResult(tracks)
          return tracks
        })
        .catch(() => hit?.value ?? [])
        .finally(() => {
          inflightSearches.delete(key)
        })
      inflightSearches.set(key, refresh)
    }
    // Stale-while-revalidate: paint the stale pool at 0 ms and let the refresh land for next time,
    // instead of blocking playback/UI on the network for a pool we already have.
    if (hit) {
      void refresh
      return hit.value
    }
    return refresh
  }

  const request = runSearch(query, limit, signal, targetDuration, options).then((tracks) => {
    // A superseded request (the user typed on) must not cache its partial or empty answer.
    if (signal.aborted) return hit?.value ?? []
    cacheResult(tracks)
    return tracks
  })
  // The network failed while a stale value existed: keep showing it rather than blanking the list.
  return request.catch(() => hit?.value ?? [])
}

/** In-flight searches by cache key, so two callers asking the same thing share one request. */
const inflightSearches = new Map<string, Promise<Track[]>>()

/** The cache key for a free-text lookup; size and target duration keep variants apart. */
function searchCacheKey(query: string, limit: number, targetDuration = 0): string {
  const durationPart = targetDuration > 0 ? `:${Math.round(targetDuration)}` : ''
  return `search:${limit}${durationPart}:${query.trim().toLowerCase()}`
}

/**
 * The cached result for a query, or null on a miss — including a *stale* one, so a caller can paint
 * it at 0 ms and let `searchOnline` revalidate in the background.
 */
export function peekOnlineSearch(query: string, limit = PAGE_LIMIT, targetDuration = 0): Track[] | null {
  return peek<Track[]>(searchCacheKey(query, limit, targetDuration), SEARCH_TTL_MS)?.value ?? null
}

/** The widened queries an artist profile runs: the name itself plus clean-audio and catalogue terms. */
function artistQueries(name: string): string[] {
  // Clean-audio results come first so their studio uploads win the cross-query duplicate merge.
  return [`${name} official audio`, name, `${name} songs`]
}

/** Cache key for a widened artist-profile lookup. */
function artistCacheKey(name: string, limit: number): string {
  return `artist:${limit}:${name.trim().toLowerCase()}`
}

/**
 * Widened artist catalogue lookup. A single YouTube search for an artist name only returns its top
 * relevance page, so a profile with many albums/singles loses most of its songs. This runs the
 * artist name plus clean-audio / song-catalogue queries in parallel through the shared provider
 * chain, merges them in order, and removes duplicates by id and canonical song identity. Results
 * are cached like `searchOnline`, and a revisited profile paints from the cache at 0 ms.
 */
export async function searchArtistOnline(artistName: string, signal?: AbortSignal): Promise<Track[]> {
  const name = artistName.trim()
  if (!name) return []
  const limit = ARTIST_PAGE_LIMIT
  const key = artistCacheKey(name, limit)
  const hit = peek<Track[]>(key, SEARCH_TTL_MS)
  if (hit && !hit.stale) return hit.value
  if (!signal) {
    const shared = inflightSearches.get(key)
    if (shared) return shared
  }

  const merged = Promise.all(
    artistQueries(name).map((query) => providerTracks(query, ARTIST_QUERY_LIMIT, signal)),
  ).then((groups) => {
    const out: Track[] = []
    const seenIds = new Set<string>()
    for (const group of groups) {
      for (const track of group) {
        if (seenIds.has(track.id)) continue
        if (out.some((kept) => isSameTrack(kept, track))) continue
        seenIds.add(track.id)
        out.push(track)
        if (out.length >= limit) break
      }
      if (out.length >= limit) break
    }
    return normalizeResults(out, limit, name)
  })

  let request = merged.then((tracks) => {
    put(key, tracks)
    return tracks
  })
  if (!signal) {
    request = request.finally(() => {
      inflightSearches.delete(key)
    })
    inflightSearches.set(key, request)
  }
  return request.catch(() => hit?.value ?? [])
}

/** The cached widened artist lookup, or null on a miss (including a stale entry). */
export function peekArtistOnline(artistName: string): Track[] | null {
  const name = artistName.trim()
  if (!name) return null
  return peek<Track[]>(artistCacheKey(name, ARTIST_PAGE_LIMIT), SEARCH_TTL_MS)?.value ?? null
}

/**
 * The provider chain behind any search: local backend first, then public YouTube, Audius, and the
 * preview catalogues. Returns the raw provider rows before oracle promotion / normalisation, so an
 * artist lookup can run several queries through the same chain without paying for oracles per query.
 */
async function providerTracks(
  query: string,
  limit: number,
  signal?: AbortSignal,
  targetDuration = 0,
): Promise<Track[]> {
  if (signal?.aborted) return []
  // Only ask the local extractor when its health probe says it is there: a static deploy otherwise
  // waits out the whole backend timeout on every single search.
  if (await backendAvailable()) {
    const fromBackend = backendSearch(query, limit, signal, targetDuration)
    // Short head start for the local extractor; when it is slow, the public providers start in
    // parallel and the first non-empty answer wins, so one slow provider cannot stall the search.
    const quick = await withDeadline(fromBackend, BACKEND_HEAD_START_MS, null as Track[] | null)
    if (quick && quick.length > 0) return quick
    const raced = await firstNonEmpty([
      withDeadline(fromBackend, BACKEND_TIMEOUT_MS - BACKEND_HEAD_START_MS, null as Track[] | null).then(
        (tracks) => tracks ?? [],
      ),
      youtubeSearch(query, limit, signal, targetDuration),
    ])
    if (raced.length > 0) return raced
  } else {
    const youtube = await youtubeSearch(query, limit, signal, targetDuration)
    if (youtube.length > 0) return youtube
  }
  const audius = await audiusSearch(query, limit, signal)
  if (audius.length > 0) return audius
  // The two free preview catalogues, cast against the widest regional net: iTunes surfaces many
  // Uzbek / Russian releases Deezer's search misses, and `normalizeResults` folds any overlap.
  const [deezer, itunes] = await Promise.all([
    searchTracks(query, limit, signal),
    itunesSearch(query, limit, signal),
  ])
  return [...deezer, ...itunes]
}

/** The actual search pipeline behind the cache: provider fallbacks, oracle promotion, normalisation. */
async function runSearch(
  query: string,
  limit: number,
  signal?: AbortSignal,
  targetDuration = 0,
  options: SearchOptions = {},
): Promise<Track[]> {
  if (signal?.aborted) return []
  // Discovery mixes skip the catalogues: their provider pool is already relevance-ranked, and
  // waiting on the oracle deadline or a promotion lookup delays playback start for no gain.
  if (options.skipOracles) {
    const tracks = await providerTracks(query, limit, signal, targetDuration)
    return normalizeResults(tracks, limit, query)
  }
  // The Deezer / iTunes catalogues run in parallel with the provider chain as the "what song did the
  // user mean" oracles, but on a short, cancellable deadline: a slow catalogue must never hold up an
  // answer the providers have already produced (see `withDeadline`).
  const startedAt = Date.now()
  const catalog = new AbortController()
  const onAbort = () => catalog.abort()
  signal?.addEventListener('abort', onAbort)
  const oracles = Promise.all([deezerTopMatch(query, catalog.signal), itunesMatches(query, catalog.signal)])
  try {
    const tracks = await providerTracks(query, limit, signal, targetDuration)
    // The oracle budget counts from the start of the search, not from when the provider chain
    // happened to finish, so slow catalogues get only whatever time is left.
    const [deezer, itunes] = await withDeadline(
      oracles,
      CATALOG_TIMEOUT_MS - (Date.now() - startedAt),
      [null, []] as [{ artist: string; title: string } | null, { artist: string; title: string }[]],
    )
    const canonical = pickCanonical([deezer, ...itunes], tracks)
    const ranked = canonical
      ? await withDeadline(
          promoteCanonical(tracks, canonical, limit, signal),
          PROMOTE_TIMEOUT_MS - (Date.now() - startedAt),
          tracks,
        )
      : tracks
    return normalizeResults(ranked, limit, query)
  } finally {
    catalog.abort()
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * The last pass every search result runs through before it is returned: clean each track's
 * metadata, drop the rows the sanitiser leaves empty or generic, and de-duplicate by the canonical
 * `normalizeArtist(artist)::normalizeCoreTitle(title)` key (durations within ~10s count as the same
 * recording) so the same song cannot appear twice under two noisy uploads. A derivative edit is only
 * kept distinct when the query explicitly asked for one ("… remix"), never to shadow the original.
 */
function normalizeResults(tracks: Track[], limit: number, query: string): Track[] {
  const keepDerivative = hasDerivativeEdit(query)
  const out: Track[] = []
  for (const track of tracks) {
    const clean = sanitizeTrack(track)
    if (!clean) continue
    if (out.some((kept) => isSameTrack(kept, clean, keepDerivative))) continue
    out.push(clean)
    if (out.length >= limit) break
  }
  return out
}

/** The canonical "Artist" + "Title" a free-text search most likely means, from Deezer's top hit. */
async function deezerTopMatch(query: string, signal?: AbortSignal): Promise<{ artist: string; title: string } | null> {
  const data = await getJson<DeezerTrackList>(
    `${DEEZER_API}/search?q=${encodeURIComponent(query)}&limit=1`,
    TIMEOUT_MS,
    signal,
  )
  const dz = data?.data?.[0]
  if (!dz?.title || !dz.artist?.name) return null
  return { artist: dz.artist.name, title: dz.title }
}

/** Canonical candidates from iTunes Search — up to three hits, best first. */
async function itunesMatches(query: string, signal?: AbortSignal): Promise<{ artist: string; title: string }[]> {
  const url = `${ITUNES_API}/search?term=${encodeURIComponent(query)}&entity=song&limit=3`
  const data = await getJson<ItunesResponse>(url, TIMEOUT_MS, signal)
  return (data?.results ?? [])
    .filter((hit) => Boolean(hit.artistName && hit.trackName))
    .map((hit) => ({ artist: hit.artistName as string, title: hit.trackName as string }))
}

/**
 * Pick the canonical song to promote. The first oracle hit a provider result actually contains wins,
 * so the promotion only ever lifts a track the user can really play; when no hit lines up, the best
 * oracle suggestion (Deezer, then iTunes) is used to re-resolve the original by name.
 */
function pickCanonical(
  candidates: Array<{ artist: string; title: string } | null>,
  tracks: Track[],
): { artist: string; title: string } | null {
  const hits = candidates.filter((c): c is { artist: string; title: string } => c !== null)
  return hits.find((candidate) => tracks.some((track) => sameSong(track, candidate))) ?? hits[0] ?? null
}

/** Loose "is this the same song?" test: title and artist must line up once punctuation is ignored. */
function sameSong(track: Track, canonical: { artist: string; title: string }): boolean {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  const title = norm(track.title)
  const artist = norm(track.artist)
  const wantTitle = norm(canonical.title)
  const wantArtist = norm(canonical.artist)
  if (!title || !artist || !wantTitle || !wantArtist) return false
  const titleMatches = title.includes(wantTitle) || wantTitle.includes(title)
  const artistMatches = artist.includes(wantArtist) || wantArtist.includes(artist)
  return titleMatches && artistMatches
}

/**
 * Put the canonical song first. If it is already among the results it is moved to the top; if the
 * provider missed it (a remix-heavy result set, say), it is re-resolved by "artist title" against
 * the backend — or the public YouTube search when the backend is absent — so the user still gets a
 * playable original at #1.
 */
async function promoteCanonical(
  tracks: Track[],
  canonical: { artist: string; title: string },
  limit: number,
  signal?: AbortSignal,
): Promise<Track[]> {
  const index = tracks.findIndex((track) => sameSong(track, canonical))
  if (index >= 0) {
    const [match] = tracks.splice(index, 1)
    return [match, ...tracks].slice(0, limit)
  }

  const term = `${canonical.artist} ${canonical.title}`
  let extra = await backendSearch(term, 5, signal)
  if (!extra || extra.length === 0) extra = await youtubeSearch(term, 5, signal)
  const top = extra.find((track) => sameSong(track, canonical)) ?? extra[0]
  if (!top) return tracks
  return [top, ...tracks.filter((track) => track.id !== top.id)].slice(0, limit)
}

async function playlistTracks(id: string): Promise<ImportResult | null> {
  const data = await getJson<DeezerPlaylist>(`${DEEZER_API}/playlist/${id}`)
  if (!data) return null
  return { name: data.title ?? 'Playlist', tracks: mapAll(data.tracks?.data) }
}

async function albumTracks(id: string): Promise<ImportResult | null> {
  const data = await getJson<DeezerAlbumDetail>(`${DEEZER_API}/album/${id}`)
  if (!data) return null
  const name = data.title ? `${data.artist?.name ? `${data.artist.name} — ` : ''}${data.title}` : 'Album'
  return { name, tracks: mapAll(data.data) }
}

async function singleTrack(id: string): Promise<ImportResult | null> {
  const dz = await getJson<DeezerTrack>(`${DEEZER_API}/track/${id}`)
  const track = dz ? toTrack(dz) : null
  return track ? { name: track.title, tracks: [track] } : null
}

const PLAYLIST_URL = /deezer\.com\/(?:\w+\/)?playlist\/(\d+)/
const ALBUM_URL = /deezer\.com\/(?:\w+\/)?album\/(\d+)/
const TRACK_URL = /deezer\.com\/(?:\w+\/)?track\/(\d+)/
const BARE_ID = /^\d{4,}$/
/** A link ending in an audio extension: playable as-is, no provider lookup needed. */
const DIRECT_AUDIO_EXT = /\.(?:mp3|m4a|wav|flac|ogg|oga|opus|aac|weba)$/i

/** True for a link that points straight at an audio file. */
function isDirectAudioUrl(input: string): boolean {
  if (!/^https?:\/\//i.test(input)) return false
  try {
    return DIRECT_AUDIO_EXT.test(new URL(input).pathname)
  } catch {
    return false
  }
}

/**
 * A pasted direct audio link -> a playable online track. Its URL is stable (unlike a resolved
 * YouTube stream), so it is kept verbatim and survives a reload (see `store/onlineTracks.ts`).
 */
function directAudioTrack(url: string): Track {
  let title = 'Audio link'
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '')
    title = last.replace(/\.[^.]+$/, '') || title
  } catch {
    /* keep the placeholder title */
  }
  let hash = 5381
  for (let i = 0; i < url.length; i++) hash = ((hash << 5) + hash + url.charCodeAt(i)) >>> 0
  const id = `web-${hash.toString(36)}`
  return { id, title, artist: 'Direct link', src: url, artwork: defaultCover(id), online: true }
}

/**
 * Resolve whatever the user pasted into tracks. A direct audio file link is played as-is; a YouTube
 * link is turned into its live audio stream; a Deezer playlist / album / track link (or a bare
 * Deezer id) is fetched directly; anything else — a Spotify link, a song title, an artist name — is
 * treated as a search, the widest net we can cast without an API key. Returns `null` when nothing
 * playable was found.
 */
export async function resolveImport(input: string): Promise<ImportResult | null> {
  const raw = input.trim()
  if (!raw) return null

  // A direct audio file link needs no lookup at all — play it straight from the source.
  if (isDirectAudioUrl(raw)) {
    const track = directAudioTrack(raw)
    return { name: track.title, tracks: [track] }
  }

  // A pasted YouTube link — a video, a playlist, or a search-results link — is resolved by the
  // serverless `/api/music/resolve` endpoint when it is available. That is the production (Vercel)
  // path: public Invidious / Piped instances are reached server-side, free of browser CORS blocks,
  // so a link import never fails there. The client chain below is the fallback when the backend is
  // absent (a purely static deploy).
  if (isYouTubeUrl(raw) && (await backendAvailable())) {
    const viaBackend = await backendResolve(raw)
    if (viaBackend) return viaBackend
  }

  // A YouTube link is always treated as a single video (its `v=` / `youtu.be` id): we fetch only
  // that video — never the radio/mix it may be attached to. A playlist link (`list=…`) resolves
  // through the public playlist endpoints, and a search-results link is run back through the search.
  if (youtubeVideoId(raw)) return resolveYouTube(raw)
  if (isYouTubeUrl(raw)) {
    const listId = youtubePlaylistId(raw)
    if (listId) return youtubePlaylistTracks(listId)
    const term = youtubeSearchQuery(raw)
    if (term) {
      const tracks = await searchOnline(term)
      return tracks.length > 0 ? { name: term, tracks } : null
    }
    return null
  }

  if (BARE_ID.test(raw)) {
    // A bare number is usually a track, but could be a playlist id — try the track first.
    const byTrack = await singleTrack(raw)
    if (byTrack) return byTrack
    return playlistTracks(raw)
  }

  const playlist = raw.match(PLAYLIST_URL)
  if (playlist) return playlistTracks(playlist[1])
  const album = raw.match(ALBUM_URL)
  if (album) return albumTracks(album[1])
  const track = raw.match(TRACK_URL)
  if (track) return singleTrack(track[1])

  const tracks = await searchOnline(raw)
  return tracks.length > 0 ? { name: raw, tracks } : null
}
