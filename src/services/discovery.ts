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
import { parseEpisodeInfo } from '@/services/hubSeries'
import { currentLanguage, t } from '@/lib/i18n'
import { defaultCover } from '@/services/defaultCovers'
import { findFallbackArtwork, preferArtwork } from '@/services/trackArtwork'
import { isShortTrack } from '@/services/shortTracks'
import { peek, put } from '@/services/onlineCache'
import {
  artistCreditMatches,
  cleanTrackMetadata,
  DUPLICATE_WINDOW_SECONDS,
  foldText,
  hasDerivativeEdit,
  isGenericTrackTitle,
  isNonArtistName,
  isUploaderLikeArtist,
  looksLikeTrackTitle,
  normalizeArtist,
  normalizeCoreTitle,
  trackIdentityKey,
  variantNoise,
} from '@/services/trackMetadata'
import { applyOverride } from '@/services/trackOverrides'
import { isTrackArtistDeleted } from '@/store/artistCatalog'
import {
  isYouTubeUrl,
  parseTrackTitle,
  queryTerms,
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
  // Open API instance (public list, December 2026); the race below drops it quickly if it fails.
  'https://yt.chocolatemoo53.com',
]
// Dead Piped mirrors (410 Gone / 502 Bad Gateway) were retired. The two extra hosts are current
// public API mirrors from the Piped instance list; the cooldown below skips any that fail fast.
const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://api.piped.private.coffee',
  'https://pipedapi.ducks.party',
]
const TIMEOUT_MS = 8000
/**
 * Same-origin relay for the public metadata providers (Deezer, iTunes, Audius, Invidious / Piped,
 * LRCLIB). Browser requests never go to those hosts directly, so a dead or CORS-blocked upstream
 * is a normal JSON error instead of a console CORS / `net::ERR_FAILED` entry.
 */
const PROXY_ENDPOINT = '/api/proxy'
/** When the relay route itself is missing (a purely static host), skip it for a while. */
const PROXY_DOWN_MS = 5 * 60 * 1000
let proxyDownUntil = 0
/** A single mirror may take this long before the race drops it, so no one host can stall a lookup. */
const MIRROR_TIMEOUT_MS = 2_000
/** Tight backend budget so a dead extractor fails fast instead of hanging playback near 30s. */
const BACKEND_TIMEOUT_MS = 6_000
/** Local audio backend (Vite middleware): same-origin, non-expiring stream URLs. See `server/musicApi.ts`. */
export const API_BASE = '/api/music'
/** How many tracks a chart or search pull returns by default. */
const PAGE_LIMIT = 25
/** Rows requested from each artist-focused query when widening a profile lookup. */
const ARTIST_QUERY_LIMIT = 40

/** Deduplicated songs an artist profile returns at most (widened queries). */
const ARTIST_PAGE_LIMIT = 120
/** When a provider is unreachable it is skipped for this long instead of stalling every search. */
const PROVIDER_COOLDOWN_MS = 60_000
/**
 * How long a public Invidious / Piped host is skipped after a network failure, timeout, 404/410
 * (gone endpoint), 401/403/429 or 5xx (bad gateway / unavailable). A dead mirror that answered
 * with 410 or 502 is skipped for half an hour instead of being hammered on every page refresh.
 */
const INSTANCE_COOLDOWN_MS = 30 * 60 * 1000
/** Persistent key so refreshes and new tabs keep skipping recently failed public hosts. */
const INSTANCE_COOLDOWN_KEY = 'monolith:public-instance-cooldown:v2'
/** Online search/artist/discovery results are cached this long before a background revalidation. */
const SEARCH_TTL_MS = 12 * 60 * 1000
/** The free Deezer / iTunes metadata search gets this long before a search proceeds without it. */
const METADATA_TIMEOUT_MS = 2500
/** How many clean metadata rows one search asks each catalogue for. */
const METADATA_SEARCH_LIMIT = 10
/** A YouTube video must be within this many seconds of the official track length to be played. */
const MAX_DURATION_TOLERANCE_SECONDS = 15
/** How long a metadata track -> verified YouTube video mapping stays warm in the session cache. */
const FULL_LENGTH_MAPPING_TTL_MS = 6 * 60 * 60 * 1000
/** A `yt-<videoId>` track id: a YouTube track whose stream is re-resolved right before playback. */
const YT_TRACK_ID = /^yt-([\w-]{11})$/

/** Intrinsic cleaning/quality metadata kept per track object while results are ranked and merged. */
interface TrackQuality {
  /** Raw noise score from `variantNoise` before cleaning (lyric/clip tags, noisy prefixes). */
  noise: number
  score: number
  derivative: boolean
}

const qualityMeta = new WeakMap<Track, TrackQuality>()
/** Active UI language tag, used for localized server-side fallback labels. */
function uiLanguageTag(): string {
  try {
    return currentLanguage()
  } catch {
    return 'en'
  }
}
/** Verbose diagnostics stay off unless explicitly enabled for debugging. */
const traceEnabled = (): boolean => {
  try {
    return import.meta.env.VITE_PLAYBACK_TRACE === '1' || localStorage.getItem('monolith:debug-playback') === '1'
  } catch {
    return false
  }
}
/** Structured playback diagnostics shared by stream resolution and provider calls. */
const trace = (event: string, data: Record<string, unknown>): void => {
  if (!traceEnabled()) return
  console.warn(`[playback-trace] ${event}`, { at: new Date().toISOString(), ...data })
}

/** Counts failed provider requests so an all-failed search can be told apart from "no results". */
let networkFailures = 0
/** Noise level that marks a row as a noisy variant, merged even when its duration differs. */
const NOISE_MERGE_THRESHOLD = 15

/** A catalogue / full-length provider row (not a raw YouTube re-upload). */
function isCanonicalSourceId(id: string): boolean {
  return /^(?:dz|it|au)-/.test(id)
}

/** Quality of a raw row: clean metadata and standard full-song length score higher; noisy tags sink. */
function rawTrackQuality(track: Track): TrackQuality {
  const noise = variantNoise(track.title, track.artist)
  const raw = `${track.title} ${track.artist}`
  let score = 0
  if (/\bofficial\s+(?:audio|music\s+audio)\b/i.test(raw)) score += 25
  if (isCanonicalSourceId(track.id)) score += 30
  if (track.local) score += 15
  const duration = track.duration ?? 0
  if (duration > 0) {
    if (duration >= 120 && duration <= 480) score += 30
    else if (duration >= 90) score += 8
    else if (duration < 60) score -= 60
    else score -= 10
  }
  score -= Math.min(240, noise)
  return { noise, score, derivative: hasDerivativeEdit(raw) }
}

function qualityScore(track: Track, keepDerivative: boolean): number {
  const meta = qualityMeta.get(track)
  if (!meta) return 0
  return meta.score - (!keepDerivative && meta.derivative ? 60 : 0)
}

/** Copy the quality metadata from a source track onto a re-built clone (e.g. a merged row). */
function carryQuality(from: Track, to: Track): Track {
  const meta = qualityMeta.get(from)
  if (meta) qualityMeta.set(to, meta)
  return to
}

/**
 * Every discovered track passes through here before it reaches the UI or the queue: the title and
 * artist are run through the central `cleanTrackMetadata` sanitiser, and pure compilation / SEO
 * spam — a row whose cleaned title is empty or reads like "Romantic Uzbek Pop Hit" — is dropped.
 * The raw row's noise/quality is remembered so the result pass can prefer the canonical variant.
 * `null` means the row was not worth keeping.
 */
function sanitizeTrack(track: Track | null): Track | null {
  if (!track) return null
  const previous = qualityMeta.get(track)
  const { title, artist } = cleanTrackMetadata(track.title, track.artist)
  if (!title || isGenericTrackTitle(title)) return null
  if (isTrackArtistDeleted(track.artist) || isTrackArtistDeleted(artist || track.artist)) return null
  const clean: Track = { ...track, title, artist: artist || track.artist }
  qualityMeta.set(clean, previous ?? rawTrackQuality(track))
  return clean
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
/** Concurrent callers share one health probe instead of each paying its own timeout. */
let backendProbe: Promise<boolean> | null = null
/** Tight budget: the probe only decides which provider chain to use, so it must never stall a click. */
const BACKEND_PROBE_TIMEOUT_MS = 2500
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
  if (backendProbe) return backendProbe
  backendCheckedAt = now
  backendProbe = getJson<{ ok?: boolean }>(`${API_BASE}/health`, BACKEND_PROBE_TIMEOUT_MS)
    .then((data) => {
      backendUp = data?.ok === true
      return backendUp
    })
    .finally(() => {
      backendProbe = null
    })
  return backendProbe
}

// Warm the probe when the app loads, so the first search or play does not pay the health round-trip.
if (typeof window !== 'undefined') void backendAvailable()

/**
 * Recently resolved stream URLs. Prefetch fills this while the previous track is still playing, so
 * an auto-advance in the background (where fresh network lookups can be throttled or slow) swaps
 * to the already-resolved URL immediately instead of repeating the whole provider race. Entries are
 * short-lived because public Invidious / Piped URLs can expire; an excluded URL is never reused.
 */
const STREAM_CACHE_TTL_MS = 8 * 60 * 1000
/** After the backend proxy fails for a video, skip it briefly so retries do not flood it. */
const BACKEND_STREAM_FAIL_TTL_MS = 45 * 1000
/** A 410 from the backend proxy means the video itself is gone: skip it for the session window. */
const VIDEO_GONE_TTL_MS = 30 * 60 * 1000
const backendStreamFailedUntil = new Map<string, number>()
const goneVideoIds = new Map<string, number>()
const streamCache = new Map<string, { url: string; at: number }>()
/** Concurrent resolutions of one video (prefetch + play) share a single provider race. */
const resolvingStreams = new Map<string, Promise<string | null>>()
/** Shared empty exclude set for the deduplicated, not-yet-tried resolution path. */
const EMPTY_URLS: ReadonlySet<string> = new Set()

function cachedStream(videoId: string, exclude: ReadonlySet<string>): string | null {
  const hit = streamCache.get(videoId)
  if (!hit) return null
  if (Date.now() - hit.at > STREAM_CACHE_TTL_MS) {
    streamCache.delete(videoId)
    return null
  }
  return exclude.has(hit.url) ? null : hit.url
}

/** Extract the YouTube id from a same-origin `/api/music/stream?id=…` URL. */
export function videoIdFromStreamUrl(url: string | undefined): string | null {
  if (!url) return null
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost'
    const parsed = new URL(url, base)
    if (!parsed.pathname.endsWith('/stream')) return null
    const id = parsed.searchParams.get('id')
    return id && /^[\w-]{11}$/.test(id) ? id : null
  } catch {
    return null
  }
}

/** Mark a video as permanently gone (410): no backend, prefetch, cache or mirror request is made. */
export function markVideoGone(videoId: string): void {
  const until = Date.now() + VIDEO_GONE_TTL_MS
  goneVideoIds.set(videoId, until)
  backendStreamFailedUntil.set(videoId, until)
  streamCache.delete(videoId)
}

/** True while a video is in its 410 Gone skip window. */
export function isVideoGone(videoId: string): boolean {
  const until = goneVideoIds.get(videoId)
  if (until === undefined) return false
  if (until > Date.now()) return true
  goneVideoIds.delete(videoId)
  return false
}

/** Remember that the same-origin backend returned a final stream failure for this video. */
export function markBackendStreamFailed(videoId: string): void {
  if (isVideoGone(videoId)) return
  const cached = streamCache.get(videoId)
  if (cached && cached.url.startsWith(`${API_BASE}/stream`)) streamCache.delete(videoId)
  const now = Date.now()
  backendStreamFailedUntil.set(videoId, now + BACKEND_STREAM_FAIL_TTL_MS)
  if (backendStreamFailedUntil.size > 200) {
    for (const [key, until] of backendStreamFailedUntil) {
      if (until <= now) backendStreamFailedUntil.delete(key)
    }
    if (backendStreamFailedUntil.size > 200) {
      const oldest = [...backendStreamFailedUntil.entries()]
        .sort((a, b) => a[1] - b[1])
        .slice(0, backendStreamFailedUntil.size - 200)
      for (const [key] of oldest) backendStreamFailedUntil.delete(key)
    }
  }
}

function backendStreamRecentlyFailed(videoId: string): boolean {
  const until = backendStreamFailedUntil.get(videoId)
  if (until === undefined) return false
  if (until > Date.now()) return true
  backendStreamFailedUntil.delete(videoId)
  return false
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
/**
 * Wait for `task`, but resolve null the moment `signal` aborts. The shared task itself keeps
 * running, so cancelling one superseded caller never throws away work another caller can use.
 */
function raceAbort<T>(task: Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (!signal) return task
  if (signal.aborted) return Promise.resolve(null)
  return new Promise<T | null>((resolve) => {
    let settled = false
    const finish = (value: T | null) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      resolve(value)
    }
    const onAbort = () => finish(null)
    signal.addEventListener('abort', onAbort, { once: true })
    task.then((value) => finish(value), () => finish(null))
  })
}

/**
 * Cancellable, deduplicated entry point. A fresh cached URL returns at once. A plain lookup
 * (`exclude` empty — prefetch, hover warm-up, first play) is shared in flight by video id, so the
 * same video is never raced twice and pressing Next reuses the prefetch already under way.
 * Retry lookups with an exclude set stay independent, because each asks for the next candidate.
 */
export async function resolveStreamSrc(
  videoId: string,
  exclude: ReadonlySet<string> = new Set(),
  signal?: AbortSignal,
): Promise<string | null> {
  if (isVideoGone(videoId)) return null
  const cached = cachedStream(videoId, exclude)
  if (cached) return cached
  if (exclude.size > 0) return raceAbort(resolveStreamSrcFresh(videoId, exclude, signal), signal)
  let shared = resolvingStreams.get(videoId)
  if (!shared) {
    const task = resolveStreamSrcFresh(videoId, EMPTY_URLS).catch(() => null)
    shared = task
    resolvingStreams.set(videoId, task)
    void task.finally(() => {
      if (resolvingStreams.get(videoId) === task) resolvingStreams.delete(videoId)
    })
  }
  return raceAbort(shared, signal)
}

/** The uncached resolution: backend proxy when present, otherwise a raced public mirror pool. */
async function resolveStreamSrcFresh(
  videoId: string,
  exclude: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) return null
  if (isVideoGone(videoId)) return null
  // Offline: only a cached URL can play; a network race would stall on dead hosts.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null
  const backendOk = await backendAvailable()
  if (signal?.aborted) return null
  if (backendOk && backendStreamRecentlyFailed(videoId)) {
    trace('stream:backend-excluded', {
      videoId,
      reason: 'backend stream failed recently for this video; using public mirrors',
    })
  } else if (backendOk) {
    const url = backendStreamUrl(videoId)
    if (!exclude.has(url)) {
      rememberStream(videoId, url)
      return url
    }
    // The same-origin proxy URL already failed for this track: fall through to the public
    // Invidious / Piped pool for another direct candidate before giving up. On phones the audio
    // element plays cross-origin streams directly, so this can recover a track that the backend
    // proxy could not serve, and the hidden IFrame remains the final fallback.
    trace('stream:backend-excluded', {
      videoId,
      reason: 'backend stream URL already tried; falling back to public mirrors',
    })
  }
  // The Invidious and Piped families race side by side: whichever returns a usable, not-yet-tried
  // URL first wins, and the losing family is aborted at once, so a slow mirror never adds its
  // whole timeout to the answer.
  const race = new AbortController()
  const onAbort = () => race.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const url = await new Promise<string | null>((resolve) => {
      let pending = 2
      let settled = false
      const finish = (value: string | null) => {
        if (settled) return
        settled = true
        resolve(value)
      }
      const attempt = (task: Promise<ResolvedStream | null>) => {
        task
          .then((stream) => {
            if (stream?.url) {
              race.abort('winner')
              finish(stream.url)
            } else if (--pending === 0) finish(null)
          })
          .catch(() => {
            if (--pending === 0) finish(null)
          })
      }
      attempt(invidiousResolve(videoId, exclude, race.signal))
      attempt(pipedResolve(videoId, exclude, race.signal))
    })
    if (url) rememberStream(videoId, url)
    else trace('stream:public-mirrors-failed', { videoId, reason: 'Invidious and Piped pools returned no usable stream URL' })
    return url
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * A resolved full-length stream. `url` is a direct playable source when one resolved; `videoId` is
 * the verified YouTube video behind the match, set even when only the embedded player can play it.
 */
export interface FullLengthStream {
  url?: string
  /**
   * Set when the match came from YouTube, so the player can play it through the hidden IFrame when
   * every direct URL fails, and can rotate instances when a URL 403s or expires.
   */
  videoId?: string
}

/** Outcome of a full-length lookup, with a flag for temporary provider/network failures. */
export interface FullLengthResolution {
  stream: FullLengthStream | null
  /** True when the lookup timed out or providers failed, not when the song truly has no full source. */
  transient: boolean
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

function cacheFullLength(trackId: string, value: FullLengthStream | null): void {
  fullLengthCache.set(trackId, { value, at: Date.now() })
  if (fullLengthCache.size > 80) {
    const oldest = [...fullLengthCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, fullLengthCache.size - 80)
    for (const [key] of oldest) fullLengthCache.delete(key)
  }
}

/* --------------------------- strict artist / title / duration verification --------------------- */

/** Strict artist ownership: extreme exact match on the full credit or one primary/featured artist. */
function artistMatchesExpected(candidateArtist: string, expectedArtist: string): boolean {
  return artistCreditMatches(candidateArtist, expectedArtist)
}

/** Strict title match on the canonical core title (folds punctuation, feat, sequel and edits). */
function titleMatchesExpected(candidateTitle: string, expectedTitle: string): boolean {
  const candidate = normalizeCoreTitle(candidateTitle)
  const expected = normalizeCoreTitle(expectedTitle)
  if (!candidate || !expected) return false
  if (candidate === expected) return true
  const candidateTokens = new Set(candidate.split(' ').filter(Boolean))
  return expected.split(' ').every((token) => candidateTokens.has(token))
}

/** Whether a candidate row names the canonical artist and song. */
function songMatchesCanonical(
  candidate: Pick<Track, 'artist' | 'title'>,
  canonical: { artist: string; title: string },
): boolean {
  return (
    artistMatchesExpected(candidate.artist, canonical.artist) &&
    titleMatchesExpected(candidate.title, canonical.title)
  )
}

/** Official duration check: both lengths must exist and stay within the strict ±15s tolerance. */
function durationMatchesOfficial(candidateDuration: number | undefined, officialDuration: number): boolean {
  if (!officialDuration || officialDuration <= 0) return true
  if (!candidateDuration || candidateDuration <= 0) return false
  return Math.abs(candidateDuration - officialDuration) <= MAX_DURATION_TOLERANCE_SECONDS
}

/** Non-studio wording that disqualifies a full-length match unless the canonical title asks for it. */
const CLIP_NOISE =
  /\b(loop|1\s*hour|10\s*hours?|hours?|mashup|medley|megamix|extended|full\s+album|compilation|nonstop|non-stop|dj\s*mix|mixtape|hour|teaser|snippet|shorts?|karaoke|instrumental|nightcore|slowed|reverb|sped\s*up|speed\s*up|bass\s*boosted|reaction|cover|live)\b|#\w+/i

function isNoisyUploadTitle(candidateTitle: string, canonicalTitle: string): boolean {
  if (CLIP_NOISE.test(canonicalTitle)) return false
  return CLIP_NOISE.test(candidateTitle)
}

/** Whether a clean metadata row belongs to the searched artist / song. */
function metadataMatchesQuery(track: Track, query: string): boolean {
  const terms = queryTerms(query)
  if (terms.length === 0) return true
  const titleHay = foldText(track.title)
  const artistHay = foldText(track.artist)
  const allHay = `${titleHay} ${artistHay}`
  if (!terms.every((term) => allHay.includes(term))) return false
  return terms.some((term) => artistHay.includes(term) || titleHay.split(' ')[0]?.startsWith(term))
}

/**
 * Free metadata catalog search (Deezer + iTunes, both key-less). Runs in parallel with the YouTube
 * provider and fails soft: a timeout, rate limit or error simply yields an empty list.
 */
async function metadataCatalogSearch(query: string, limit: number, signal?: AbortSignal): Promise<Track[]> {
  if (signal?.aborted) return []
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), METADATA_TIMEOUT_MS)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const settled = await Promise.allSettled([
      searchTracks(query, limit, controller.signal),
      itunesSearch(query, limit, controller.signal),
    ])
    const candidates: Track[] = []
    for (const result of settled) {
      if (result.status === 'fulfilled') candidates.push(...result.value)
    }
    return normalizeResults(candidates.filter((row) => metadataMatchesQuery(row, query)), limit, query)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * Merge clean metadata discovery rows with full-length provider rows. When a provider result is
 * the same song and its length is within ±15s of the official duration, the metadata row adopts
 * the provider's YouTube id so playback streams the full track directly; unmatched metadata rows
 * stay as preview-backed discovery rows that upgrade on play via `resolveFullLength`.
 */
function mergeMetadataWithProvider(metadata: Track[], provider: Track[]): Track[] {
  const out: Track[] = []
  const used = new Set<number>()
  for (const meta of metadata) {
    // Pick the cleanest matching provider row, so a noisy re-upload is never chosen over a clean one.
    let ytIndex = -1
    let bestQuality = Number.NEGATIVE_INFINITY
    for (let index = 0; index < provider.length; index++) {
      if (used.has(index)) continue
      const row = provider[index]
      if (
        isPreviewTrack(row) ||
        !songMatchesCanonical(row, meta) ||
        !durationMatchesOfficial(row.duration, meta.duration ?? 0)
      ) {
        continue
      }
      const quality = qualityScore(row, false)
      if (ytIndex === -1 || quality > bestQuality) {
        ytIndex = index
        bestQuality = quality
      }
    }
    if (ytIndex >= 0) {
      used.add(ytIndex)
      const full = provider[ytIndex]
      if (youtubeIdOf(full.id)) {
        const merged: Track = {
          ...meta,
          id: full.id,
          src: full.src,
          title: meta.title,
          artist: meta.artist,
          artwork: preferArtwork(meta.artwork, full.artwork),
          duration: meta.duration ?? full.duration,
        }
        out.push(carryQuality(meta, merged))
        continue
      }
    }
    out.push(meta)
  }
  provider.forEach((row, index) => {
    if (used.has(index) || isPreviewTrack(row)) return
    out.push(row)
  })
  // Only fall back to provider preview rows when the metadata catalogues gave nothing at all.
  if (metadata.length === 0) {
    provider.forEach((row, index) => {
      if (!used.has(index) && isPreviewTrack(row)) out.push(row)
    })
  }
  return out
}

/**
 * Resolve the full-length stream behind a metadata-discovered track. The YouTube result must name
 * the same artist and song AND its duration must be within ±15s of the official track length, so a
 * wrong song, a short snippet, or an hour-long loop/mashup is never played. Verified metadata ->
 * YouTube video mappings are kept in the shared session cache for near-instant replays.
 */
export async function resolveFullLengthDetailed(
  track: Track,
  signal?: AbortSignal,
  force = false,
  excludeVideoIds: ReadonlySet<string> = new Set(),
): Promise<FullLengthResolution> {
  // Prefetch and playback (and repeated calls for the same track) share one lookup with the same
  // options, so overlapping lookups never race each other or flood failing providers. A forced
  // retry or an exclude-set retry still shares with an identical in-flight retry.
  const key = `${track.id}|${force ? 'force' : 'plain'}|${[...excludeVideoIds].sort().join(',')}`
  let shared = resolvingFullLength.get(key)
  if (!shared) {
    const task = resolveFullLengthUncached(track, undefined, force, excludeVideoIds).catch(
      () => ({ stream: null, transient: true }),
    )
    shared = task
    resolvingFullLength.set(key, task)
    void task.finally(() => {
      if (resolvingFullLength.get(key) === task) resolvingFullLength.delete(key)
    })
  }
  const result = await raceAbort(shared, signal)
  return result ?? { stream: null, transient: false }
}

/** Deduplicates plain full-length lookups per track id while they are in flight. */
const resolvingFullLength = new Map<string, Promise<FullLengthResolution>>()

async function resolveFullLengthUncached(
  track: Track,
  signal?: AbortSignal,
  force = false,
  excludeVideoIds: ReadonlySet<string> = new Set(),
): Promise<FullLengthResolution> {
  const startedAt = Date.now()
  const excluded = excludeVideoIds
  const traceInfo = {
    trackId: track.id,
    title: track.title,
    artist: track.artist,
    source: track.id.slice(0, 2),
    duration: track.duration,
    force,
    exclude: [...excluded],
  }
  trace('resolveFullLength:start', traceInfo)
  const cached = fullLengthCache.get(track.id)
  if (cached && !force) {
    const maxAge = cached.value ? FULL_LENGTH_CACHE_TTL_MS : FULL_LENGTH_MISS_TTL_MS
    const value = cached.value
    const usable = !value || !value.videoId || !excluded.has(value.videoId)
    if (Date.now() - cached.at <= maxAge && usable) return { stream: value, transient: false }
    fullLengthCache.delete(track.id)
  } else if (force) {
    fullLengthCache.delete(track.id)
  }
  const { title, artist } = cleanTrackMetadata(track.title, track.artist)
  const canonical = { artist, title }
  const targetDuration = track.duration && track.duration > 0 ? Math.round(track.duration) : 0
  const mappingKey = `full:${normalizeArtist(artist)}::${normalizeCoreTitle(title)}:${targetDuration}`
  let mappedVideoId: string | null = null

  // A previous verified metadata -> YouTube mapping skips the search entirely on replays. When its
  // direct URL fails, keep the video id as an IFrame fallback instead of treating the song as lost.
  if (!force) {
    const mapped = peek<{ videoId: string }>(mappingKey, FULL_LENGTH_MAPPING_TTL_MS)
    if (mapped && !mapped.stale && !excluded.has(mapped.value.videoId) && !isVideoGone(mapped.value.videoId)) {
      const url = await resolveStreamSrc(mapped.value.videoId, undefined, signal)
      if (url) {
        const result: FullLengthStream = { url, videoId: mapped.value.videoId }
        cacheFullLength(track.id, result)
        return { stream: result, transient: false }
      }
      mappedVideoId = mapped.value.videoId
    }
  }

  const failuresBefore = networkFailures
  /** Known duration within a sane bound of the expected song length (rejects longer edits / mixes). */
  const durationWithinBounds = (duration: number | undefined): boolean => {
    if (targetDuration <= 0) return true
    if (!duration || duration <= 0) return true
    return Math.abs(duration - targetDuration) <= MAX_DURATION_TOLERANCE_SECONDS * 2
  }
  const baseEligible = (row: Track): boolean => {
    if (isPreviewTrack(row) || row.isShortPreview === true || isShortTrack(row)) return false
    if (isNoisyUploadTitle(row.title, title)) return false
    // Reject a clearly overlong upload (a compilation / hour mix / extended video that would run
    // into other songs at the end) when the expected song length is known.
    if (row.duration && row.duration > 8 * 60) return false
    if (!durationWithinBounds(row.duration)) return false
    const videoId = youtubeIdOf(row.id)
    return !(videoId && (excluded.has(videoId) || isVideoGone(videoId)))
  }
  const isEligible = (row: Track): boolean =>
    baseEligible(row) && songMatchesCanonical(row, canonical)
  // Relaxed eligibility: search results already matched the artist + title query terms, so when
  // no strict artist-credit match exists (regional uploads credited to a label channel, spelling
  // variants), still accept an exact core-title match whose length is close or unknown.
  const isRelaxedEligible = (row: Track): boolean => {
    if (!baseEligible(row) || !titleMatchesExpected(row.title, title)) return false
    if (targetDuration <= 0) return true
    if (!row.duration || row.duration <= 0) return true
    return Math.abs(row.duration - targetDuration) <= MAX_DURATION_TOLERANCE_SECONDS * 2
  }
  const gap = (row: Track) =>
    targetDuration > 0 && row.duration && row.duration > 0
      ? Math.abs(row.duration - targetDuration)
      : Number.POSITIVE_INFINITY
  const byGap = (rows: Track[]) =>
    targetDuration > 0 ? rows.slice().sort((a, b) => gap(a) - gap(b)) : rows.slice()
  /** Ranked full-length candidates: verified duration first, then rows whose provider hid the length. */
  const buildPool = (rows: Track[], relaxed = false): Track[] => {
    const eligible = rows.filter(relaxed ? isRelaxedEligible : isEligible)
    const verified = eligible.filter((row) => durationMatchesOfficial(row.duration, targetDuration))
    const unknownDurations =
      targetDuration > 0 ? eligible.filter((row) => !row.duration || row.duration <= 0) : []
    // Same song, known full length, but a different edit length (album vs official video). Still a
    // valid full-length source, so keep it behind exact-length matches instead of skipping.
    const otherLengths = targetDuration > 0
      ? eligible.filter(
          (row) =>
            Boolean(row.duration && row.duration > 0) &&
            !verified.includes(row) &&
            durationWithinBounds(row.duration),
        )
      : []
    const youtubeVerified = byGap(verified.filter((row) => youtubeIdOf(row.id)))
    const otherVerified = byGap(verified.filter((row) => !youtubeIdOf(row.id)))
    const youtubeOtherLengths = byGap(otherLengths.filter((row) => youtubeIdOf(row.id)))
    const otherOtherLengths = byGap(otherLengths.filter((row) => !youtubeIdOf(row.id)))
    const youtubeUnknown = byGap(unknownDurations.filter((row) => youtubeIdOf(row.id)))
    const otherUnknown = byGap(unknownDurations.filter((row) => !youtubeIdOf(row.id)))
    return [
      ...youtubeVerified,
      ...otherVerified,
      ...youtubeOtherLengths,
      ...otherOtherLengths,
      ...youtubeUnknown,
      ...otherUnknown,
    ].slice(0, 10)
  }

  // Search the canonical query first; when it yields no matching row, try a simpler wording once so
  // strict term matching on a single provider result set can never lose a song that exists.
  let results: Track[] = []
  let pool: Track[] = []
  let poolMode: 'strict' | 'relaxed' = 'strict'
  const queries = [`${artist} - ${title}`, `${artist} ${title} audio`]
  for (const query of queries) {
    if (signal?.aborted) return { stream: null, transient: false }
    // Full-length rows only: preview catalogue rows must never make this lookup look "answered"
    // with an empty pool, which used to turn a temporary provider miss into a track skip.
    results = await searchOnline(query, PAGE_LIMIT, signal, targetDuration, {
      skipOracles: true,
      fullLengthOnly: true,
    })
    if (signal?.aborted) return { stream: null, transient: false }
    pool = buildPool(results)
    if (pool.length > 0) break
  }
  if (pool.length === 0 && results.length > 0) {
    pool = buildPool(results, true)
    if (pool.length > 0) poolMode = 'relaxed'
  }
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  const networkFailed = offline || networkFailures > failuresBefore
  // A lookup with no full-length rows at all is uncertain, not a proven miss: do not poison the
  // cache or treat it as "this song has no full source".
  const uncertain = networkFailed || results.length === 0
  trace('resolveFullLength:search-result', {
    ...traceInfo,
    ms: Date.now() - startedAt,
    rows: results.length,
    pool: pool.length,
    poolMode,
    poolIds: pool.slice(0, 6).map((row) => row.id),
    networkFailed,
    uncertain,
    networkFailureDelta: networkFailures - failuresBefore,
  })

  let result: FullLengthStream | null = null
  let fallbackVideoId: string | null =
    mappedVideoId && !excluded.has(mappedVideoId) && !isVideoGone(mappedVideoId) ? mappedVideoId : null
  for (const candidate of pool) {
    if (signal?.aborted) return { stream: null, transient: false }
    const videoId = youtubeIdOf(candidate.id)
    if (videoId) {
      fallbackVideoId ??= videoId
      const url = await resolveStreamSrc(videoId, undefined, signal)
      if (signal?.aborted) return { stream: null, transient: false }
      if (url) {
        result = { url, videoId }
        put(mappingKey, { videoId } satisfies { videoId: string })
        break
      }
      continue
    }
    if (candidate.src) {
      result = { url: candidate.src }
      break
    }
  }
  // A verified full-length YouTube match exists even if every direct URL failed: return its video id
  // so the player can stream the song through the hidden IFrame (full length) instead of skipping.
  if (!result && fallbackVideoId) {
    result = { videoId: fallbackVideoId }
    put(mappingKey, { videoId: fallbackVideoId } satisfies { videoId: string })
  }
  if (result) cacheFullLength(track.id, result)
  else if (!uncertain) cacheFullLength(track.id, null)
  trace('resolveFullLength:done', {
    ...traceInfo,
    ms: Date.now() - startedAt,
    stream: result ?? null,
    transient: !result && uncertain,
    reason: result ? 'full-length source resolved' : uncertain ? 'lookup uncertain (network/provider failure)' : 'no full-length match in provider rows',
  })
  return { stream: result, transient: !result && uncertain }
}

/** Resolve the full-length stream behind a metadata-discovered track (null when unavailable). */
export async function resolveFullLength(
  track: Track,
  signal?: AbortSignal,
  force = false,
  excludeVideoIds?: ReadonlySet<string>,
): Promise<FullLengthStream | null> {
  const { stream } = await resolveFullLengthDetailed(track, signal, force, excludeVideoIds).catch(
    () => ({ stream: null, transient: true }),
  )
  return stream
}

/** What a resolved import produced: a label to report back and the tracks to add. */
export interface ImportResult {
  name: string
  tracks: Track[]
}

/** Cooldown expiry per public Invidious / Piped origin (origin -> epoch ms). */
const instanceCooldownUntil = new Map<string, number>()
let instanceCooldownsLoaded = false

/** Normalize a host or URL to its origin so paths never split one instance into several keys. */
function instanceOrigin(hostOrUrl: string): string {
  try {
    return new URL(hostOrUrl).origin
  } catch {
    return hostOrUrl.replace(/\/+$/, '')
  }
}

function loadInstanceCooldowns(): void {
  if (instanceCooldownsLoaded) return
  instanceCooldownsLoaded = true
  try {
    if (typeof localStorage === 'undefined') return
    const raw = localStorage.getItem(INSTANCE_COOLDOWN_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return
    const now = Date.now()
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value) && value > now) {
        instanceCooldownUntil.set(key, Math.min(value, now + INSTANCE_COOLDOWN_MS))
      }
    }
  } catch {
    /* storage disabled or corrupt: keep memory-only cooldowns */
  }
}

function persistInstanceCooldowns(): void {
  try {
    if (typeof localStorage === 'undefined') return
    const now = Date.now()
    const record: Record<string, number> = {}
    for (const [key, until] of instanceCooldownUntil) {
      if (until > now) record[key] = until
      else instanceCooldownUntil.delete(key)
    }
    if (Object.keys(record).length === 0) localStorage.removeItem(INSTANCE_COOLDOWN_KEY)
    else localStorage.setItem(INSTANCE_COOLDOWN_KEY, JSON.stringify(record))
  } catch {
    /* storage disabled: keep memory-only cooldowns */
  }
}

/** True while a public host is in cooldown after a recent failure. */
function isInstanceCooling(hostOrUrl: string): boolean {
  loadInstanceCooldowns()
  const key = instanceOrigin(hostOrUrl)
  const until = instanceCooldownUntil.get(key)
  if (until === undefined) return false
  if (until > Date.now()) return true
  instanceCooldownUntil.delete(key)
  persistInstanceCooldowns()
  return false
}

/** Skip a public host for a few minutes after it fails or blocks browser requests. */
function coolDownInstance(hostOrUrl: string): void {
  loadInstanceCooldowns()
  const key = instanceOrigin(hostOrUrl)
  const now = Date.now()
  instanceCooldownUntil.set(key, now + INSTANCE_COOLDOWN_MS)
  if (instanceCooldownUntil.size > 32) {
    for (const [entry, until] of instanceCooldownUntil) {
      if (until <= now) instanceCooldownUntil.delete(entry)
    }
  }
  persistInstanceCooldowns()
}

/** Delay before the single retry of a transient external lookup failure. */
const RETRY_DELAY_MS = 250

/** Wait, but end early when the caller cancels the lookup. */
function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal?.addEventListener('abort', finish, { once: true })
  })
}

/**
 * GET + parse, with a hard timeout. Any failure — offline, CORS, an error payload — resolves null.
 * An optional `signal` lets a caller cancel the request too: aborting it (a superseded search, a
 * losing race) resolves null immediately instead of waiting out the timeout. External calls retry
 * once on a transient failure (network, timeout, 5xx / 429) so a single blip does not empty the
 * results. When `instance` is given, a real failure puts that public host into a short cooldown,
 * so later lookups skip it quietly instead of repeating noisy failed requests. A caller abort is
 * not a failure: it never counts, cools a host down, or logs a `http:fail` line.
 */
async function getJson<T>(
  url: string,
  timeoutMs = TIMEOUT_MS,
  signal?: AbortSignal,
  instance?: string,
): Promise<T | null> {
  if (signal?.aborted) return null
  if (instance && isInstanceCooling(instance)) return null
  const startedAt = Date.now()
  const external = /^https?:\/\//i.test(url)
  const hostLabel = (() => {
    try {
      return new URL(url).host
    } catch {
      return url.slice(0, 80)
    }
  })()
  const logHttpFailure = (step: string, extra: Record<string, unknown> = {}) => {
    trace('http:fail', { step, host: hostLabel, ms: Date.now() - startedAt, ...extra })
  }
  const noteNetworkFailure = () => {
    networkFailures++
    if (instance) coolDownInstance(instance)
  }
  const coolDownOnStatus = (status?: number) => {
    if (!instance) return
    if (
      status === undefined ||
      status === 401 ||
      status === 403 ||
      status === 404 ||
      status === 410 ||
      status === 429 ||
      status >= 500
    ) {
      coolDownInstance(instance)
    }
  }
  if (external && Date.now() < proxyDownUntil) {
    logHttpFailure('/api/proxy', { reason: 'relay is in cooldown after earlier failure' })
    noteNetworkFailure()
    return null
  }
  const maxAttempts = external ? 2 : 1
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) return null
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    // A transient failure that is worth one retry before reporting the lookup as failed.
    let retryStep: string | null = null
    let retryStatus: number | undefined
    let retryExtra: Record<string, unknown> = {}
    try {
      // External provider calls go through the same-origin relay; backend routes are already local.
      const requestUrl = external ? `${PROXY_ENDPOINT}?url=${encodeURIComponent(url)}` : url
      const res = await fetch(requestUrl, { signal: controller.signal, headers: { Accept: 'application/json' } })
      if (!res.ok) {
        // A missing relay route (static host) answers with an HTML page or 405/501: stop asking it
        // for a while. A JSON error body came from the relay itself (an upstream 4xx/5xx).
        if (external) {
          const errorType = res.headers.get('content-type') ?? ''
          if (!/json/i.test(errorType) || res.status === 405 || res.status === 501) {
            logHttpFailure('http', { status: res.status })
            proxyDownUntil = Date.now() + PROXY_DOWN_MS
            noteNetworkFailure()
            return null
          }
        }
        if (res.status === 429 || res.status >= 500) {
          retryStep = 'http'
          retryStatus = res.status
          retryExtra = { status: res.status }
        } else {
          logHttpFailure('http', { status: res.status })
          noteNetworkFailure()
          coolDownOnStatus(res.status)
          return null
        }
      } else {
        const contentType = res.headers.get('content-type') ?? ''
        if (external && !/json/i.test(contentType)) {
          // The host answered with a page (for example an SPA fallback) instead of the relay JSON.
          logHttpFailure('/api/proxy', { reason: 'non-JSON response', status: res.status, contentType })
          proxyDownUntil = Date.now() + PROXY_DOWN_MS
          noteNetworkFailure()
          return null
        }
        let data: (T & { error?: unknown }) | null
        try {
          data = (await res.json()) as (T & { error?: unknown }) | null
        } catch {
          retryStep = 'json-parse'
          retryExtra = { status: res.status }
          data = null
          if (!external) {
            logHttpFailure('json-parse', { status: res.status })
            noteNetworkFailure()
            return null
          }
        }
        if (retryStep === null) {
          if (!data || typeof data !== 'object') {
            logHttpFailure('empty-body', { status: res.status })
            return null
          }
          // The same-origin relay wraps upstream failures inside HTTP 200: retry transient ones
          // and put a dead/gone mirror (404 / 410 / 5xx / timeout) into its long cooldown.
          if ('proxyError' in data && (data as { proxyError?: unknown }).proxyError === true) {
            const upstreamStatus = (data as { status?: unknown }).status
            const statusNumber = typeof upstreamStatus === 'number' ? upstreamStatus : undefined
            const errorText = String((data as { error?: unknown }).error ?? 'proxyError')
            if (statusNumber === undefined || statusNumber === 429 || statusNumber >= 500) {
              retryStep = '/api/proxy'
              retryStatus = statusNumber
              retryExtra = { status: statusNumber ?? null, error: errorText }
            } else {
              logHttpFailure('/api/proxy', { status: statusNumber, error: errorText })
              noteNetworkFailure()
              coolDownOnStatus(statusNumber)
              return null
            }
          } else if ('error' in data) {
            // These APIs signal "not found" with HTTP 200 and an `error` body rather than a 4xx status.
            logHttpFailure('provider-error-body', { error: String((data as { error?: unknown }).error).slice(0, 140) })
            return null
          } else {
            return data
          }
        }
      }
    } catch (err) {
      // A losing race or user cancellation aborts the request; that is not a dead host.
      if (signal?.aborted && !timedOut) return null
      retryStep = timedOut ? 'timeout' : 'network'
      retryExtra = {
        timedOut,
        error: String((err as { message?: string })?.message ?? err).slice(0, 140),
      }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    if (attempt < maxAttempts && retryStep) {
      await delay(RETRY_DELAY_MS, signal)
      continue
    }
    if (signal?.aborted) return null
    logHttpFailure(retryStep ?? 'network', retryExtra)
    noteNetworkFailure()
    coolDownOnStatus(retryStatus)
    return null
  }
  return null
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
  // Skip public hosts that failed recently; when every host is cooling, fail quietly at once.
  const healthy = hosts.filter((host) => !isInstanceCooling(host))
  if (healthy.length === 0 || signal?.aborted) return null
  const controllers = healthy.map(() => new AbortController())
  const timers = controllers.map((controller) =>
    setTimeout(() => controller.abort('timeout'), MIRROR_TIMEOUT_MS),
  )
  const onOuterAbort = () => controllers.forEach((controller) => controller.abort())
  signal?.addEventListener('abort', onOuterAbort)
  try {
    return await Promise.any(
      healthy.map(async (host, i) => {
        const value = await run(host, controllers[i].signal)
        if (value === null) throw new Error('no result')
        return { host, value }
      }),
    )
  } catch {
    return null
  } finally {
    for (const timer of timers) clearTimeout(timer)
    for (const controller of controllers) controller.abort('race')
    signal?.removeEventListener('abort', onOuterAbort)
  }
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
  id?: number
  name?: string
}

interface DeezerAlbum {
  title?: string
  cover_xl?: string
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
  artistId?: number
  artistName?: string
  trackName?: string
  previewUrl?: string
  trackTimeMillis?: number
  artworkUrl100?: string
  /** ISO-8601 release timestamp supplied by the iTunes catalogue. */
  releaseDate?: string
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
  const artwork = hit.artworkUrl100?.replace('100x100bb', '600x600bb')
  const parsedRelease = hit.releaseDate ? Date.parse(hit.releaseDate) : NaN
  return sanitizeTrack({
    id,
    title: hit.trackName,
    artist: hit.artistName ?? t('fallback.unknownArtist'),
    src: hit.previewUrl,
    artwork: artwork?.startsWith('https://') ? artwork : defaultCover(id),
    duration: hit.trackTimeMillis && hit.trackTimeMillis > 0 ? Math.round(hit.trackTimeMillis / 1000) : undefined,
    online: true,
    ...(hit.artistId ? { artistId: `itunes:${hit.artistId}` } : {}),
    ...(Number.isFinite(parsedRelease) && parsedRelease > 0 ? { releaseDate: parsedRelease } : {}),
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
  const artwork = dz.album?.cover_xl || dz.album?.cover_big || dz.album?.cover_medium
  return sanitizeTrack({
    id,
    title: dz.title,
    artist: dz.artist?.name ?? t('fallback.unknownArtist'),
    src: dz.preview,
    artwork: artwork?.startsWith('https://') ? artwork : defaultCover(id),
    // Deezer reports the *full* song length, not the 30-second preview's. Keeping it lets the
    // lrclib.net lookup match on the real duration and the full-length resolver verify the
    // matching YouTube video's length against the official track duration.
    duration: dz.duration && dz.duration > 0 ? dz.duration : undefined,
    online: true,
    ...(dz.artist?.id ? { artistId: `deezer:${dz.artist.id}` } : {}),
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
 * New Releases shelf: uses the existing iTunes Search catalogue because its song rows carry a real
 * ISO `releaseDate`. Queries up to four preferred artist names, keeps only rows whose artist matches
 * the requested artist, and sorts newest first. When no preferred artist yields a dated release it
 * falls back to iTunes' general recent-music search; dated rows are never synthesized. Results are
 * cached with the same tiers as other online lookups.
 */
const NEW_RELEASE_TTL_MS = 30 * 60 * 1000

/** Day bucket (local date), so a new day never reuses yesterday's cached shelf. */
function releaseDayBucket(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/**
 * New Releases shelf: uses the iTunes Search catalogue because its song rows carry a real ISO
 * `releaseDate`. Each preferred artist is queried with the plain name AND with the current year,
 * because iTunes ranks by relevance and the plain name alone keeps returning the same top-20
 * catalogue forever. All rows then merge, keep only verified artist matches with a real release
 * date, drop songs already outside the recent window, dedupe by song and sort newest first.
 *
 * The cache key includes today's date, so the shelf refreshes cleanly each day instead of
 * sticking to old entries. Stale entries revalidate; failures fall back to the previous list.
 */
export async function searchNewReleases(
  preferredArtists: string[],
  limit = 10,
  signal?: AbortSignal,
): Promise<Track[]> {
  const artists = Array.from(new Set(preferredArtists.map((name) => name.trim()).filter(Boolean))).slice(0, 4)
  const year = new Date().getFullYear()
  const day = releaseDayBucket()
  const key = `new-releases:v2:${day}:${limit}:${artists.join('|').toLowerCase()}`
  const hit = peek<Track[]>(key, NEW_RELEASE_TTL_MS)
  if (hit && !hit.stale) return hit.value

  const load = async (requestSignal?: AbortSignal): Promise<Track[]> => {
    let picks: Track[] = []
    if (artists.length > 0) {
      // Plain name, current year and recent-single wording widen the relevance page so fresh
      // releases surface instead of the same old top-20 songs every time.
      const requests = artists.flatMap((name) => [
        itunesSearch(name, 50, requestSignal).then((rows) => ({ expected: name, rows })),
        itunesSearch(`${name} ${year}`, 25, requestSignal).then((rows) => ({ expected: name, rows })),
        itunesSearch(`${name} new single`, 15, requestSignal).then((rows) => ({ expected: name, rows })),
      ])
      const settled = await Promise.allSettled(requests)
      for (const result of settled) {
        if (result.status !== 'fulfilled') continue
        const { expected, rows } = result.value
        for (const track of rows) {
          if (typeof track.releaseDate !== 'number' || !Number.isFinite(track.releaseDate)) continue
          // Ignore far-future placeholder dates providers sometimes report.
          if (track.releaseDate > Date.now() + 7 * 24 * 60 * 60 * 1000) continue
          if (!artistMatchesExpected(track.artist, expected)) continue
          picks.push(track)
        }
      }
    }
    if (picks.length === 0) {
      const fallback = await itunesSearch(`new music releases ${year}`, 30, requestSignal).catch(() => [])
      picks = fallback.filter(
        (track) => typeof track.releaseDate === 'number' && Number.isFinite(track.releaseDate),
      )
    }
    if (picks.length === 0) return []
    picks.sort((a, b) => (b.releaseDate ?? 0) - (a.releaseDate ?? 0))
    return normalizeResults(picks, limit, '')
  }

  if (signal?.aborted) return []
  // Stale-while-revalidate for a cached shelf: paint the old list now and refresh in the background.
  if (hit && !signal) {
    void load()
      .then((tracks) => {
        if (tracks.length > 0) put(key, tracks)
      })
      .catch(() => undefined)
    return hit.value
  }
  const tracks = await load(signal).catch(() => hit?.value ?? [])
  if (signal?.aborted) return hit?.value ?? []
  if (tracks.length > 0) put(key, tracks)
  return tracks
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
    const marked = [...deezer, ...itunes].map((track): Track => ({ ...track, isShortPreview: true }))
    return normalizeResults(marked, limit, query)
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

/** Largest https artwork URL an Audius row carries, if any. */
function audiusArtwork(artwork: Record<string, string> | null | undefined): string | undefined {
  if (!artwork) return undefined
  for (const key of ['1000x1000', '480x480', '640x640', 'large', 'medium', '150x150', 'small']) {
    const value = artwork[key]
    if (typeof value === 'string' && value.startsWith('https://')) return value
  }
  for (const value of Object.values(artwork)) {
    if (typeof value === 'string' && value.startsWith('https://')) return value
  }
  return undefined
}

function audiusToTrack(host: string, tr: AudiusTrack): Track | null {
  if (!tr.id || !tr.title || tr.is_delete || tr.is_streamable === false) return null
  const id = `au-${tr.id}`
  const cover = audiusArtwork(tr.artwork)
  return sanitizeTrack({
    id,
    title: tr.title,
    artist: tr.user?.name ?? tr.user?.handle ?? t('fallback.unknownArtist'),
    // The stream endpoint redirects to the content node; the audio element follows it for us.
    src: `${host}/v1/tracks/${tr.id}/stream?app_name=${AUDIUS_APP}`,
    // Keep the provider's real release cover; the generated cover is only a last resort.
    artwork: cover ?? defaultCover(id),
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
  rawTitle?: string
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

/** Real artwork URL a hub provider row carries, else the YouTube still for its video id. */
function hubArtwork(videoId: string, thumbnail?: string, thumbs?: { url?: string; width?: number }[]): string | undefined {
  const direct = typeof thumbnail === 'string' && /^https?:\/\//i.test(thumbnail) ? thumbnail : undefined
  if (direct) return direct
  let best: { url?: string; width?: number } | undefined
  for (const thumb of thumbs ?? []) {
    if (!thumb.url || !/^https?:\/\//i.test(thumb.url)) continue
    if (!best || (thumb.width ?? 0) > (best.width ?? 0)) best = thumb
  }
  if (best?.url) return best.url
  // Sharpest 16:9 still first; <Artwork> steps down to hq720/mqdefault if maxres is missing.
  return /^[\w-]{11}$/.test(videoId) ? `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg` : undefined
}

/**
 * Hub row mapper: keeps the provider's real thumbnail and parses the show / episode marker from
 * the raw upload title, so multi-part shows group into one series card with real artwork.
 */
function hubToTrack(track: BackendTrack): Track | null {
  if (!track.videoId || !track.title) return null
  const id = `yt-${track.videoId}`
  const raw = track.rawTitle || track.title
  const info = parseEpisodeInfo(raw, track.artist)
  const artwork = hubArtwork(track.videoId, track.thumbnail, undefined) ?? defaultCover(id)
  return sanitizeTrack({
    id,
    title: track.title,
    artist: track.artist || 'YouTube',
    src: `${API_BASE}/stream?id=${track.videoId}`,
    artwork,
    duration: track.duration && track.duration > 0 ? track.duration : undefined,
    online: true,
    ...(info
      ? {
          series: info.series,
          ...(info.episode !== null ? { episode: info.episode } : {}),
          ...(info.episodeTitle ? { episodeTitle: info.episodeTitle } : {}),
        }
      : {}),
  })
}

/** Hub mapper for an Invidious / Piped search entry: real thumbnail + episode metadata. */
function hubEntryToTrack(entry: YouTubeEntry): Track | null {
  const id = entry.videoId
  if (!id || !VIDEO_ID.test(id) || !entry.title) return null
  const trackId = `yt-${id}`
  const { title, artist } = parseTrackTitle(entry.title, entry.channel)
  const info = parseEpisodeInfo(entry.title, entry.channel)
  const artwork = hubArtwork(id, undefined, entry.thumbnails) ?? defaultCover(trackId)
  return sanitizeTrack({
    id: trackId,
    title,
    artist,
    src: backendStreamUrl(id),
    artwork,
    duration: typeof entry.duration === 'number' && entry.duration > 0 ? Math.round(entry.duration) : undefined,
    online: true,
    ...(info
      ? {
          series: info.series,
          ...(info.episode !== null ? { episode: info.episode } : {}),
          ...(info.episodeTitle ? { episodeTitle: info.episodeTitle } : {}),
        }
      : {}),
  })
}

/** YouTube search through the local backend. `null` means the backend is unavailable. */
async function backendSearch(
  query: string,
  limit: number,
  signal?: AbortSignal,
  targetDuration = 0,
  category = false,
  hub = false,
): Promise<Track[] | null> {
  const params = new URLSearchParams({ q: query, limit: String(limit) })
  if (targetDuration > 0) params.set('duration', String(Math.round(targetDuration)))
  if (category) params.set('category', '1')
  // Hub lookups keep long-form / non-music rows, so the backend must skip the music-only filter.
  if (hub) params.set('hub', '1')
  const data = await getJson<{ tracks?: BackendTrack[] }>(
    `${API_BASE}/search?${params}`,
    BACKEND_TIMEOUT_MS,
    signal,
  )
  if (!Array.isArray(data?.tracks)) return null
  return data.tracks
    .map(hub ? hubToTrack : backendToTrack)
    .filter((t): t is Track => t !== null)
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
  // Pass the UI language so a direct audio link gets a localized fallback label.
  const language = uiLanguageTag()
  const data = await getJson<{ name?: string; tracks?: ResolvedApiTrack[] }>(
    `${API_BASE}/resolve?q=${encodeURIComponent(input)}&lang=${encodeURIComponent(language)}`,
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
      const data = await getJson<InvidiousVideo>(
        `${host}/api/v1/videos/${id}?local=true`,
        MIRROR_TIMEOUT_MS,
        attempt,
        host,
      )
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
      const data = await getJson<PipedStreams>(`${host}/streams/${id}`, MIRROR_TIMEOUT_MS, attempt, host)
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
  description?: unknown
  descriptionSnippet?: unknown
  tags?: unknown
}

interface PipedSearchItem {
  url?: string
  title?: string
  uploaderName?: string
  duration?: number
  thumbnail?: string
  views?: number
  description?: unknown
  descriptionSnippet?: unknown
  tags?: unknown
}

/** Flatten any provider text shape (string, array, rich-text runs) into plain text. */
function providerText(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(providerText).filter(Boolean).join(' ')
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return [record.text, record.simpleText, record.runs].map(providerText).filter(Boolean).join(' ')
  }
  return ''
}

/** Description snippet and tags when the provider exposes them. */
function providerExtras(item: {
  description?: unknown
  descriptionSnippet?: unknown
  tags?: unknown
}): Pick<YouTubeEntry, 'description' | 'tags'> {
  const description = [providerText(item.description), providerText(item.descriptionSnippet)]
    .filter(Boolean)
    .join(' ')
    .trim()
  let tags: string[] | undefined
  if (Array.isArray(item.tags)) {
    const list = item.tags.map(providerText).map((tag) => tag.trim()).filter(Boolean)
    if (list.length > 0) tags = list
  } else {
    const text = providerText(item.tags).trim()
    if (text) tags = text.split(/[,|]+/).map((tag) => tag.trim()).filter(Boolean)
  }
  return { description: description || undefined, tags }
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
    ...providerExtras(item),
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
      const seen = new Set<string>()
      const entries: YouTubeEntry[] = []
      // Fetch page by page and stop at once when the instance fails or returns an empty page.
      for (let index = 0; index < pages; index++) {
        if (attempt.aborted || signal?.aborted || entries.length >= ask) break
        const page = await getJson<InvidiousSearchItem[]>(
          `${host}/api/v1/search?q=${encodeURIComponent(query)}&type=video&sort_by=relevance&page=${index + 1}`,
          MIRROR_TIMEOUT_MS,
          attempt,
          host,
        )
        if (!Array.isArray(page) || page.length === 0) break
        for (const item of page) {
          const entry = invidiousItemToEntry(item)
          if (!entry.videoId || seen.has(entry.videoId)) continue
          seen.add(entry.videoId)
          entries.push(entry)
          if (entries.length >= ask) break
        }
      }
      return entries.length > 0 ? entries : null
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
    ...providerExtras(item),
  }
}

/** The Piped equivalent of `invidiousSearch`; its items carry `/watch?v=<id>` links. */
async function pipedSearch(query: string, limit: number, signal?: AbortSignal): Promise<YouTubeEntry[]> {
  const ask = Math.min(limit * 3, 100)
  const path = `/search?q=${encodeURIComponent(query)}&filter=videos`
  const winner = await firstSuccess(
    prefer(PIPED_INSTANCES, pipedPreferred),
    async (host, attempt) => {
      const data = await getJson<PipedSearchResponse>(`${host}${path}`, MIRROR_TIMEOUT_MS, attempt, host)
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
 * Raw YouTube search rows for the ambient music-video picker. Unlike `youtubeSearch`, titles,
 * channels, durations and view counts stay intact with no audio ranking applied, so the caller can
 * apply its own strict clip eligibility rules.
 */
export async function searchYouTubeVideoEntries(
  query: string,
  limit = 12,
  signal?: AbortSignal,
): Promise<YouTubeEntry[]> {
  if (signal?.aborted) return []
  return firstNonEmpty([invidiousSearch(query, limit, signal), pipedSearch(query, limit, signal)])
}

/**
 * Hub lookup for podcasts, audiobooks and cartoon songs. Unlike `searchOnline`, these rows keep
 * long-form and non-song uploads — the normal music filter would drop them by design. Raw public
 * YouTube rows are mapped straight to playable `yt-<id>` tracks; the local backend is the fallback
 * when the public providers are unreachable. Returns an empty list (never throws) on failure.
 */
export async function searchHubTracks(query: string, limit = 12, signal?: AbortSignal): Promise<Track[]> {
  if (signal?.aborted) return []
  let tracks: Track[] = []
  try {
    // Same-origin backend first; public mirrors (through the relay) only fill in when it is absent.
    if (await backendAvailable()) {
      tracks = (await backendSearch(query, limit, signal, 0, false, true)) ?? []
    }
    if (tracks.length === 0) {
      const entries = await firstNonEmpty([invidiousSearch(query, limit, signal), pipedSearch(query, limit, signal)])
      tracks = entries.map(hubEntryToTrack).filter((track): track is Track => track !== null)
    }
  } catch {
    return []
  }
  if (signal?.aborted) return []
  const seen = new Set<string>()
  const out: Track[] = []
  for (const track of tracks) {
    const clean = sanitizeTrack(track)
    if (!clean || seen.has(clean.id)) continue
    seen.add(clean.id)
    out.push(clean)
    if (out.length >= limit) break
  }
  return out
}

export interface HubSearchResult {
  tracks: Track[]
  /** True when nothing came back because the network or every provider failed. */
  failed: boolean
}

/**
 * Hub lookup with an explicit failure flag. Same providers as `searchHubTracks`, but reports
 * `failed: true` when the result is empty because the device is offline or every provider request
 * failed, so the Hub can tell a real empty search apart from an outage and fall back to local items.
 */
export async function searchHubChecked(
  query: string,
  limit = 12,
  signal?: AbortSignal,
): Promise<HubSearchResult> {
  if (signal?.aborted) return { tracks: [], failed: false }
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  if (offline) return { tracks: [], failed: true }
  const failuresBefore = networkFailures
  let tracks: Track[] = []
  try {
    // Same-origin backend first; public mirrors (through the relay) only fill in when it is absent.
    if (await backendAvailable()) {
      tracks = (await backendSearch(query, limit, signal, 0, false, true)) ?? []
    }
    if (tracks.length === 0 && !signal?.aborted) {
      const entries = await firstNonEmpty([invidiousSearch(query, limit, signal), pipedSearch(query, limit, signal)])
      tracks = entries.map(hubEntryToTrack).filter((track): track is Track => track !== null)
    }
  } catch {
    tracks = []
  }
  if (signal?.aborted) return { tracks: [], failed: false }
  const seen = new Set<string>()
  const out: Track[] = []
  for (const track of tracks) {
    const clean = sanitizeTrack(track)
    if (!clean || seen.has(clean.id)) continue
    seen.add(clean.id)
    out.push(clean)
    if (out.length >= limit) break
  }
  const failed = out.length === 0 && networkFailures > failuresBefore
  return { tracks: out, failed }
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
  category = false,
): Promise<Track[]> {
  // Invidious and Piped run side by side: whichever family answers with usable rows first wins, so
  // a slow Invidious race never adds its whole timeout before Piped is even asked.
  const entries = await firstNonEmpty([invidiousSearch(query, limit, signal), pipedSearch(query, limit, signal)])
  const ranked = rankEntries(entries, query, limit, targetDuration, { category })
  return ranked.map(youtubeEntryToTrack).filter((t): t is Track => t !== null)
}

/**
 * A YouTube playlist link -> its videos as playable tracks. The public Invidious playlist endpoint
 * is tried first (it hands back the video list directly), then Piped. Used when a pasted link has a
 * `list=` id but no single video id, so a playlist import no longer fails outright.
 */
async function youtubePlaylistTracks(listId: string): Promise<ImportResult | null> {
  for (const host of prefer(INVIDIOUS_INSTANCES, invidiousPreferred)) {
    if (isInstanceCooling(host)) continue
    const data = await getJson<InvidiousPlaylist>(
      `${host}/api/v1/playlists/${listId}`,
      TIMEOUT_MS,
      undefined,
      host,
    )
    const videos = data?.videos
    if (!Array.isArray(videos) || videos.length === 0) continue
    const tracks = videos.map(invidiousItemToEntry).map(youtubeEntryToTrack).filter((t): t is Track => t !== null)
    if (tracks.length > 0) {
      return { name: data?.title ?? t('fallback.youtubePlaylist'), tracks: normalizeResults(tracks, tracks.length, '') }
    }
  }
  for (const host of prefer(PIPED_INSTANCES, pipedPreferred)) {
    if (isInstanceCooling(host)) continue
    const data = await getJson<PipedPlaylist>(
      `${host}/playlists/${listId}`,
      TIMEOUT_MS,
      undefined,
      host,
    )
    const streams = data?.relatedStreams
    if (!Array.isArray(streams) || streams.length === 0) continue
    const tracks = streams
      .map(pipedItemToEntry)
      .filter((e): e is YouTubeEntry => e !== null)
      .map(youtubeEntryToTrack)
      .filter((t): t is Track => t !== null)
    if (tracks.length > 0) {
      return { name: data?.name ?? t('fallback.youtubePlaylist'), tracks: normalizeResults(tracks, tracks.length, '') }
    }
  }
  return null
}

/** Re-exported for `store/search.ts`; the parser now lives in the shared `youtubeFilter` module. */
export { youtubeVideoId }

/** Resolve a YouTube link to a single, full-length, playable track. */
export async function resolveYouTube(input: string): Promise<ImportResult | null> {
  const id = youtubeVideoId(input)
  if (!id) return null
  // Local backend (reliable, non-expiring) and the public instance families all run side by side:
  // the first usable track wins instead of paying each provider's timeout one after another.
  const attempts: Array<Promise<Track | null>> = [
    backendAvailable()
      .then((ok) => (ok ? backendVideo(id) : null))
      .catch(() => null),
    invidiousTrack(id).catch(() => null),
    pipedTrack(id).catch(() => null),
  ]
  let track: Track | null = null
  try {
    track = await Promise.any(
      attempts.map((task) =>
        task.then((value) => {
          if (!value) throw new Error('no track')
          return value
        }),
      ),
    )
  } catch {
    track = null
  }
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
   * Skip the parallel Deezer / iTunes metadata search. Used by discovery mixes and the full-length
   * resolver, which only need the YouTube provider pool.
   */
  skipOracles?: boolean
  /**
   * Return full-length provider rows only: do not fall back to the 30-second Deezer / iTunes
   * preview catalogues when the full-length providers fail or return nothing.
   */
  fullLengthOnly?: boolean
  /** Skip the free metadata catalogue search and use only the existing provider chain. */
  skipMetadata?: boolean
  /**
   * Discovery / category mode: the query describes a section ("uzbek pop hits", "romantic love
   * songs"), so provider rows do not need its literal words in their title. Direct user searches
   * leave this off and keep strict artist/title matching.
   */
  category?: boolean
}

/** Apply admin title / artist / cover edits to search output, whatever the cache or provider held. */
async function searchOnlineRaw(
  query: string,
  limit = PAGE_LIMIT,
  signal?: AbortSignal,
  targetDuration = 0,
  options: SearchOptions = {},
): Promise<Track[]> {
  const key = searchCacheKey(query, limit, targetDuration, options)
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
    // Never cache an empty answer: a provider outage or timeout must not poison the query for
    // the full cache lifetime and turn later play attempts into instant misses.
    if (tracks.length > 0) put(key, tracks)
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

/** How long the catalogue cover lookup may take before it quietly returns nothing. */
const ARTWORK_LOOKUP_TIMEOUT_MS = 3500

/**
 * Real cover lookup for a track that has no usable artwork: asks the Deezer and iTunes metadata
 * catalogues for the same song (matched by normalized title + artist) and returns the best usable
 * cover URL they hold. It never returns a generated cover and never throws; offline or a slow
 * provider returns undefined so the caller keeps its existing fallback.
 */
export async function searchOnlineArtwork(
  track: Track,
  signal?: AbortSignal,
): Promise<string | undefined> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return undefined
  if (signal?.aborted) return undefined
  const { title, artist } = cleanTrackMetadata(track.title, track.artist)
  if (!title) return undefined
  const query = [artist, title].filter(Boolean).join(' ').trim()
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = globalThis.setTimeout(() => controller.abort(), ARTWORK_LOOKUP_TIMEOUT_MS)
  try {
    const [deezer, itunes] = await Promise.all([
      searchTracks(query, 6, controller.signal).catch(() => [] as Track[]),
      itunesSearch(query, 6, controller.signal).catch(() => [] as Track[]),
    ])
    if (controller.signal.aborted) return undefined
    const pool = [...deezer, ...itunes]
    // A bare copy without its own artwork or album, so the matcher only scores the fresh catalogue
    // rows by normalized title + artist (primary-artist overlap covers collaboration credits).
    const bare: Track = { id: track.id, title: track.title, artist: track.artist, src: track.src }
    return findFallbackArtwork(bare, pool, {})
  } catch {
    return undefined
  } finally {
    globalThis.clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** Search online, with current admin edits applied to every returned track. */
export async function searchOnline(
  query: string,
  limit = PAGE_LIMIT,
  signal?: AbortSignal,
  targetDuration = 0,
  options: SearchOptions = {},
): Promise<Track[]> {
  const tracks = await searchOnlineRaw(query, limit, signal, targetDuration, options)
  return tracks.map(applyOverride).filter((track) => !isTrackArtistDeleted(track.artist))
}

/**
 * Search with an explicit failure flag for the search UI. Same provider chain as `searchOnline`, but
 * reports `failed: true` when the query produced nothing because the providers/network failed (as
 * opposed to a genuine empty result).
 */
async function searchOnlineCheckedRaw(
  query: string,
  signal?: AbortSignal,
): Promise<{ tracks: Track[]; failed: boolean }> {
  const key = searchCacheKey(query, PAGE_LIMIT, 0, {})
  const hit = peek<Track[]>(key, SEARCH_TTL_MS)
  if (hit && !hit.stale) return { tracks: hit.value, failed: false }
  const failuresBefore = networkFailures
  const load = async (requestSignal?: AbortSignal): Promise<{ tracks: Track[]; failed: boolean }> => {
    try {
      const tracks = await runSearch(query, PAGE_LIMIT, requestSignal, 0, {})
      if (requestSignal?.aborted) return { tracks: hit?.value ?? [], failed: false }
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      if (tracks.length === 0 && (offline || networkFailures > failuresBefore)) {
        return { tracks: hit?.value ?? [], failed: true }
      }
      if (tracks.length > 0) put(key, tracks)
      return { tracks, failed: false }
    } catch {
      return { tracks: hit?.value ?? [], failed: true }
    }
  }
  // Stale-while-revalidate: paint the stale rows at once and refresh in the background, exactly like
  // `searchOnlineRaw`, so a repeated query never blocks the search UI on the network. Shared in-flight
  // lookups also stop two components from issuing the same query twice.
  if (!signal) {
    let shared = checkedSearches.get(key)
    if (!shared) {
      shared = load()
        .then((result) => result)
        .finally(() => {
          checkedSearches.delete(key)
        })
      checkedSearches.set(key, shared)
    }
    if (hit) {
      void shared
      return { tracks: hit.value, failed: false }
    }
    return shared
  }
  return load(signal)
}

/** In-flight checked searches, so identical lookups share one network round-trip. */
const checkedSearches = new Map<string, Promise<{ tracks: Track[]; failed: boolean }>>()

/** Search online with a failure flag, with current admin edits applied to every returned track. */
export async function searchOnlineChecked(
  query: string,
  signal?: AbortSignal,
): Promise<{ tracks: Track[]; failed: boolean }> {
  const result = await searchOnlineCheckedRaw(query, signal)
  return {
    ...result,
    tracks: result.tracks.map(applyOverride).filter((track) => !isTrackArtistDeleted(track.artist)),
  }
}

/** In-flight searches by cache key, so two callers asking the same thing share one request. */
const inflightSearches = new Map<string, Promise<Track[]>>()

/** The cache key for a free-text lookup; size and target duration keep variants apart. */
function searchCacheKey(query: string, limit: number, targetDuration = 0, options: SearchOptions = {}): string {
  const durationPart = targetDuration > 0 ? `:${Math.round(targetDuration)}` : ''
  const flags = `${options.skipOracles ? ':fast' : ''}${options.skipMetadata ? ':yt' : ''}${options.fullLengthOnly ? ':full' : ''}${options.category ? ':cat' : ''}`
  return `search:${limit}${durationPart}${flags}:${query.trim().toLowerCase()}`
}

/**
 * The cached result for a query, or null on a miss — including a *stale* one, so a caller can paint
 * it at 0 ms and let `searchOnline` revalidate in the background.
 */
export function peekOnlineSearch(query: string, limit = PAGE_LIMIT, targetDuration = 0): Track[] | null {
  const cached = peek<Track[]>(searchCacheKey(query, limit, targetDuration), SEARCH_TTL_MS)?.value
  return cached ? cached.map(applyOverride).filter((track) => !isTrackArtistDeleted(track.artist)) : null
}

/** The widened queries an artist profile runs: the name itself plus clean-audio and catalogue terms. */
function artistQueries(name: string): string[] {
  // Clean-audio / Topic results come first so their studio uploads win the duplicate merge.
  return [`${name} official audio`, `${name} topic`, name, `${name} songs`]
}

/** Cache key for a widened artist-profile lookup, normalized so spelling/casing variants share one entry. */
function artistCacheKey(name: string, limit: number): string {
  return `artist:${limit}:${normalizeArtist(name) || name.trim().toLowerCase()}`
}

/**
 * Strict ownership filter for an artist profile. Only rows whose clean artist credit is exactly the
 * opened artist survive; repost / uploader channels, track-title fragments, generic compilation
 * junk and noisy uploads are dropped, so a cached or shared result set can never leak another
 * artist's tracks into this profile.
 */
function artistOwnedRows(name: string, rows: readonly Track[]): Track[] {
  const out: Track[] = []
  for (const row of rows) {
    const track = sanitizeTrack(row)
    if (!track) continue
    if (!artistMatchesExpected(track.artist, name)) continue
    if (isNonArtistName(track.artist) || isUploaderLikeArtist(track.artist)) continue
    if (!track.title || isGenericTrackTitle(track.title)) continue
    if (looksLikeTrackTitle(track.artist, track.title)) continue
    if (isNoisyUploadTitle(track.title, name)) continue
    out.push(track)
  }
  return out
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
  // An empty cached entry is never trusted: a provider outage or timeout must not hide an artist
  // for the whole cache window.
  if (hit && !hit.stale && hit.value.length > 0) {
    const owned = artistOwnedRows(name, hit.value)
    if (owned.length > 0) return owned.filter((track) => !isTrackArtistDeleted(track.artist))
  }
  if (!signal) {
    const shared = inflightSearches.get(key)
    if (shared) return shared
  }

  const providerPromises = artistQueries(name).map((query) => providerTracks(query, ARTIST_QUERY_LIMIT, signal))
  const metadataPromise = metadataCatalogSearch(name, ARTIST_QUERY_LIMIT, signal)
  const merged = Promise.allSettled([...providerPromises, metadataPromise]).then((settled) => {
    const providerRows: Track[] = []
    for (const result of settled.slice(0, providerPromises.length)) {
      if (result.status === 'fulfilled') providerRows.push(...result.value)
    }
    const metadataResult = settled[settled.length - 1]
    const metadataRows = metadataResult?.status === 'fulfilled' ? metadataResult.value : []
    // Strict artist attribution: only rows whose clean artist credit is exactly the opened artist
    // survive, and rows that read as a repost/uploader channel, a track-title fragment or generic
    // compilation junk are dropped so unrelated uploads can never ride along on the profile.
    const ownedProvider = artistOwnedRows(name, providerRows)
    const ownedMetadata = artistOwnedRows(name, metadataRows)
    const mergedTracks = normalizeResults(
      mergeMetadataWithProvider(ownedMetadata, ownedProvider),
      limit,
      name,
    ).filter((track) => artistMatchesExpected(track.artist, name))
    // Never cache an empty or partial outage result: the next visit must be able to try again.
    if (mergedTracks.length > 0) put(key, mergedTracks)
    return mergedTracks
  })
  let request = merged
  if (!signal) {
    request = request.finally(() => {
      inflightSearches.delete(key)
    })
    inflightSearches.set(key, request)
  }
  return request
    .catch(() => (hit && hit.value.length > 0 ? hit.value : []))
    .then((tracks) => tracks.map(applyOverride).filter((track) => !isTrackArtistDeleted(track.artist)))
}

/** The cached widened artist lookup, or null on a miss (including a stale or empty entry). */
export function peekArtistOnline(artistName: string): Track[] | null {
  const name = artistName.trim()
  if (!name) return null
  const cached = peek<Track[]>(artistCacheKey(name, ARTIST_PAGE_LIMIT), SEARCH_TTL_MS)?.value
  if (!cached || cached.length === 0) return null
  const owned = artistOwnedRows(name, cached)
  if (owned.length === 0) return null
  return owned.map(applyOverride).filter((track) => !isTrackArtistDeleted(track.artist))
}

/**
 * Let a primary provider finish inside `graceMs`; only when it is slow or empty does the fallback
 * provider run, racing it. The first non-empty answer wins, so a hung backend or lagging mirror can
 * never hold a search past the fallback's own timeout.
 */
function raceProvider(
  primary: () => Promise<Track[]>,
  fallback: () => Promise<Track[]>,
  graceMs: number,
  signal?: AbortSignal,
): Promise<Track[]> {
  if (signal?.aborted) return Promise.resolve([])
  return new Promise<Track[]>((resolve) => {
    let settled = false
    let primaryDone = false
    let fallbackStarted = false
    let fallbackDone = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const onAbort = () => finish([])
    const finish = (rows: Track[]) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(rows)
    }
    const maybeEmpty = () => {
      // Wait for the primary backend to settle instead of discarding a slow but successful
      // yt-dlp result just because the public fallback answered empty quickly.
      if (primaryDone && fallbackDone) finish([])
    }
    const runFallback = () => {
      if (fallbackStarted || settled) return
      fallbackStarted = true
      if (timer !== undefined) clearTimeout(timer)
      void fallback()
        .then((rows) => {
          fallbackDone = true
          if (rows.length > 0) finish(rows)
          else maybeEmpty()
        })
        .catch(() => {
          fallbackDone = true
          maybeEmpty()
        })
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    timer = setTimeout(runFallback, graceMs)
    void primary()
      .then((rows) => {
        primaryDone = true
        if (rows.length > 0) finish(rows)
        else runFallback()
      })
      .catch(() => {
        primaryDone = true
        runFallback()
      })
  })
}

/** How long the local yt-dlp backend may take before public providers race it. */
const BACKEND_RACE_GRACE_MS = 500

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
  category = false,
  fullLengthOnly = false,
): Promise<Track[]> {
  if (signal?.aborted) return []
  // Only ask the local extractor when its health probe says it is there: a static deploy otherwise
  // waits out the whole backend timeout on every single search.
  let youtube: Track[] = []
  if (await backendAvailable()) {
    // The fast yt-dlp backend still wins normally; when it runs slow, the public YouTube pool
    // (through the same-origin relay) races it instead of waiting out the whole backend timeout.
    youtube = await raceProvider(
      async () => (await backendSearch(query, limit, signal, targetDuration, category)) ?? [],
      () => youtubeSearch(query, limit, signal, targetDuration, category),
      BACKEND_RACE_GRACE_MS,
      signal,
    )
  } else {
    youtube = await youtubeSearch(query, limit, signal, targetDuration, category)
  }
  if (youtube.length > 0 || signal?.aborted) return youtube
  // Fallback catalogues race in parallel instead of one after another, so a dead Audius node or
  // slow Deezer/iTunes never adds its whole timeout in front of the others. A full-length-only
  // lookup (the full-length resolver) never falls back to the 30-second preview catalogues.
  if (fullLengthOnly) {
    return audiusSearch(query, limit, signal).catch(() => [] as Track[])
  }
  const [audius, deezer, itunes] = await Promise.all([
    audiusSearch(query, limit, signal).catch(() => [] as Track[]),
    searchTracks(query, limit, signal).catch(() => [] as Track[]),
    itunesSearch(query, limit, signal).catch(() => [] as Track[]),
  ])
  if (audius.length > 0) return audius
  return [...deezer, ...itunes]
}

/**
 * The search pipeline behind the cache. The free Deezer / iTunes metadata catalogues and the
 * YouTube provider chain run together through `Promise.allSettled`, so each can fail or time out
 * without blocking the other. Clean canonical metadata rows lead the result list; verified
 * full-length YouTube rows fill in and pair with matching metadata rows.
 */
async function runSearch(
  query: string,
  limit: number,
  signal?: AbortSignal,
  targetDuration = 0,
  options: SearchOptions = {},
): Promise<Track[]> {
  if (signal?.aborted) return []
  // Discovery mixes skip the catalogues: their provider pool is already relevance-ranked, and
  // waiting on metadata delays playback start for no gain.
  if (options.skipOracles) {
    const tracks = await providerTracks(
      query,
      limit,
      signal,
      targetDuration,
      options.category,
      options.fullLengthOnly === true,
    )
    return normalizeResults(tracks, limit, query)
  }
  // Category queries describe a section, not a song, so the literal metadata term filter would
  // reject every real track; skip it and use the provider chain in category mode.
  const metadataPromise = options.skipMetadata || options.category
    ? Promise.resolve<Track[]>([])
    : metadataCatalogSearch(query, METADATA_SEARCH_LIMIT, signal)
  const providerPromise = providerTracks(query, limit, signal, targetDuration, options.category)
  const [providerResult, metadataResult] = await Promise.allSettled([providerPromise, metadataPromise])
  const providerRaw = providerResult.status === 'fulfilled' ? providerResult.value : []
  const metadataRaw = metadataResult.status === 'fulfilled' ? metadataResult.value : []
  const provider = providerRaw.map(sanitizeTrack).filter((track): track is Track => track !== null)
  const metadata = metadataRaw.map(sanitizeTrack).filter((track): track is Track => track !== null)
  return normalizeResults(mergeMetadataWithProvider(metadata, provider), limit, query)
}

/**
 * The last pass every search result runs through before it is returned: clean each track's
 * metadata, drop the rows the sanitiser leaves empty or generic, and de-duplicate by the canonical
 * `normalizeArtist(artist)::normalizeCoreTitle(title)` key (durations within ~10s count as the same
 * recording) so the same song cannot appear twice under two noisy uploads. A derivative edit is only
 * kept distinct when the query explicitly asked for one ("… remix"), never to shadow the original.
 */
/** Whether two rows are the same song, including noisy or shortened variants with a different length. */
function variantsCollide(a: Track, b: Track, key: string, keepDerivative: boolean): boolean {
  if (trackIdentityKey(a.artist, a.title, keepDerivative) !== key) return false
  const da = a.duration ?? 0
  const db = b.duration ?? 0
  if (!da || !db || Math.abs(da - db) <= DUPLICATE_WINDOW_SECONDS) return true
  const noiseA = qualityMeta.get(a)?.noise ?? 0
  const noiseB = qualityMeta.get(b)?.noise ?? 0
  if (noiseA >= NOISE_MERGE_THRESHOLD || noiseB >= NOISE_MERGE_THRESHOLD) return true
  const shorter = Math.min(da, db)
  const longer = Math.max(da, db)
  return shorter < 60 || shorter / longer < 0.75
}

/**
 * The last pass every search result runs through before it is returned: clean each track's
 * metadata, drop the rows the sanitiser leaves empty or generic, and collapse duplicates by the
 * canonical `normalizeArtist(artist)::normalizeCoreTitle(title)` key. Within a duplicate group the
 * cleanest / official / standard-length row wins: noisy, lyric/clip, prefixed or shortened variants
 * are folded into it (or discarded when it already came first), whatever their duration. A
 * derivative edit is only kept distinct when the query explicitly asked for one.
 */
function normalizeResults(tracks: Track[], limit: number, query: string): Track[] {
  const keepDerivative = hasDerivativeEdit(query)
  const out: Track[] = []
  for (const track of tracks) {
    const clean = sanitizeTrack(track)
    if (!clean) continue
    const key = trackIdentityKey(clean.artist, clean.title, keepDerivative)
    let duplicateIndex = -1
    for (let i = 0; i < out.length; i++) {
      if (variantsCollide(out[i], clean, key, keepDerivative)) {
        duplicateIndex = i
        break
      }
    }
    if (duplicateIndex === -1) {
      out.push(clean)
      continue
    }
    if (qualityScore(clean, keepDerivative) > qualityScore(out[duplicateIndex], keepDerivative)) {
      out[duplicateIndex] = clean
    }
  }
  return out.slice(0, limit)
}

async function playlistTracks(id: string): Promise<ImportResult | null> {
  const data = await getJson<DeezerPlaylist>(`${DEEZER_API}/playlist/${id}`)
  if (!data) return null
  const rows = mapAll(data.tracks?.data)
  return { name: data.title ?? 'Playlist', tracks: normalizeResults(rows, rows.length, '') }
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
  let title = t('fallback.audioLink')
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '')
    title = last.replace(/\.[^.]+$/, '') || title
  } catch {
    /* keep the placeholder title */
  }
  let hash = 5381
  for (let i = 0; i < url.length; i++) hash = ((hash << 5) + hash + url.charCodeAt(i)) >>> 0
  const id = `web-${hash.toString(36)}`
  return { id, title, artist: t('fallback.directLink'), src: url, artwork: defaultCover(id), online: true }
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
