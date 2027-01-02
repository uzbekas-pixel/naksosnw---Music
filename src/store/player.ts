import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange } from '@/lib/accountScope'
import { engine } from '@/audio/engine'
import { audioGraphAllowed } from '@/audio/graph'
import { youtubeAudio } from '@/audio/youtube'
import { armPlaybackIntent, clearPlaybackIntent, isPlaybackWanted } from '@/audio/playbackIntent'
import { buildOrder, nextPosition, prevPosition, randomIndex, shuffled } from '@/audio/queue'
import {
  API_BASE,
  isPreviewTrack,
  isVideoGone,
  markBackendStreamFailed,
  resolveFullLengthDetailed,
  resolveStreamSrc,
  youtubeIdOf,
  type FullLengthStream,
} from '@/services/discovery'
import { fetchAutoplayTracks, MAX_ARTIST_RUN, type AutoplayOptions } from '@/services/autoplay'
import { isCuratedTrack } from '@/services/curation'
import { recordMonitorEvent } from '@/services/monitoring'
import { isShortTrack, SHORT_TRACK_MAX_SECONDS } from '@/services/shortTracks'
import { normalizeArtist, trackIdentityKey } from '@/services/trackMetadata'
import { findFallbackArtwork } from '@/services/trackArtwork'
import { applyOverride } from '@/services/trackOverrides'
import { detectLanguage, matchesLanguage, trackMatchesKeywords } from '@/services/trackLanguage'
import { acquireCachedUrl, releaseCachedUrl } from '@/services/offlineCache'
import { chainFrom } from '@/services/trackChains'
import type { TKey } from '@/lib/i18n'
import { useHistory } from '@/store/history'
import { useLibrary } from '@/store/library'
import { useProgress } from '@/store/progress'
import { useSleepTimer } from '@/store/sleepTimer'
import { useTrackWave } from '@/store/trackWave'
import type { PlayStatus, QueueContext, RepeatMode, Track } from '@/data/types'

interface PlayerState {
  // queue
  queue: Track[]            // tracks in their original order
  order: number[]           // play order (indices into queue)
  pos: number               // position inside `order`
  current: Track | null
  context: QueueContext | null
  // playback
  status: PlayStatus
  loading: boolean          // buffering / loading a new source
  /** Why the active source failed, as an i18n key — localised by the toast listener (see audio/init). */
  error: TKey | null
  /** True once error handling gave up advancing: the rest of the queue looks unplayable. */
  fatal: boolean
  /** Bumped on every handled failure, so a listener can react without comparing error strings. */
  errorSeq: number
  /** True while the current track is held at its position, waiting for the network to return. */
  offlinePaused: boolean
  /** Bumped whenever playback is held for the network, so a listener can show one quiet note. */
  offlineSeq: number
  // settings (persisted)
  shuffle: boolean
  repeat: RepeatMode
  volume: number
  muted: boolean
  /** Smart Autoplay: top the queue up with related online tracks when it runs out. */
  smartAutoplay: boolean
  /** True while a Smart Autoplay lookup is in flight (drives the queue-sheet indicator). */
  autoplayLoading: boolean
  /** Bounded queue snapshot written to storage; validated on rehydration, never read by the UI. */
  snapshot?: PersistedQueueSnapshot

  playQueue: (tracks: Track[], startIndex?: number, context?: QueueContext) => void
  shufflePlay: (tracks: Track[], context?: QueueContext) => void
  /** Insert a track right after the active queue position (starts playback when idle). */
  playNext: (track: Track) => void
  /** Append a track to the end of the active play order (starts playback when idle). */
  addToQueue: (track: Track) => void
  /** Jump to a position in the play order (an upcoming item plays immediately). */
  jumpToQueue: (orderPosition: number) => void
  /** Move an upcoming item up or down inside the play order; never crosses the active item. */
  moveInQueue: (orderPosition: number, delta: -1 | 1) => void
  /** Remove an upcoming item from the queue. The active track cannot be removed here. */
  removeFromQueue: (orderPosition: number) => void
  play: () => void
  pause: () => void
  togglePlay: () => void
  next: () => void
  prev: () => void
  /** True when the active subset queue can flow into the rest of the library (autoplay). */
  hasAutoplayContinuation: () => boolean
  /**
   * Dismiss a restricted source (search / playlist / album / artist …): drop its isolated queue and
   * hand playback back to the user's library, continuing with a library track when something was
   * already playing.
   */
  resetToLibrary: () => void
  seek: (seconds: number) => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  /** Turn Smart Autoplay on or off. */
  toggleSmartAutoplay: () => void
  setVolume: (v: number) => void
  toggleMute: () => void
  // called by engine event handlers
  handleEnded: () => void
  /**
   * Guard a freshly loaded stream duration: never play a 30-second preview in normal playback and
   * never keep a wrong/overlong upload running. Returns true when the reported length is accepted
   * for the progress bar.
   */
  handlePlaybackDuration: (duration: number) => boolean
  /** Report a dead source. `reason` is the i18n key naming the `MediaError`, rendered by the toast. */
  handleError: (reason: TKey) => void
  /** Recover a stalled/background-interrupted online stream at its current position. */
  recoverStream: () => void
  /** Reload the held track at its saved position after the network comes back (online event). */
  resumeAfterOffline: () => void
}

/** Verbose playback diagnostics stay off unless explicitly enabled for debugging. */
const traceEnabled = (): boolean => {
  try {
    return import.meta.env.VITE_PLAYBACK_TRACE === '1' || localStorage.getItem('monolith:debug-playback') === '1'
  } catch {
    return false
  }
}
/** Structured playback diagnostics: every load failure and skip decision is logged with a trace prefix. */
const trace = (event: string, data: Record<string, unknown>): void => {
  if (!traceEnabled()) return
  console.warn(`[playback-trace] ${event}`, { at: new Date().toISOString(), ...data })
}

/** Set/overwrite a single `retry` query parameter so repeated retries never stack `&retry=` values. */
function withRetryParam(url: string, value: number): string {
  try {
    const parsed = new URL(url, window.location.origin)
    parsed.searchParams.set('retry', String(value))
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return url
  }
}
/** Human-readable provider kind for trace logs. */
function sourceKind(track: Track): string {
  if (track.local) return 'local'
  if (track.id.startsWith('yt-')) return 'youtube'
  if (track.id.startsWith('dz-')) return 'deezer'
  if (track.id.startsWith('it-')) return 'itunes'
  if (track.id.startsWith('au-')) return 'audius'
  return 'web'
}
const traceTrack = (track: Track) => ({
  id: track.id,
  title: track.title,
  artist: track.artist,
  source: sourceKind(track),
  duration: track.duration,
  src: track.src?.slice(0, 120),
})
/** When the active load started, for failure elapsed-time logs. */
let loadStartedAt = Date.now()
/**
 * Hard startup/buffering bound: no track may sit in a silent loading state longer than this.
 * The watchdog is armed on every load attempt and disarmed only by real playback progress
 * (advancing time from the audio element or the hidden iframe). If neither source produces
 * progress in this window, the attempt is cancelled and recovered or surfaced as an error.
 */
const STARTUP_WATCHDOG_MS = 11_000
let watchdogTimer = 0
/** Final audio position last seen advancing, and when it last advanced. */
let lastAdvanceTime = -1
let lastAdvanceAt = 0
/** Called by the audio layer whenever real playback progress happens (engine or iframe timeupdate). */
export const notePlaybackProgress = (time: number): void => {
  if (!Number.isFinite(time)) return
  if (time > lastAdvanceTime + 0.05) {
    lastAdvanceTime = time
    lastAdvanceAt = Date.now()
  }
}

let errorStreak = 0 // consecutive failed tracks; stops auto-skip from looping forever
/** Track id already skipped for reporting a 30-second stream, so one load cannot skip twice. */
let shortSkipHandledFor = ''
/** Track id that already tried to re-resolve a full-length source after a short stream loaded. */
let shortUpgradeAttemptedFor = ''
/** Track id that already rejected a stream whose duration is far longer than the song. */
let durationMismatchHandledFor = ''
/** Bumped on every `startAt`, so a slow async stream resolution can't clobber a newer track. */
let loadSeq = 0
/** Bumped on every play request / source switch, so a stale play() result cannot touch a newer source. */
let playRequestToken = 0
/**
 * The stream URLs already tried for the playing YouTube track. A resolved public URL can 403 or
 * have expired by the time it is used, so on a failure the player asks for the next candidate (a
 * different Invidious / Piped instance) before it gives the track up for dead.
 */
let streamTried: { id: string; urls: Set<string> } | null = null
/**
 * For a preview-sourced track (Deezer / iTunes) whose full-length stream resolved to a YouTube video,
 * the video id it resolved to. The track's own `dz-…` / `it-…` id carries no video id, so this is what
 * lets `retryStream` try another Invidious / Piped instance when the resolved URL 403s or expires.
 */
let previewStream: { id: string; videoId: string } | null = null
/** The URL currently loaded into the engine (or last resolved for the active track), for recovery. */
let activeStream: { id: string; url: string; cors: boolean } | null = null
/** Guard so overlapping stall watchdogs do not start two reloads for the same track. */
let recovering = false
/**
 * How many consecutive failed tracks the player will skip past before it gives up. Without this a
 * broken queue (offline, every stream URL expired) would silently race through the entire library.
 */
const MAX_CONSECUTIVE_ERRORS = 3
/**
 * True once the hidden IFrame fallback has been tried for the current track. Without it a failed
 * iframe would re-enter the fallback on every error and loop forever instead of skipping.
 */
let iframeTried = false
/** Aborts the current load's pending stream / full-length lookup when another track starts. */
let loadAbort: AbortController | null = null
/** A slow preview upgrade gets one quick retry before a normal queue row is given up. */
const FULL_LENGTH_RETRY_DELAY_MS = 250
/** Direct stream URLs rotated per YouTube track before the IFrame fallback takes over. */
const MAX_STREAM_ROTATIONS = 1
/** Preview rows that may re-resolve a different full-length candidate before giving up. */
const MAX_PREVIEW_RESOLVES = 2
/** Track and position held while the network is down; resumed once when it returns. */
let offlineResume: { trackId: string; position: number } | null = null

/** True while the browser reports no network connection. */
const isOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false

/** Guards against two Smart Autoplay lookups running at once (e.g. a `next` racing an auto-advance). */
let autoplayFetching = false
/**
 * The end-of-queue hand-off currently in flight, or 0. Guards against duplicate triggers (a rapid
 * Next double-click, or an `ended` event firing twice) and lets a newer track / user action cancel
 * a stale continuation before it starts a track or pauses the wrong one.
 */
let activeContinuation = 0
/** Monotonic token: every started track and every cancelled continuation bumps it, so a late
 * autoplay result can never append to a queue the user has moved on from. */
let continuationSeq = 0
/** Aborts the live continuation lookup on timeout or when the queue changes. */
let autoplayController: AbortController | null = null
/** How long a live end-of-queue lookup may hold the loading state before we stop cleanly. */
const AUTOPLAY_END_TIMEOUT_MS = 6000

/** Recovery budget for one track's failed stream, so retries always end in a clear result. */
const MAX_RECOVERY_ATTEMPTS = 4
/** One clean backend retry (fresh extraction via `?retry=1`) before rotating or using the iframe. */
const MAX_BACKEND_RETRIES = 1
/** True once the startup watchdog was given one bounded extension for the active load. */
let watchdogExtended = false
let recoveryAttempts = 0
let streamRotations = 0
let backendRetries = 0
let sourceReplays = 0
let previewResolves = 0
let handlingError = false

/** Max tracks kept in the persisted queue snapshot, so storage stays small. */
const MAX_PERSISTED_QUEUE = 100
/** Upper bound for the persisted playback position (seconds). */
const MAX_PERSISTED_POSITION = 24 * 60 * 60

interface PersistedQueueSnapshot {
  queue: Track[]
  order: number[]
  pos: number
  position: number
  /** Where the restored queue came from, so source labels and the 30s-mix rule survive a reload. */
  context: QueueContext | null
}

/** A queue restored from storage that only needs its source loaded on the first play. */
let pendingRestore: { trackId: string; position: number } | null = null
/** Last known position of the active track, captured so persistence writes the right time. */
let savedPosition = { trackId: '', time: 0 }

/** Validate + trim one persisted track; returns null for anything unsafe or not serializable. */
function sanitizePersistedTrack(value: unknown): Track | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  const title = typeof raw.title === 'string' ? raw.title.trim() : ''
  const artist = typeof raw.artist === 'string' ? raw.artist.trim() : ''
  const src = typeof raw.src === 'string' ? raw.src.trim() : ''
  if (!id || id.length > 200 || !title || !artist || !src || src.length > 4000) return null
  // Blob and script URLs die across reloads (or are unsafe): leave those tracks out of storage.
  if (/^(?:blob:|javascript:)/i.test(src)) return null
  const track: Track = { id, title: title.slice(0, 400), artist: artist.slice(0, 400), src }
  if (typeof raw.albumId === 'string' && raw.albumId) track.albumId = raw.albumId.slice(0, 200)
  if (typeof raw.trackNumber === 'number' && Number.isFinite(raw.trackNumber)) track.trackNumber = raw.trackNumber
  if (typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration >= 0) {
    track.duration = raw.duration
  }
  if (typeof raw.artwork === 'string' && raw.artwork && raw.artwork.length <= 4000) track.artwork = raw.artwork
  if (raw.online === true) track.online = true
  if (raw.isShortPreview === true) track.isShortPreview = true
  if (raw.local === true) track.local = true
  if (typeof raw.addedAt === 'number' && Number.isFinite(raw.addedAt)) track.addedAt = raw.addedAt
  return track
}

/** Validate a persisted queue context; unknown or oversized values are ignored. */
function sanitizePersistedContext(value: unknown): QueueContext | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const type = raw.type
  const text = (key: string, max = 200): string =>
    typeof raw[key] === 'string' ? (raw[key] as string).slice(0, max) : ''
  switch (type) {
    case 'library':
      return { type: 'library' }
    case 'liked':
      return { type: 'liked' }
    case 'saved':
      return { type: 'saved' }
    case 'imported':
      return { type: 'imported' }
    case 'autoplay':
      return { type: 'autoplay' }
    case 'album':
    case 'playlist':
    case 'smart': {
      const id = text('id')
      return id ? { type, id } : null
    }
    case 'artist': {
      const name = text('name')
      return name ? { type: 'artist', name } : null
    }
    case 'hub': {
      const category = raw.category
      return category === 'all' || category === 'podcasts' || category === 'audiobooks' || category === 'cartoons'
        ? { type: 'hub', category }
        : null
    }
    case 'search': {
      const query = text('query', 400)
      const mixId = text('mixId')
      const lang = raw.lang
      const keywords = Array.isArray(raw.keywords)
        ? raw.keywords
            .filter((item): item is string => typeof item === 'string')
            .slice(0, 12)
            .map((item) => item.slice(0, 80))
        : undefined
      return {
        type: 'search',
        query,
        ...(mixId ? { mixId } : {}),
        ...(lang === 'all' || lang === 'uz' || lang === 'ru' || lang === 'en' || lang === 'other' ? { lang } : {}),
        ...(keywords && keywords.length > 0 ? { keywords } : {}),
        ...(raw.category === true ? { category: true } : {}),
      }
    }
    default:
      return null
  }
}

/** Build a bounded snapshot around the active position; null when anything is unsafe. */
function buildPersistedSnapshot(
  queue: Track[],
  order: number[],
  pos: number,
  position: number,
  context: QueueContext | null,
): PersistedQueueSnapshot | null {
  if (!Array.isArray(queue) || !Array.isArray(order) || order.length === 0) return null
  if (!Number.isInteger(pos) || pos < 0 || pos >= order.length) return null
  if (queue.length > 5000 || order.length > 5000) return null
  // Keep the current track and as much of the upcoming order as fits the bound.
  const start = order.length - pos > MAX_PERSISTED_QUEUE ? pos : Math.max(0, order.length - MAX_PERSISTED_QUEUE)
  const kept = order.slice(start, start + MAX_PERSISTED_QUEUE)
  const boundedQueue: Track[] = []
  const remap = new Map<number, number>()
  const newOrder: number[] = []
  for (const queueIndex of kept) {
    if (!Number.isInteger(queueIndex) || queueIndex < 0 || queueIndex >= queue.length) return null
    const existing = remap.get(queueIndex)
    if (existing !== undefined) {
      newOrder.push(existing)
      continue
    }
    const safe = sanitizePersistedTrack(queue[queueIndex])
    if (!safe) return null
    const mapped = boundedQueue.length
    boundedQueue.push(safe)
    remap.set(queueIndex, mapped)
    newOrder.push(mapped)
  }
  if (boundedQueue.length === 0 || new Set(newOrder).size !== newOrder.length) return null
  const safePosition = Number.isFinite(position) ? Math.min(MAX_PERSISTED_POSITION, Math.max(0, position)) : 0
  return {
    queue: boundedQueue,
    order: newOrder,
    pos: pos - start,
    position: safePosition,
    context: sanitizePersistedContext(context),
  }
}

/** Validate a persisted snapshot; corrupted or stale data returns null and is ignored. */
function validatePersistedSnapshot(value: unknown): PersistedQueueSnapshot | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const queueRaw = raw.queue
  const orderRaw = raw.order
  if (!Array.isArray(queueRaw) || !Array.isArray(orderRaw)) return null
  if (queueRaw.length === 0 || queueRaw.length > MAX_PERSISTED_QUEUE) return null
  if (orderRaw.length !== queueRaw.length) return null
  const queue: Track[] = []
  for (const item of queueRaw) {
    const track = sanitizePersistedTrack(item)
    if (!track) return null
    queue.push(track)
  }
  const order: number[] = []
  const seen = new Set<number>()
  for (const item of orderRaw) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 0 || item >= queue.length || seen.has(item)) {
      return null
    }
    seen.add(item)
    order.push(item)
  }
  const pos = raw.pos
  if (typeof pos !== 'number' || !Number.isInteger(pos) || pos < 0 || pos >= order.length) return null
  const current = queue[order[pos]]
  const rawPosition = raw.position
  let position =
    typeof rawPosition === 'number' && Number.isFinite(rawPosition) && rawPosition >= 0
      ? Math.min(rawPosition, MAX_PERSISTED_POSITION)
      : 0
  if (current.duration && current.duration > 0) position = Math.min(position, current.duration + 5)
  return { queue, order, pos, position, context: sanitizePersistedContext(raw.context) }
}

/** True for the same-origin `/api/music/stream` proxy URL (with or without query tweaks). */
const isBackendStreamUrl = (url: string): boolean => url.startsWith(`${API_BASE}/stream`)

/**
 * Recommendations fetched *ahead* of the queue running out (while the final tracks play), keyed by
 * the seed track they were built from. `topUpWithAutoplay` adopts a matching batch instantly, so the
 * hand-off past the end of the queue has zero dead air instead of a live lookup.
 */
let queuedTopUp: { seedId: string; tracks: Track[] } | null = null

/**
 * How many tracks before the end of the queue the continuation is warmed. Several tracks of lead time
 * means the recommendation lookup (and its cached popular pool) resolves long before the last track
 * finishes, so the hand-off past the queue is instant instead of stalling on a cold search.
 */
const AUTOPLAY_PREFETCH_WINDOW = 3

/**
 * The canonical song family of a track — same artist plus normalized core title, with translation,
 * concert and sequel re-uploads already folded onto the original. Two tracks sharing it are the same
 * song, so the queue must never gain the second one.
 */
const songFamily = (track: Track): string => trackIdentityKey(track.artist, track.title)

/** True only for the deliberate Short Tracks mode ("30s Hits" mix and its marked rows). */
const isExplicitShortPlayback = (track: Track, context: QueueContext | null): boolean =>
  track.isShortPreview === true ||
  (context?.type === 'search' && context.mixId === 'mix.short')

/**
 * Preserve the clicked track's own cover. Only a missing/generated cover is filled from the
 * library, saved online tracks and history, matched by normalized title + primary artist.
 */
function withPlaybackArtwork(track: Track): Track {
  const library = useLibrary.getState()
  const history = useHistory.getState().entries
  const pool = [...library.tracks, ...history.map((entry) => entry.track)]
  const found = findFallbackArtwork(track, pool, library.albumsById)
  if (!found || found === track.artwork) return track
  return { ...track, artwork: found }
}

/** The hidden YouTube IFrame is the active source when a track has fallen back to it. */
const iframeActive = (): boolean => youtubeAudio.activeVideoId !== null

/**
 * Whether playback currently runs through the hidden YouTube IFrame rather than the audio element.
 * The element (and therefore the analyser) is idle in that case, so an audio scan must be skipped.
 */
export const isYouTubeFallbackActive = (): boolean => iframeActive()

/**
 * The live playback position, read straight from whichever source is active (the audio element or
 * the hidden YouTube iframe). Unlike the ~4 Hz `progress` store — which only refreshes on the media
 * element's own `timeupdate` — this is exact at the instant it is called, so the lyrics panel can
 * sample it every animation frame and keep the karaoke highlight tight against the sung words.
 */
export const livePlaybackTime = (): number =>
  iframeActive() ? youtubeAudio.currentTime : engine.currentTime

/** Whether the active audio source is paused right now (pausing must freeze lyric progression). */
export const livePlaybackPaused = (): boolean =>
  iframeActive() ? youtubeAudio.paused : engine.paused

/** Current playback speed of the active source; 1 when unknown. */
export const livePlaybackRate = (): number => {
  const rate = iframeActive() ? youtubeAudio.playbackRate : engine.playbackRate
  return Number.isFinite(rate) && rate > 0 ? rate : 1
}

/** Rewind whichever source is playing (queue end / sleep-timer stop) and leave it paused. */
const rewindActive = (): void => {
  clearPlaybackIntent()
  if (iframeActive()) {
    youtubeAudio.seek(0)
    youtubeAudio.pause()
  } else {
    engine.pause()
    engine.seek(0)
  }
  useProgress.getState().setTime(0)
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

/**
 * Resolve a preview row's full-length source and retry once when the first lookup fails or times
 * out. A slow or briefly failing provider must not make the player skip a track the user wants.
 * A genuine "no full-length source" miss is cached by `resolveFullLength` and returns at once.
 */
interface FullLengthAttempt {
  stream: FullLengthStream | null
  transient: boolean
}

/**
 * Resolve a preview row's full-length source and retry once with a fresh lookup when the first
 * attempt fails or times out. A slow or briefly failing provider must not make the player skip a
 * track the user wants. `exclude` keeps a known 30-second / dead video from being chosen again.
 * A genuine "no full-length source" miss is cached by the resolver and returns at once.
 */
async function resolveFullLengthResilient(
  track: Track,
  signal?: AbortSignal,
  force = false,
  exclude?: ReadonlySet<string>,
): Promise<FullLengthAttempt> {
  const failed = { stream: null, transient: true }
  const first = await resolveFullLengthDetailed(track, signal, force, exclude).catch(() => failed)
  if (first.stream || signal?.aborted) return first
  // A definitive miss (providers answered, the song simply has no full-length source) must not
  // pay for a second full lookup on the critical play path; only a transient failure retries.
  if (!first.transient) return first
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return first
  await wait(FULL_LENGTH_RETRY_DELAY_MS)
  if (signal?.aborted) return { stream: null, transient: false }
  // The second attempt must bypass the cache: otherwise the cached first miss returns at once and
  // the retry cannot ride out a short provider hiccup.
  const second = await resolveFullLengthDetailed(track, signal, true, exclude).catch(() => failed)
  return { stream: second.stream, transient: second.transient }
}

export const usePlayer = create<PlayerState>()(
  persist(
    (set, get) => {
      /** Cancel the startup watchdog (a settled load or a paused/errored player). */
      const stopWatchdog = () => {
        if (!watchdogTimer) return
        window.clearTimeout(watchdogTimer)
        watchdogTimer = 0
      }
      /**
       * Arm the hard startup watchdog for the active load sequence. Fires once after
       * STARTUP_WATCHDOG_MS; if neither source has produced advancing playback by then the hung
       * attempt is cancelled. Never leaves a silent blinking loading state behind.
       */
      const armWatchdog = () => {
        stopWatchdog()
        lastAdvanceTime = -1
        lastAdvanceAt = 0
        const seq = loadSeq
        watchdogTimer = window.setTimeout(() => {
          watchdogTimer = 0
          onWatchdog(seq)
        }, STARTUP_WATCHDOG_MS)
      }
      /** Handle a watchdog deadline: keep genuinely playing sources, otherwise cancel + recover. */
      const onWatchdog = (seq: number) => {
        if (seq !== loadSeq) return // a newer load owns playback
        const state = get()
        const track = state.current
        if (!track) return
        if (state.status === 'paused' || state.status === 'error' || state.status === 'idle') return
        if (!state.loading && state.status !== 'playing') return
        // Real playback progress arrived within the last few seconds: the source is healthy.
        if (!state.loading && lastAdvanceAt > 0 && Date.now() - lastAdvanceAt < 4_000) return
        trace('watchdog:timeout', {
          ...traceTrack(track),
          seq,
          status: state.status,
          loading: state.loading,
          iframe: iframeActive(),
          elapsedMs: Date.now() - loadStartedAt,
          lastAdvanceAgoMs: lastAdvanceAt > 0 ? Date.now() - lastAdvanceAt : null,
          reason: 'no playing progress within the startup window; cancelling the hung attempt',
        })
        // Slow but legitimate start: allow one bounded extension while a source is still being
        // resolved or the hidden iframe is still initializing, so a slow provider or an iframe
        // warning on localhost never costs the track its fair chance.
        if (!watchdogExtended && state.loading && (iframeActive() || (!iframeTried && recoveryAttempts === 0))) {
          watchdogExtended = true
          trace('watchdog:extend', {
            ...traceTrack(track),
            seq,
            iframe: iframeActive(),
            elapsedMs: Date.now() - loadStartedAt,
            recoveryAttempts,
            reason: iframeActive()
              ? 'hidden iframe still initializing; one bounded extension before any fallback'
              : 'source resolution or first bytes still in flight; one bounded extension',
          })
          armWatchdog()
          return
        }
        if (iframeActive()) {
          // The hidden iframe is already the last-resort source: count it as a failed source and
          // let the normal bounded error recovery move on or stop with a Retry action.
          trace('watchdog:iframe-error', {
            ...traceTrack(track),
            seq,
            elapsedMs: Date.now() - loadStartedAt,
            reason: 'hidden iframe produced no playback progress within the startup window',
          })
          state.handleError('player.error.iframe')
          return
        }
        const resumeAt =
          Number.isFinite(engine.currentTime) && engine.currentTime > 0
            ? engine.currentTime
            : Math.max(0, useProgress.getState().currentTime || 0)
        const videoId =
          youtubeIdOf(track.id) ?? (previewStream?.id === track.id ? previewStream.videoId : null)
        // A backend stream that timed out may just be a slow/stale extraction: retry it once with
        // a fresh extraction (`?retry=1`) before falling back to the iframe.
        const watchdogActive = activeStream?.id === track.id ? activeStream : null
        if (videoId && watchdogActive && isBackendStreamUrl(watchdogActive.url) && backendRetries < MAX_BACKEND_RETRIES) {
          backendRetries++
          recoveryAttempts++
          trace('watchdog:backend-retry', {
            ...traceTrack(track),
            videoId,
            seq,
            elapsedMs: Date.now() - loadStartedAt,
            reason: 'startup watchdog expired on a backend stream; clean retry with fresh extraction',
          })
          playResolved(track, withRetryParam(watchdogActive.url, Date.now()), audioGraphAllowed(), resumeAt)
          return
        }
        if (videoId && !iframeTried) {
          // One fallback attempt to the hidden iframe before the track is given up.
          trace('watchdog:iframe-fallback', { ...traceTrack(track), seq, videoId })
          void playViaYouTube(videoId, true, resumeAt, seq)
          return
        }
        // No fallback left: clear the stuck element state and surface a normal recoverable error.
        engine.releaseHold()
        engine.pause()
        state.handleError('player.error.network')
      }

      const tryPlay = async () => {
        const token = ++playRequestToken
        armPlaybackIntent()
        // The audio element is the only allowed source here: stop any hidden iframe audio first.
        youtubeAudio.stop()
        const result = await engine.play()
        // A newer play, pause or track switch owns the sources now.
        if (token !== playRequestToken) return
        if (result === 'blocked') {
          // A refusal while the app is hidden is a background autoplay limit, not a user pause: keep
          // the play intent so the foreground reconcile (or the background resume) can retry.
          if (document.visibilityState !== 'hidden') clearPlaybackIntent()
          set({ status: 'paused', loading: false })
          return
        }
        if (result === 'aborted' && token === playRequestToken) {
          // A rejected play() with no media source (or a failed element) fires no `error` event, so
          // it would leave the player blinking forever: surface a clean, retryable error instead.
          if (!engine.el.getAttribute('src') || engine.failed) {
            engine.releaseHold()
            clearPlaybackIntent()
            set((s) => ({
              status: 'error',
              loading: false,
              error: 'player.error.source',
              fatal: get().order.length <= 1,
              errorSeq: s.errorSeq + 1,
            }))
          }
        }
      }

      /**
       * Play a YouTube track through the hidden IFrame player — the guaranteed fallback when every
       * direct stream URL is unreachable (Vercel's datacenter IPs get 403 from googlevideo). The
       * audio element is silenced first so the two sources never overlap, and the iframe is given
       * the persisted volume / mute so it starts at the user's level.
       */
      const playViaYouTube = async (videoId: string, autoplay: boolean, startAt = 0, seq?: number) => {
        // Silence the audio element and any previous iframe video before the new one starts.
        playRequestToken++
        engine.hold()
        engine.pause()
        // The element has no new source coming while the iframe is the active source: release the
        // hold flag so the engine is not permanently treated as mid-switch.
        engine.releaseHold()
        youtubeAudio.stop()
        activeStream = null
        iframeTried = true
        const token = seq ?? loadSeq
        set({ status: autoplay ? 'playing' : 'paused', loading: true, error: null, fatal: false })
        armWatchdog()
        if (autoplay) armPlaybackIntent()
        else clearPlaybackIntent()
        await youtubeAudio.play(videoId, autoplay, startAt)
        // A newer track took over while the iframe was loading: never apply stale volume / state
        // to the player that now belongs to the new track.
        if (token !== loadSeq) return
        const { volume, muted } = get()
        youtubeAudio.setVolume(volume)
        youtubeAudio.setMuted(muted)
      }

      /**
       * Point the engine at a track. A 30-second preview row (Deezer / iTunes) is either streamed
       * as-is or upgraded to its full-length stream depending on the queue it came from (see below),
       * and a YouTube track (`yt-<id>`) is re-resolved to a fresh stream first — its saved URL may
       * point at the local backend (absent on a static deploy like Vercel) or be an expired
       * public-instance link — so a track saved in an earlier session still plays.
       */
      const load = async (track: Track, seq: number, autoplay: boolean, resumeAt = 0) => {
        const videoId = youtubeIdOf(track.id)
        const src = track.src
        loadStartedAt = Date.now()
        armWatchdog()
        trace('load:start', { ...traceTrack(track), seq, autoplay, resumeAt, context: get().context?.type ?? null })
        // Cross-origin media only needs CORS mode when it will pass through the desktop Web Audio
        // graph. On phones the graph is off and the element plays directly, so requesting CORS on an
        // online stream is unnecessary and can break background playback when the CDN omits the
        // header. Local files never request CORS.
        const cors = track.online === true && audioGraphAllowed()
        // Stop and detach the outgoing source immediately — before any await (offline cache read,
        // stream resolution) — so the previous track's audio can never keep playing underneath the
        // new track's metadata.
        engine.hold()
        engine.pause()
        youtubeAudio.stop()
        streamTried = null
        previewStream = null
        activeStream = null
        recovering = false
        iframeTried = false
        recoveryAttempts = 0
        streamRotations = 0
        backendRetries = 0
        sourceReplays = 0
        previewResolves = 0
        handlingError = false
        shortSkipHandledFor = ''
        shortUpgradeAttemptedFor = ''
        durationMismatchHandledFor = ''
        watchdogExtended = false
        // Always silence the other source before this one resolves or starts.
        playRequestToken++
        youtubeAudio.stop()
        // A newer load supersedes the previous load's pending lookups: cancel stale work now
        // instead of letting it race the newly selected track.
        loadAbort?.abort()
        const abort = new AbortController()
        loadAbort = abort

        // A preview-backed row (Deezer / iTunes preview URL in `src`) must never play a cached
        // 30-second blob as the full song: it always resolves its full-length source instead.
        const previewNeedsFull = isPreviewTrack(track) && !track.isShortPreview
        // Offline cache first: a cached blob URL plays instantly, with no network resolution.
        // This covers direct streams and explicit short rows; iframe-only fallbacks are never cached.
        const cachedUrl = previewNeedsFull ? null : await acquireCachedUrl(track, () => seq === loadSeq)
        if (seq !== loadSeq) return
        if (cachedUrl) {
          trace('load:offline-cache-hit', { ...traceTrack(track), seq })
          activeStream = { id: track.id, url: cachedUrl, cors: false }
          engine.load(cachedUrl, false, resumeAt)
          if (autoplay && isPlaybackWanted()) void tryPlay()
          return
        }

        // Offline with no cached copy: keep the chosen track, remember its position and wait for
        // the online event. Never spin on dead lookups, skip ahead, or show a failure for this.
        if (track.online && isOffline()) {
          engine.hold()
          engine.pause()
          offlineResume = { trackId: track.id, position: Math.max(0, resumeAt) }
          set((s) => ({
            status: 'paused',
            loading: false,
            error: null,
            fatal: false,
            offlinePaused: true,
            offlineSeq: s.offlineSeq + 1,
          }))
          return
        }

        // A 30-second preview row (Deezer / iTunes). It plays as-is only when the queue deliberately
        // asked for previews — the "30s Hits" mix marks its tracks `isShortPreview`, so they stream
        // their instant previewUrl and advance rapidly from hit to hit. In every other context
        // (search, playlists, library, the regular Top / Mix cards) the full-length stream is resolved
        // first, and the instant preview stands in only when no full-length source exists at all — so
        // a normal queue never plays a 30-second clip.
        if (previewNeedsFull) {
          engine.hold()
          engine.pause()
          trace('preview:full-length-start', { ...traceTrack(track), seq })
          let attempt = await resolveFullLengthResilient(track, abort.signal)
          if (seq !== loadSeq) return // another track was started while we resolved
          trace('preview:full-length-attempt1', {
            ...traceTrack(track),
            seq,
            ms: Date.now() - loadStartedAt,
            stream: attempt.stream ?? null,
            transient: attempt.transient,
          })
          // A transient failure (timeout / provider outage) gets one bounded fresh retry before the
          // track is ever considered to have no full-length source.
          if (!attempt.stream && attempt.transient && !abort.signal.aborted) {
            await wait(FULL_LENGTH_RETRY_DELAY_MS * 2)
            if (seq !== loadSeq || abort.signal.aborted) return
            attempt = await resolveFullLengthResilient(track, abort.signal, true)
            if (seq !== loadSeq) return
            trace('preview:full-length-attempt2', {
              ...traceTrack(track),
              seq,
              ms: Date.now() - loadStartedAt,
              stream: attempt.stream ?? null,
              transient: attempt.transient,
            })
          }
          const full = attempt.stream
          if (full && (full.url || full.videoId)) {
            // A YouTube-backed resolution can 403 / expire later: remember its video id so
            // `retryStream` can ask for another instance, exactly as a `yt-<id>` track does.
            if (full.videoId) {
              previewStream = { id: track.id, videoId: full.videoId }
              if (full.url) streamTried = { id: track.id, urls: new Set([full.url]) }
            }
            if (full.url) {
              trace('preview:play-full-url', {
                ...traceTrack(track),
                seq,
                ms: Date.now() - loadStartedAt,
                url: full.url.slice(0, 140),
                videoId: full.videoId ?? null,
              })
              activeStream = { id: track.id, url: full.url, cors }
              engine.load(full.url, cors, resumeAt)
              if (autoplay && isPlaybackWanted()) void tryPlay()
              return
            }
            // Every direct URL failed, but the verified full-length video is known: play it through
            // the hidden IFrame rather than skipping the track or falling back to the 30s preview.
            if (full.videoId) {
              trace('preview:iframe-full-video', {
                ...traceTrack(track),
                seq,
                ms: Date.now() - loadStartedAt,
                videoId: full.videoId,
              })
              await playViaYouTube(full.videoId, autoplay, resumeAt, seq)
              return
            }
          }
          // No full-length source anywhere: never play a 30-second preview in normal playback.
          // Move straight to the next eligible full track instead (Short Tracks mode plays its
          // own `isShortPreview` rows through the branch above).
          if (attempt.transient) {
            // Network / provider failure, not a proven "no full source" result: stop on this track
            // with a clear error instead of silently skipping through the queue.
            trace('stop:preview-transient-failure', {
              ...traceTrack(track),
              seq,
              ms: Date.now() - loadStartedAt,
              reason: 'resolveFullLength failed transiently after retries; holding with visible error',
            })
            clearPlaybackIntent()
            set((s) => ({
              status: 'error',
              loading: false,
              error: 'player.streamUnavailable',
              fatal: true,
              errorSeq: s.errorSeq + 1,
            }))
            return
          }
          trace('skip:preview-no-full-length', {
            ...traceTrack(track),
            seq,
            ms: Date.now() - loadStartedAt,
            transient: attempt.transient,
            reason: 'resolveFullLength returned no full-length source',
            nextPos: get().pos + 1,
            queueLength: get().queue.length,
          })
          skipShortPlayback(track.id)
          return
        }

        if (!videoId) {
          if (!src) {
            // A track with no source can never emit media events: fail clearly instead of hanging.
            clearPlaybackIntent()
            set((s) => ({
              status: 'error',
              loading: false,
              error: 'player.error.source',
              fatal: get().order.length <= 1,
              errorSeq: s.errorSeq + 1,
            }))
            return
          }
          activeStream = { id: track.id, url: src, cors }
          engine.load(src, cors, resumeAt)
          if (autoplay && isPlaybackWanted()) void tryPlay()
          return
        }
        // Silence the outgoing track without the player mistaking it for a user pause, then resolve
        // a playable URL (backend proxy or a fresh public instance).
        engine.hold()
        engine.pause()
        trace('youtube:resolveStreamSrc:start', { ...traceTrack(track), videoId })
        const tryStartedAt = Date.now()
        const tried = new Set<string>()
        const resolved = await resolveStreamSrc(videoId, tried, abort.signal)
        if (seq !== loadSeq) return // another track was started while we resolved
        trace('youtube:resolveStreamSrc:result', {
          ...traceTrack(track),
          videoId,
          ms: Date.now() - tryStartedAt,
          resolved: resolved ? resolved.slice(0, 140) : null,
        })
        if (!resolved) {
          // No direct stream is obtainable at all: hand the exact videoId to the hidden iframe so
          // the track still makes sound instead of being silently skipped.
          trace('youtube:iframe-fallback', {
            ...traceTrack(track),
            videoId,
            reason: 'resolveStreamSrc returned null; using hidden YouTube iframe',
          })
          await playViaYouTube(videoId, autoplay, resumeAt, seq)
          return
        }
        tried.add(resolved)
        streamTried = { id: track.id, urls: tried }
        activeStream = { id: track.id, url: resolved, cors: true }
        engine.load(resolved, true, resumeAt)
        trace('load:audio-element', {
          ...traceTrack(track),
          ms: Date.now() - loadStartedAt,
          url: resolved.slice(0, 120),
        })
        if (autoplay && isPlaybackWanted()) void tryPlay()
      }

      /**
       * A YouTube stream URL can 403 or expire between resolution and playback. Ask for the next
       * candidate from `resolveStreamSrc` (a different instance not yet tried) and, when one comes
       * back, reload it without counting a failure — so a single dead instance never surfaces as
       * "Source not found or not supported". When every candidate is gone the track is handed to the
       * hidden IFrame player; only a failure there is counted. Returns false once nothing is left.
       */
      const retryStream = async (resumeAt = 0): Promise<boolean> => {
        const state = streamTried
        const { current } = get()
        if (!state || !current || state.id !== current.id) return false
        // A preview row has no video id of its own; a full-length YouTube resolution records the one
        // it produced so a 403 here can still be retried on another instance.
        const videoId = youtubeIdOf(current.id) ?? (previewStream?.id === current.id ? previewStream.videoId : null)
        if (!videoId || iframeTried) return false
        const next = await resolveStreamSrc(videoId, state.urls, loadAbort?.signal)
        // The user moved on while another candidate was resolving.
        if (state.id !== get().current?.id) return false
        if (next) {
          trace('youtube:retry-next-url', { ...traceTrack(current), videoId, url: next.slice(0, 120) })
          state.urls.add(next)
          const cors = audioGraphAllowed()
          activeStream = { id: current.id, url: next, cors }
          youtubeAudio.stop()
          engine.hold()
          engine.load(next, cors, resumeAt)
          set({ status: 'playing', loading: true, error: null })
          armWatchdog()
          void tryPlay()
          return true
        }
        // Every direct candidate is gone: fall back to the IFrame instead of skipping the track.
        trace('youtube:iframe-fallback', {
          ...traceTrack(current),
          videoId,
          reason: 'no direct URL candidate left; using hidden YouTube iframe',
        })
        await playViaYouTube(videoId, true, resumeAt, loadSeq)
        return true
      }

      /** Point the engine at a resolved URL and resume near `resumeAt`; clears the previous error. */
      const playResolved = (track: Track, url: string, cors: boolean, resumeAt = 0) => {
        trace('playResolved', { ...traceTrack(track), url: url.slice(0, 120), cors, resumeAt })
        activeStream = { id: track.id, url, cors }
        playRequestToken++
        youtubeAudio.stop()
        engine.hold()
        engine.load(url, cors, resumeAt)
        set({ status: 'playing', loading: true, error: null, fatal: false })
        armWatchdog()
        void tryPlay()
      }

      /**
       * Try to recover from a failed source before counting the track as dead: retry the backend
       * proxy fresh, re-resolve a preview's full-length source, rotate to another direct YouTube
       * stream, then fall back to the embedded player, replay the source once, or drop a preview
       * back to its instant clip. Returns true when a new attempt was started.
       */
      const recoverFromError = async (): Promise<boolean> => {
        const current = get().current
        if (!current) return false
        if (recoveryAttempts >= MAX_RECOVERY_ATTEMPTS) return false
        const resumeAt =
          Number.isFinite(engine.currentTime) && engine.currentTime > 0
            ? engine.currentTime
            : Math.max(0, useProgress.getState().currentTime || 0)
        const videoId = youtubeIdOf(current.id) ?? (previewStream?.id === current.id ? previewStream.videoId : null)
        const active = activeStream?.id === current.id ? activeStream : null
        const activeUrl = active?.url ?? current.src
        // Start the backend cooldown as soon as a same-origin proxy stream fails, so no recovery
        // path, prefetch or retry can hammer the same failing video on the endpoint in a loop.
        if (videoId && activeUrl && isBackendStreamUrl(activeUrl)) markBackendStreamFailed(videoId)

        trace('recover:start', {
          ...traceTrack(current),
          videoId,
          activeUrl: activeUrl.slice(0, 140),
          recoveryAttempts,
          backendRetries,
          previewResolves,
          streamRotations,
          iframeTried,
        })

        // 1. Retry the same-origin proxy: it re-resolves the upstream URL server-side, so a stale
        //    or briefly failing googlevideo URL is fixed without dropping the track.
        if (current.online && videoId && isBackendStreamUrl(activeUrl) && backendRetries < MAX_BACKEND_RETRIES) {
          backendRetries++
          recoveryAttempts++
          trace('recover:backend-retry', { ...traceTrack(current), videoId, activeUrl: activeUrl.slice(0, 140), backendRetries })
          // Short pause so a transient upstream hiccup settles before the fresh extraction starts.
          await wait(350)
          if (get().current?.id !== current.id) return true
          playResolved(current, withRetryParam(activeUrl, Date.now()), audioGraphAllowed(), resumeAt)
          return true
        }

        // 2. A preview row upgraded to a full-length source: resolve that source again, bypassing
        //    the cache, in case the provider offered a dead or expired URL. A failed backend proxy
        //    URL skips this step: the hidden IFrame for the same video is faster and more reliable.
        if (
          current.online &&
          isPreviewTrack(current) &&
          !current.isShortPreview &&
          previewResolves < MAX_PREVIEW_RESOLVES &&
          !(videoId && isBackendStreamUrl(activeUrl))
        ) {
          previewResolves++
          recoveryAttempts++
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), 10_000)
          const exclude = new Set<string>()
          if (videoId) exclude.add(videoId)
          const ownVideo = youtubeIdOf(current.id)
          if (ownVideo) exclude.add(ownVideo)
          let full: FullLengthStream | null = null
          try {
            full = (await resolveFullLengthResilient(current, controller.signal, true, exclude)).stream
          } catch {
            full = null
          } finally {
            clearTimeout(timer)
          }
          if (get().current?.id !== current.id) return true
          trace('recover:preview-reresolve', {
            ...traceTrack(current),
            exclude: [...exclude],
            full: full ?? null,
            previewResolves,
          })
          if (full && (full.url || full.videoId)) {
            if (full.videoId) {
              previewStream = { id: current.id, videoId: full.videoId }
              if (full.url) streamTried = { id: current.id, urls: new Set([full.url]) }
            }
            if (full.url) {
              playResolved(current, full.url, audioGraphAllowed(), resumeAt)
              return true
            }
            if (full.videoId) {
              trace('recover:preview-iframe', { ...traceTrack(current), videoId: full.videoId })
              await playViaYouTube(full.videoId, true, resumeAt, loadSeq)
              return true
            }
          }
        }

        // 3. A YouTube track: rotate through a bounded number of direct streams, then always fall
        //    back to the embedded player before giving up. The rotation is capped so the recovery
        //    budget can never be spent on dead mirrors before the IFrame is tried.
        if (videoId && !iframeTried) {
          if (streamRotations < MAX_STREAM_ROTATIONS) {
            const tried = new Set(streamTried?.id === current.id ? streamTried.urls : [])
            if (backendRetries >= MAX_BACKEND_RETRIES) {
              tried.add(`${API_BASE}/stream?id=${videoId}`)
              markBackendStreamFailed(videoId)
            }
            const next = await resolveStreamSrc(videoId, tried, loadAbort?.signal)
            if (get().current?.id !== current.id) return true
            if (next) {
              tried.add(next)
              streamTried = { id: current.id, urls: tried }
              streamRotations++
              recoveryAttempts++
              playResolved(current, next, audioGraphAllowed(), resumeAt)
              return true
            }
          }
          recoveryAttempts++
          trace('recover:iframe-fallback', {
            ...traceTrack(current),
            videoId,
            reason: streamRotations >= MAX_STREAM_ROTATIONS ? 'stream rotation cap reached' : 'resolveStreamSrc returned no next URL',
            streamRotations,
          })
          await playViaYouTube(videoId, true, resumeAt, loadSeq)
          return true
        }

        // 3b. A normal preview row that could not be upgraded to full length is never dropped back
        //     to its 30-second clip; skip to the next eligible full track.
        if (isPreviewTrack(current) && !isExplicitShortPlayback(current, get().context)) {
          trace('skip:preview-recovery-failed', {
            ...traceTrack(current),
            activeUrl: activeUrl.slice(0, 140),
            reason: 'preview row failed playback and no full-length recovery source was found',
          })
          shortSkipHandledFor = current.id
          skipShortPlayback(current.id)
          return true
        }

        // 4. Any other online source (Audius, direct link, explicit short clip): replay it once at
        //    the same position to ride out a short network or CDN blip.
        if (current.online && !videoId && sourceReplays < 1) {
          sourceReplays++
          recoveryAttempts++
          trace('recover:replay-source', { ...traceTrack(current), activeUrl: activeUrl.slice(0, 140) })
          playResolved(current, activeUrl, active?.cors ?? audioGraphAllowed(), resumeAt)
          return true
        }

        trace('recover:exhausted', {
          ...traceTrack(current),
          videoId,
          activeUrl: activeUrl.slice(0, 140),
          recoveryAttempts,
          backendRetries,
          previewResolves,
          streamRotations,
          iFrameTried: iframeTried,
          sourceReplays,
        })
        return false
      }

      /**
       * Follow the outgoing track chain when one exists. Overrides shuffle and repeat order: the
       * linked track is started immediately through the normal single-source load path.
       */
      const playChainedNext = (): boolean => {
        const { current, queue, order, pos } = get()
        if (!current) return false
        const link = chainFrom(current)
        if (!link) return false
        // Look in the live queue first (by track id, then canonical family key).
        let orderPos = order.findIndex((qi) => queue[qi]?.id === link.toTrackId)
        if (orderPos < 0 && link.toSongKey) {
          orderPos = order.findIndex((qi) => {
            const candidate = queue[qi]
            return candidate ? trackIdentityKey(candidate.artist, candidate.title) === link.toSongKey : false
          })
        }
        if (orderPos >= 0) {
          if (orderPos !== pos) startAt(orderPos)
          return true
        }
        // Not queued: pull the target from the library and insert it right after the current track.
        const libraryTracks = useLibrary.getState().tracks
        const target =
          libraryTracks.find((candidate) => candidate.id === link.toTrackId) ??
          (link.toSongKey
            ? libraryTracks.find((candidate) => trackIdentityKey(candidate.artist, candidate.title) === link.toSongKey)
            : undefined)
        if (!target) return false
        const queueIndex = queue.length
        set({
          queue: [...queue, target],
          order: [...order.slice(0, pos + 1), queueIndex, ...order.slice(pos + 1)],
        })
        startAt(pos + 1)
        return true
      }

      const startAt = (pos: number, autoplay = true) => {
        const { queue, order } = get()
        const queued = queue[order[pos]]
        if (!queued) return
        const track = withPlaybackArtwork(queued)
        pendingRestore = null
        savedPosition = { trackId: track.id, time: 0 }
        // Revoke the previous cached blob URL right away so it cannot leak across tracks.
        releaseCachedUrl(true)
        // A new track started: any older continuation in flight is now stale.
        continuationSeq++
        activeContinuation = 0
        autoplayController?.abort()
        autoplayController = null
        offlineResume = null
        set({
          pos,
          current: track,
          queue: track === queued ? queue : queue.map((item, index) => (index === order[pos] ? track : item)),
          status: autoplay ? 'playing' : 'paused', // optimistic: UI flips instantly
          loading: true,
          error: null,
          fatal: false,
          offlinePaused: false,
        })
        // Record the listener's intent separately from `status`: an OS pause in the background must
        // not erase it, so returning to the foreground can resume the same source.
        if (autoplay) armPlaybackIntent()
        else clearPlaybackIntent()
        useProgress.getState().reset(track.duration ?? 0)
        void load(track, ++loadSeq, autoplay)
        // Down to the penultimate track: warm the recommendations now, so the queue never runs dry.
        maybePrefetchTopUp()
      }

      // The rest of the library that is not already queued. Only meaningful when the queue came
      // from a subset (liked / album / playlist / smart / search); the full library has nothing left.
      const autoplayCandidates = (): Track[] => {
        const { queue, context } = get()
        // Hub queues are stories/episodes with their own flow: never top them up with library songs.
        if (!context || context.type === 'library' || context.type === 'autoplay' || context.type === 'hub') return []
        const inQueue = new Set(queue.map((t) => t.id))
        const rest = useLibrary
          .getState()
          .tracks.filter((t) => !inQueue.has(t.id) && !isShortTrack(t))
        if (rest.length === 0) return []
        if (context.type === 'search') {
          // A discovery / curated section only expands with library tracks that fit the same
          // section: same language and theme, clean single only. Never unrelated random tracks.
          const last = get().current
          const lang =
            context.lang && context.lang !== 'all' ? context.lang : last ? detectLanguage(last) : 'all'
          const keywords = context.keywords ?? []
          return rest.filter((track) => {
            if (lang !== 'all' && !matchesLanguage(track, lang)) return false
            if (keywords.length > 0 && !trackMatchesKeywords(track, keywords)) return false
            return isCuratedTrack(track, { lang, query: context.query })
          })
        }
        return rest
      }

      /** Autoplay context kept from a curated section so its continuation stays in the section. */
      const autoplayOptions = (): AutoplayOptions => {
        const context = get().context
        if (!context || context.type !== 'search') return {}
        return { lang: context.lang, keywords: context.keywords, sectionQuery: context.query, category: context.category }
      }

      /**
       * End of a subset queue with repeat off: append the remaining library tracks so playback keeps
       * going instead of stopping. Shuffle picks a random order; otherwise library order. The label
       * flips to the autoplay context. Returns false when there is nothing to append.
       */
      const extendQueue = (): boolean => {
        const { queue, order, context, shuffle } = get()
        const candidates = autoplayCandidates()
        if (candidates.length === 0) return false
        const appended = shuffle ? shuffled(candidates) : candidates
        const offset = queue.length
        set({
          queue: [...queue, ...appended],
          order: [...order, ...appended.map((_, i) => offset + i)],
          context: context && context.type === 'library' ? context : { type: 'autoplay' },
        })
        return true
      }

      /**
       * Screen a recommended batch against the queue as it now stands: drop any track whose song
       * family (artist + normalized core title) already appears in the queue or recent history — so
       * the same song, or a translation / concert / sequel re-upload of it, can never be queued twice
       * — and cap a run of one artist at {@link MAX_ARTIST_RUN} in a row so the continuation does not
       * collapse into a single artist's discography. Applied at append time, because the batch may
       * have been fetched before earlier top-ups grew the queue.
       */
      const screenContinuation = (candidates: Track[]): Track[] => {
        const { queue, order } = get()
        const families = new Set(queue.map(songFamily))
        for (const entry of useHistory.getState().entries) families.add(songFamily(entry.track))
        // Seed the artist run from the queue's tail, so the cap spans the hand-off.
        const tail = order.length > 0 ? queue[order[order.length - 1]] : undefined
        let runArtist = tail ? normalizeArtist(tail.artist) : ''
        let run = tail ? 1 : 0
        const out: Track[] = []
        for (const track of candidates) {
          // Auto-queued top-ups never add 30-second snippets; a preview-backed row with full
          // metadata is allowed because the player resolves its full-length stream before play.
          if (isShortTrack(track)) continue
          const family = songFamily(track)
          if (families.has(family)) continue
          const artist = normalizeArtist(track.artist)
          if (artist && artist === runArtist && run >= MAX_ARTIST_RUN) continue
          families.add(family)
          if (artist && artist === runArtist) run += 1
          else {
            runArtist = artist
            run = 1
          }
          out.push(track)
        }
        return out
      }

      /**
       * Append `tracks` to the end of the queue and extend the play order. The batch is screened for
       * song-family repeats and same-artist runs first. Returns false — and makes no change — when
       * nothing survives screening, or when the track / moment that asked for the top-up has already
       * passed (the user started something else while a lookup was in flight), so a late result can
       * never hijack a queue the user has moved on from.
       */
      const appendToQueue = (tracks: Track[], guardId: string, endedPos: number, token?: number): boolean => {
        if (tracks.length === 0) return false
        if (token !== undefined && token !== continuationSeq) return false
        if (get().current?.id !== guardId || get().pos !== endedPos) return false
        const accepted = screenContinuation(tracks)
        if (accepted.length === 0) return false
        const { queue, order, context } = get()
        set({
          queue: [...queue, ...accepted],
          order: [...order, ...accepted.map((_, i) => queue.length + i)],
          context: context && context.type === 'library' ? context : { type: 'autoplay' },
        })
        return true
      }

      /**
       * Fetch recommendations for the queue's final track before the queue runs out, so
       * `topUpWithAutoplay` can hand off with zero dead air. `searchOnline` caches by query, so
       * re-prefetching for the same seed is effectively free. The result is only kept while `track`
       * is still the queue's last track (nothing replaced the queue under it).
       */
      const prefetchTopUp = (track: Track) => {
        if (!get().smartAutoplay || get().repeat !== 'off') {
          if (queuedTopUp?.seedId === track.id) queuedTopUp = null
          return
        }
        if (queuedTopUp?.seedId === track.id) return
        const avoid = [...get().queue, ...useHistory.getState().entries.map((entry) => entry.track)]
        void fetchAutoplayTracks(track, avoid, autoplayOptions())
          .then((tracks) => {
            const order = get().order
            const lastId = order.length > 0 ? get().queue[order[order.length - 1]]?.id : undefined
            if (lastId !== track.id) return
            // Only keep a non-empty batch: an empty prefetch must not block the live lookup at the end.
            if (tracks.length > 0) queuedTopUp = { seedId: track.id, tracks }
            else if (queuedTopUp?.seedId === track.id) queuedTopUp = null
          })
          .catch(() => undefined)
      }

      /**
       * Warm the continuation for the track that will actually end the queue, once it is within the
       * last few positions — so the lookup has several tracks' worth of lead time instead of starting
       * only as the last track finishes.
       */
      const maybePrefetchTopUp = () => {
        const { pos, order, queue } = get()
        if (order.length === 0) return
        if (order.length - 1 - pos > AUTOPLAY_PREFETCH_WINDOW) return
        const last = queue[order[order.length - 1]]
        if (last) prefetchTopUp(last)
      }

      /**
       * Smart Autoplay: when the queue runs out, append fresh online tracks matching the last played
       * track's artist and language (via `fetchAutoplayTracks`), so playback keeps going instead of
       * stopping. A batch pre-fetched while this track played is adopted first (zero dead air);
       * otherwise it is fetched now. Returns false — letting the caller fall back to the library or
       * stop — when it is disabled, already running, offline, or the lookup finds nothing.
       */
      const topUpWithAutoplay = async (endedPos: number, signal?: AbortSignal): Promise<boolean> => {
        if (!get().smartAutoplay) return false
        const last = get().current
        if (!last) return false
        // A batch prepared ahead of time for this very track: hand off immediately.
        if (queuedTopUp?.seedId === last.id) {
          const prepared = queuedTopUp.tracks
          queuedTopUp = null
          if (prepared.length > 0 && appendToQueue(prepared, last.id, endedPos)) return true
          // The prepared batch was empty or fully screened out. Retry live, unless playback moved on
          // while we checked — a stale result must never touch a newer queue.
          if (get().current?.id !== last.id || get().pos !== endedPos) return false
        }
        if (autoplayFetching) return false
        autoplayFetching = true
        set({ autoplayLoading: true })
        try {
          const avoid = [...get().queue, ...useHistory.getState().entries.map((entry) => entry.track)]
          const tracks = await fetchAutoplayTracks(last, avoid, { ...autoplayOptions(), signal })
          if (signal?.aborted) return false
          return appendToQueue(tracks, last.id, endedPos)
        } finally {
          autoplayFetching = false
          set({ autoplayLoading: false })
        }
      }

      /**
       * The end of a queue with repeat off: keep the music going with Smart Autoplay (related online
       * tracks), then fall back to the rest of the library, and only stop when neither can add a track.
       */
      const continueAtEnd = async (endedPos: number) => {
        const state = get()
        // One hand-off at a time: duplicate `ended` events or a second rapid Next are ignored.
        if (activeContinuation !== 0) return
        // Stale trigger: the queue or position already moved on since this request was made.
        if (state.pos !== endedPos || state.order.length === 0) return
        const seedId = state.current?.id
        const token = ++continuationSeq
        activeContinuation = token
        const controller = new AbortController()
        autoplayController = controller
        let timer = 0
        let timedOut = false
        const timeout = new Promise<false>((resolve) => {
          timer = window.setTimeout(() => {
            // Deadline hit: cancel the lookup, invalidate this token (so a late result cannot append),
            // and let the caller fall back to the rest of the library or a clean stop.
            timedOut = true
            if (activeContinuation === token) activeContinuation = 0
            continuationSeq++
            controller.abort()
            resolve(false)
          }, AUTOPLAY_END_TIMEOUT_MS)
        })
        // A user action or a new track cancels this hand-off; our own timeout must still end cleanly.
        const superseded = () =>
          !timedOut && (token !== continuationSeq || get().pos !== endedPos || get().current?.id !== seedId)
        set({ loading: true })
        try {
          const continued = await Promise.race([
            topUpWithAutoplay(endedPos, controller.signal),
            timeout,
          ])
          if (superseded()) return
          if (continued) {
            startAt(endedPos + 1)
            return
          }
          if (extendQueue()) {
            startAt(endedPos + 1)
            return
          }
          // Nothing to continue with (offline / provider miss / library exhausted): stop cleanly.
          rewindActive()
          set({ status: 'paused', loading: false, error: null })
        } catch {
          if (superseded()) return
          rewindActive()
          set({ status: 'paused', loading: false, error: null })
        } finally {
          window.clearTimeout(timer)
          if (autoplayController === controller) autoplayController = null
          if (activeContinuation === token) activeContinuation = 0
        }
      }

      /**
       * Never keep playing a 30-second clip in normal playback: advance to the next full-length
       * track in the play order (skipping known short/preview-backed rows), or hand off to Smart
       * Autoplay at the end of the queue. Returns true when a skip or hand-off was started.
       */
      const skipShortPlayback = (trackId: string): boolean => {
        const state = get()
        const current = state.current
        if (!current || current.id !== trackId) return false
        if (isExplicitShortPlayback(current, state.context)) return false
        const { pos, order, queue } = state
        trace('skipShortPlayback:next', {
          trackId,
          title: current.title,
          artist: current.artist,
          source: sourceKind(current),
          pos,
          orderLength: order.length,
        })
        for (let i = pos + 1; i < order.length; i++) {
          const candidate = queue[order[i]]
          if (!candidate) continue
          // Skip known short rows only. A preview-backed row with full-length metadata is still a
          // valid full-track candidate: `load` resolves its full stream before playing.
          if (isShortTrack(candidate)) {
            trace('skipShortPlayback:skip-short-candidate', { ...traceTrack(candidate), pos: i })
            continue
          }
          trace('skipShortPlayback:starting-next', { ...traceTrack(candidate), nextPos: i })
          startAt(i)
          return true
        }
        // No full track left in the forward order: let the end-of-queue hand-off fetch full-length
        // tracks; otherwise stop cleanly instead of playing a clip.
        if (pos === order.length - 1 && state.smartAutoplay && state.repeat === 'off') {
          void continueAtEnd(pos)
          return true
        }
        rewindActive()
        set({ status: 'paused', loading: false })
        return false
      }

      return {
        queue: [],
        order: [],
        pos: -1,
        current: null,
        context: null,
        status: 'idle',
        loading: false,
        error: null,
        fatal: false,
        errorSeq: 0,
        offlinePaused: false,
        offlineSeq: 0,
        shuffle: false,
        repeat: 'off',
        volume: 0.8,
        muted: false,
        smartAutoplay: true,
        autoplayLoading: false,

        playQueue: (tracks, startIndex = 0, context) => {
          if (tracks.length === 0) return
          errorStreak = 0 // a fresh, user-chosen queue gets a fresh failure budget
          queuedTopUp = null // a new queue invalidates any continuation pre-fetched for the old one
          const { order, pos } = buildOrder(tracks.length, startIndex, get().shuffle)
          set({ queue: tracks, order, context: context ?? null })
          // My Wave is active only for the queue it started; any other source turns it off.
          useTrackWave.getState().setActive(context?.type === 'library' && context.wave === true)
          startAt(pos)
        },

        shufflePlay: (tracks, context) => {
          if (tracks.length === 0) return
          set({ shuffle: true })
          get().playQueue(tracks, randomIndex(tracks.length), context)
        },

        playNext: (track) => {
          const { queue, order, pos, current } = get()
          // Nothing active: start a fresh queue with this track.
          if (!current || pos < 0 || order.length === 0) {
            get().playQueue([track], 0, { type: 'library' })
            return
          }
          // Append to `queue` and splice its index right after the active position. `pos` stays
          // fixed: the active track and its order index do not change.
          const queueIndex = queue.length
          const insertAt = pos + 1
          queuedTopUp = null // a prefetched continuation no longer matches the queue tail
          set({
            queue: [...queue, track],
            order: [...order.slice(0, insertAt), queueIndex, ...order.slice(insertAt)],
          })
        },

        addToQueue: (track) => {
          const { queue, order, pos, current } = get()
          // Nothing active: start a fresh queue with this track.
          if (!current || pos < 0 || order.length === 0) {
            get().playQueue([track], 0, { type: 'library' })
            return
          }
          const queueIndex = queue.length
          set({ queue: [...queue, track], order: [...order, queueIndex] })
        },

        jumpToQueue: (orderPosition) => {
          const { order, pos } = get()
          if (!Number.isInteger(orderPosition) || orderPosition < 0 || orderPosition >= order.length) return
          if (orderPosition === pos) return
          startAt(orderPosition)
        },

        moveInQueue: (orderPosition, delta) => {
          const { order, pos } = get()
          if (!Number.isInteger(orderPosition)) return
          const target = orderPosition + delta
          // Keep the active item pinned: upcoming items can only move among themselves.
          const lowest = pos + 1
          if (orderPosition < lowest || target < lowest || target >= order.length) return
          const next = [...order]
          const moved = next[orderPosition]
          next[orderPosition] = next[target]
          next[target] = moved
          set({ order: next })
          maybePrefetchTopUp()
        },

        removeFromQueue: (orderPosition) => {
          const { queue, order, pos, current } = get()
          // Only upcoming items can be removed. Removing the active entry would corrupt playback.
          if (!current || pos < 0) return
          if (!Number.isInteger(orderPosition) || orderPosition <= pos || orderPosition >= order.length) return
          // Remove the track from `queue`, then drop its order entry and shift every order index
          // that pointed past it, so `order` stays a valid permutation of `queue` indices.
          const removedIndex = order[orderPosition]
          const nextOrder = order
            .filter((_, i) => i !== orderPosition)
            .map((qi) => (qi > removedIndex ? qi - 1 : qi))
          const nextQueue = queue.filter((_, i) => i !== removedIndex)
          set({ queue: nextQueue, order: nextOrder })
          maybePrefetchTopUp()
        },

        play: () => {
          const { current, status, pos } = get()
          if (!current) return
          armPlaybackIntent()
          // A queue restored from the last session has no loaded source yet: load it now, at the
          // saved position, and start playback (the user gesture makes autoplay allowed).
          if (pendingRestore && pendingRestore.trackId === current.id) {
            const at = pendingRestore.position
            pendingRestore = null
            savedPosition = { trackId: current.id, time: at }
            if (at > 0) {
              useProgress.getState().reset(current.duration ?? 0)
              useProgress.getState().setTime(at)
            }
            continuationSeq++
            activeContinuation = 0
            autoplayController?.abort()
            autoplayController = null
            set({ status: 'playing', loading: true, error: null, fatal: false })
            void load(current, ++loadSeq, true, at)
            maybePrefetchTopUp()
            return
          }
          // Held while offline: wait for the online event, or resume now if the network is back.
          if (get().offlinePaused) {
            if (isOffline()) return
            get().resumeAfterOffline()
            return
          }
          if (status === 'error') { startAt(pos); return } // source is dead: reload the track
          // A stuck startup (stale hold flag, failed element, or no loaded source) must never be
          // resumed as-is: a fresh Play press restarts the track with a new load sequence.
          if (!iframeActive() && (engine.isSwitching || engine.failed || !engine.el.getAttribute('src'))) {
            startAt(pos)
            return
          }
          if (iframeActive()) {
            // The iframe is the only active source: keep the element stopped.
            engine.hold()
            engine.pause()
            youtubeAudio.resume()
            return
          }
          void tryPlay()
        },

        pause: () => {
          clearPlaybackIntent()
          playRequestToken++
          engine.releaseHold()
          // An explicit pause cancels any pending offline resume.
          offlineResume = null
          // Pause BOTH sources, so an accidental second source can never keep playing.
          youtubeAudio.pause()
          engine.pause()
          if (get().current) set({ status: 'paused', loading: false, offlinePaused: false })
        },

        togglePlay: () =>
          iframeActive()
            ? (youtubeAudio.paused ? get().play() : get().pause())
            : (engine.paused ? get().play() : get().pause()),

        next: () => {
          const nextFrom = get().current
          trace('next:requested', nextFrom ? { ...traceTrack(nextFrom), pos: get().pos } : { pos: get().pos })
          // A linked track chain always wins over shuffle / normal order.
          if (playChainedNext()) return
          const { pos, order, repeat } = get()
          const p = nextPosition(pos, order.length, repeat, false)
          if (p !== null) { startAt(p); return }
          // At the end with repeat off: continue past the queue exactly like an automatic advance —
          // Smart Autoplay's related online tracks first, then the rest of the library — so a manual
          // Next never dead-ends on the last track.
          void continueAtEnd(pos)
        },

        prev: () => {
          const { pos, order, repeat } = get()
          // Standard behaviour: past 3s restarts the track instead of going back.
          const time = iframeActive() ? youtubeAudio.currentTime : engine.currentTime
          if (time > 3) { get().seek(0); return }
          const p = prevPosition(pos, order.length, repeat)
          if (p === null) get().seek(0)
          else startAt(p)
        },

        hasAutoplayContinuation: () => {
          if (autoplayCandidates().length > 0) return true
          const s = get()
          // A library queue can still continue through a prefetched Smart Autoplay batch: allow the
          // crossfade to blend only when that batch is actually ready, never into a cold lookup.
          return (
            s.smartAutoplay &&
            s.repeat === 'off' &&
            s.current !== null &&
            queuedTopUp?.seedId === s.current.id &&
            queuedTopUp.tracks.length > 0
          )
        },

        resetToLibrary: () => {
          const library = useLibrary.getState().tracks
          if (library.length === 0) return
          // Only resume playback when the dismissed source was actually playing; a paused source
          // stays paused on the first library track.
          const wasPlaying = get().status === 'playing'
          errorStreak = 0 // a fresh, user-chosen queue gets a fresh failure budget
          queuedTopUp = null // a new queue invalidates any continuation pre-fetched for the old one
          const { order, pos } = buildOrder(library.length, 0, get().shuffle)
          set({ queue: library, order, context: { type: 'library' } })
          useTrackWave.getState().setActive(false)
          startAt(pos, wasPlaying)
        },

        seek: (seconds) => {
          // A restored-but-not-yet-loaded queue has no media source: remember the seek until play.
          if (pendingRestore && pendingRestore.trackId === get().current?.id) {
            const position = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
            pendingRestore = { trackId: pendingRestore.trackId, position }
            savedPosition = { trackId: pendingRestore.trackId, time: position }
            useProgress.getState().setTime(position)
            return
          }
          if (iframeActive()) {
            youtubeAudio.seek(seconds)
            useProgress.getState().setTime(youtubeAudio.currentTime)
            return
          }
          engine.seek(seconds)
          useProgress.getState().setTime(engine.currentTime)
        },

        toggleShuffle: () => {
          const { shuffle, queue, order, pos } = get()
          const next = !shuffle
          if (queue.length === 0) { set({ shuffle: next }); return }
          const currentIndex = order[pos] ?? 0
          const rebuilt = buildOrder(queue.length, currentIndex, next)
          set({ shuffle: next, order: rebuilt.order, pos: rebuilt.pos })
        },

        cycleRepeat: () => {
          const cycle: RepeatMode[] = ['off', 'all', 'one']
          const next = cycle[(cycle.indexOf(get().repeat) + 1) % cycle.length]
          engine.setLoop(next === 'one')
          set({ repeat: next })
        },

        toggleSmartAutoplay: () => set((s) => ({ smartAutoplay: !s.smartAutoplay })),

        setVolume: (v) => {
          const volume = Math.min(1, Math.max(0, v))
          engine.setVolume(volume)
          engine.setMuted(false)
          youtubeAudio.setVolume(volume)
          youtubeAudio.setMuted(false)
          set({ volume, muted: false })
        },

        toggleMute: () => {
          const muted = !get().muted
          engine.setMuted(muted)
          youtubeAudio.setMuted(muted)
          set({ muted })
        },

        handlePlaybackDuration: (duration) => {
          const state = get()
          const track = state.current
          if (!track || track.online !== true) return true
          if (!Number.isFinite(duration) || duration <= 0) return true

          // Wrong-length guard: a stream much longer than the song's known length is an extended /
          // compilation upload that can run into another song near the end. Reject it at once and
          // try to resolve the correct-length source; never let it keep playing.
          const expected = typeof track.duration === 'number' && track.duration > 0 ? track.duration : 0
          const overlong = expected >= 45 && duration > expected + Math.max(15, expected * 0.08)
          if (overlong) {
            if (durationMismatchHandledFor === track.id) return false
            durationMismatchHandledFor = track.id
            trace('duration:overlong-stream-detected', {
              ...traceTrack(track),
              detectedDuration: duration,
              expectedDuration: expected,
              iframe: iframeActive(),
              reason: 'stream duration is far longer than the known song length; rejecting it',
            })
            const mySeq = loadSeq
            const activeVideoId = iframeActive() ? youtubeAudio.activeVideoId : null
            const ownVideo =
              youtubeIdOf(track.id) ?? (previewStream?.id === track.id ? previewStream.videoId : null)
            // Silence the wrong source right away so its tail cannot leak into another song.
            engine.hold()
            engine.pause()
            if (iframeActive()) youtubeAudio.pause()
            useProgress.getState().setDuration(expected)
            set({ loading: true })
            armWatchdog()
            void (async () => {
              const exclude = new Set<string>()
              if (ownVideo) exclude.add(ownVideo)
              if (activeVideoId) exclude.add(activeVideoId)
              const full = (
                await resolveFullLengthResilient(track, loadAbort?.signal, true, exclude).catch(
                  () => ({ stream: null, transient: true }),
                )
              ).stream
              if (mySeq !== loadSeq || get().current?.id !== track.id) return
              if (full && (full.url || full.videoId)) {
                const sameVideo = Boolean(
                  full.videoId &&
                    (full.videoId === ownVideo || full.videoId === activeVideoId),
                )
                if (!sameVideo) {
                  if (full.videoId) previewStream = { id: track.id, videoId: full.videoId }
                  if (full.url) {
                    if (full.videoId) streamTried = { id: track.id, urls: new Set([full.url]) }
                    playResolved(track, full.url, audioGraphAllowed(), 0)
                    return
                  }
                  if (full.videoId) {
                    void playViaYouTube(full.videoId, true, 0, mySeq)
                    return
                  }
                }
              }
              // No correct-length source exists: advance cleanly instead of playing the wrong track.
              shortSkipHandledFor = track.id
              skipShortPlayback(track.id)
            })()
            return false
          }

          if (duration > SHORT_TRACK_MAX_SECONDS) return true
          if (isExplicitShortPlayback(track, state.context)) return true
          if (shortSkipHandledFor === track.id) return false
          trace('duration:short-stream-detected', {
            ...traceTrack(track),
            detectedDuration: duration,
            iframe: iframeActive(),
            activeUrl: (activeStream?.url ?? track.src)?.slice(0, 140),
            context: state.context?.type ?? null,
            reason: 'stream duration is at or below 35s; holding audio and resolving full length',
          })
          const mySeq = loadSeq
          const activeUrl = activeStream?.id === track.id ? activeStream.url : track.src
          const activeVideoId = iframeActive() ? youtubeAudio.activeVideoId : null
          const resumeAt =
            iframeActive()
              ? youtubeAudio.currentTime
              : Number.isFinite(engine.currentTime) && engine.currentTime > 0
                ? engine.currentTime
                : 0
          // A 30-second stream loaded in normal playback: stop it from making sound right away,
          // then try to resolve the real full-length source for this track. Only skip to another
          // track when no full source exists after the bounded fresh lookup.
          if (shortUpgradeAttemptedFor !== track.id) {
            shortUpgradeAttemptedFor = track.id
            // Silence the short clip at once so a preview is never heard during normal playback.
            engine.hold()
            engine.pause()
            if (iframeActive()) youtubeAudio.pause()
            set({ loading: true })
            armWatchdog()
            void (async () => {
              const exclude = new Set<string>()
              const ownVideo = youtubeIdOf(track.id) ?? activeVideoId
              if (ownVideo) exclude.add(ownVideo)
              const full = (
                await resolveFullLengthResilient(track, loadAbort?.signal, true, exclude).catch(
                  () => ({ stream: null, transient: true }),
                )
              ).stream
              if (mySeq !== loadSeq || get().current?.id !== track.id) return
              if (full && (full.url || full.videoId)) {
                const sameVideo = Boolean(
                  full.videoId &&
                    (full.videoId === youtubeIdOf(track.id) || full.videoId === activeVideoId),
                )
                if (!sameVideo) {
                  if (full.videoId) previewStream = { id: track.id, videoId: full.videoId }
                  if (full.url && full.url !== activeUrl) {
                    if (full.videoId) streamTried = { id: track.id, urls: new Set([full.url]) }
                    shortSkipHandledFor = track.id
                    playResolved(track, full.url, audioGraphAllowed(), resumeAt)
                    return
                  }
                  if (!full.url && full.videoId) {
                    shortSkipHandledFor = track.id
                    void playViaYouTube(full.videoId, true, resumeAt, mySeq)
                    return
                  }
                }
              }
              if (shortSkipHandledFor === track.id) return
              trace('skip:short-stream-no-upgrade', {
                ...traceTrack(track),
                detectedDuration: duration,
                reason: 'short stream detected and full-length upgrade found no alternative',
              })
              shortSkipHandledFor = track.id
              skipShortPlayback(track.id)
            })()
            return false
          }
          trace('skip:short-stream-repeated', {
            ...traceTrack(track),
            detectedDuration: duration,
            reason: 'short stream duration reported again after upgrade attempt',
          })
          shortSkipHandledFor = track.id
          skipShortPlayback(track.id)
          return false
        },

        resumeAfterOffline: () => {
          const pending = offlineResume
          offlineResume = null
          const state = get()
          if (!pending || !state.current || state.current.id !== pending.trackId) {
            if (state.offlinePaused) set({ offlinePaused: false })
            return
          }
          // A deliberate pause (or queue end) while offline must stay paused.
          if (!isPlaybackWanted()) {
            set({ offlinePaused: false })
            return
          }
          const track = state.current
          errorStreak = 0
          iframeTried = false
          savedPosition = { trackId: track.id, time: pending.position }
          if (pending.position > 0) {
            useProgress.getState().reset(track.duration ?? 0)
            useProgress.getState().setTime(pending.position)
          }
          continuationSeq++
          activeContinuation = 0
          autoplayController?.abort()
          autoplayController = null
          armPlaybackIntent()
          set({ status: 'playing', loading: true, error: null, fatal: false, offlinePaused: false })
          // Same single-source load path and fresh generation token as a normal track start.
          void load(track, ++loadSeq, true, pending.position)
        },

        handleEnded: () => {
          // Sleep timer set to "end of current track": stop here instead of advancing.
          if (useSleepTimer.getState().consumeEndOfTrack()) {
            rewindActive()
            set({ status: 'paused', loading: false })
            return
          }
          const endedTrack = get().current
          if (endedTrack) {
            trace('ended:advance', {
              ...traceTrack(endedTrack),
              pos: get().pos,
              repeat: get().repeat,
              iframe: iframeActive(),
            })
          }
          // A linked track chain overrides the natural next position and shuffle.
          if (playChainedNext()) return
          const { pos, order, repeat } = get()
          const p = nextPosition(pos, order.length, repeat, true)
          if (p !== null) { startAt(p); return }
          // End of the queue with repeat off: Smart Autoplay keeps the music going (related online
          // tracks), falling back to the rest of the library, and only then rewinding to a stop.
          void continueAtEnd(pos)
        },

        recoverStream: () => {
          const state = get()
          if (!state.current || state.status !== 'playing' || recovering) return
          // Offline: do not reload a dead source in a loop. Hold the position and let the online
          // event resume the same track through the normal load path.
          if (state.current.online && isOffline()) {
            const time = iframeActive()
              ? youtubeAudio.currentTime
              : engine.currentTime || useProgress.getState().currentTime
            offlineResume = {
              trackId: state.current.id,
              position: Math.max(0, Number.isFinite(time) ? time : 0),
            }
            return
          }
          // A cold load (server extraction still running) must not be preempted: wait for the
          // first bytes instead of switching sources. Only recover a source that already failed or
          // has been stalled for a long time after loading.
          if (!engine.failed && Date.now() - loadStartedAt < 8_000) {
            trace('recoverStream:waiting-for-cold-load', {
              ...traceTrack(state.current),
              elapsedMs: Date.now() - loadStartedAt,
              loading: state.loading,
              isSwitching: engine.isSwitching,
              paused: engine.paused,
            })
            return
          }
          armPlaybackIntent()
          const targetId = state.current.id
          recovering = true
          void (async () => {
            try {
              if (iframeActive()) {
                const videoId = youtubeAudio.activeVideoId
                if (!videoId) return
                // A paused iframe only needs to resume; reloading it would restart the video and can
                // be refused in the background. Only reload when it is stuck while marked playing.
                if (youtubeAudio.paused) {
                  youtubeAudio.resume()
                  return
                }
                const time = youtubeAudio.currentTime
                youtubeAudio.pause()
                await youtubeAudio.play(videoId, true, time)
                return
              }
              const time = engine.currentTime || useProgress.getState().currentTime
              // Any iframe audio is stopped before the element retries.
              youtubeAudio.stop()
              // Paused by an OS/background interruption: resume the same loaded source instead of
              // reloading it (a reload interrupts the stream and can be refused while hidden).
              if (engine.paused && !engine.failed && !engine.isSwitching) {
                void tryPlay()
                return
              }
              // A stalled backend stream is retried on the same proxy first (fresh upstream
              // extraction); only a failed/rejected source rotates mirrors or uses the iframe.
              const stalled = get().current
              if (stalled && activeStream?.id === stalled.id && isBackendStreamUrl(activeStream.url)) {
                if (backendRetries < MAX_BACKEND_RETRIES) {
                  backendRetries++
                  trace('recoverStream:backend-retry', {
                    ...traceTrack(stalled),
                    elapsedMs: Date.now() - loadStartedAt,
                    time,
                  })
                  playResolved(
                    stalled,
                    withRetryParam(activeStream.url, Date.now()),
                    activeStream.cors,
                    time,
                  )
                  return
                }
                // The proxy already failed once: stop hammering it and rotate/fallback now.
                const stalledVideoId =
                  youtubeIdOf(stalled.id) ?? (previewStream?.id === stalled.id ? previewStream.videoId : null)
                if (stalledVideoId) markBackendStreamFailed(stalledVideoId)
              }
              // A YouTube-backed direct stream can rotate to another instance at the same position.
              if (await retryStream(time)) return
              if (get().current?.id !== targetId) return
              const current = get().current
              if (!current) return
              if (current.online) {
                const stream =
                  activeStream?.id === current.id
                    ? activeStream
                    : { id: current.id, url: current.src, cors: current.online === true && audioGraphAllowed() }
                activeStream = stream
                engine.hold()
                engine.load(stream.url, stream.cors, time)
                set({ status: 'playing', loading: true, error: null })
                armWatchdog()
                void tryPlay()
                return
              }
              if (!engine.paused) {
                engine.seek(time)
                void tryPlay()
              }
            } finally {
              recovering = false
            }
          })()
        },

        handleError: (reason) => {
          // Ignore duplicate error events while one recovery is already running.
          if (handlingError) return
          const failed = get().current
          if (failed) {
            const activeUrl = activeStream?.id === failed.id ? activeStream.url : failed.src
            trace('audio:error', {
              ...traceTrack(failed),
              reason,
              errorCode: engine.errorCode,
              iframeActive: iframeActive(),
              iframeFailed: youtubeAudio.hasFailed,
              activeUrl: activeUrl?.slice(0, 140),
              engineSrc: engine.el.currentSrc?.slice(0, 140),
              elapsedMs: Date.now() - loadStartedAt,
              errorStreak,
            })
          }
          // Losing connectivity is not a dead track: keep it selected at its current position and
          // resume it cleanly when the network returns (no error streak, no skip ahead).
          if (isOffline() && get().current) {
            const current = get().current
            if (!current) return
            const time = iframeActive()
              ? youtubeAudio.currentTime
              : Number.isFinite(engine.currentTime) && engine.currentTime > 0
                ? engine.currentTime
                : Math.max(0, useProgress.getState().currentTime || 0)
            offlineResume = {
              trackId: current.id,
              position: Math.max(0, Number.isFinite(time) ? time : 0),
            }
            playRequestToken++
            set((s) => ({
              status: 'paused',
              loading: false,
              error: null,
              fatal: false,
              offlinePaused: true,
              offlineSeq: s.offlineSeq + 1,
            }))
            return
          }
          handlingError = true
          void (async () => {
            let recovered = false
            try {
              recovered = await recoverFromError()
            } catch {
              recovered = false
            } finally {
              handlingError = false
            }
            // Only a track whose retries and fallbacks all failed reaches this point.
            if (recovered) return
            const failedTrack = get().current
            const failedVideoId = failedTrack
              ? youtubeIdOf(failedTrack.id) ?? (previewStream?.id === failedTrack.id ? previewStream.videoId : null)
              : null
            // A permanent failure is one the providers proved dead: a 410 Gone video, or the hidden
            // iframe reporting an unavailable / embedding-disabled video. Every other online failure
            // (proxy 5xx, timeout, truncated body, slow provider, iframe init on localhost) is
            // transient: keep the track selected with a Retry action instead of skipping past it.
            const permanent =
              (reason === 'player.error.iframe' && youtubeAudio.errorIsPermanent) ||
              Boolean(failedVideoId && isVideoGone(failedVideoId))
            const orderLength = get().order.length
            const holdWithRetry = Boolean(failedTrack && failedTrack.online === true && !permanent)
            const fatal = errorStreak + 1 >= MAX_CONSECUTIVE_ERRORS || orderLength <= 1 || holdWithRetry
            if (failedTrack) {
              trace('track:failed', {
                ...traceTrack(failedTrack),
                reason,
                errorStreak: errorStreak + 1,
                fatal,
                permanent,
                holdWithRetry,
                iframeFailed: youtubeAudio.hasFailed,
                iframePermanent: youtubeAudio.errorIsPermanent,
                errorCode: engine.errorCode,
                pos: get().pos,
                orderLength,
                elapsedMs: Date.now() - loadStartedAt,
              })
              recordMonitorEvent({
                type: 'audio_playback',
                message: reason,
                trackId: failedTrack.id,
                title: failedTrack.title,
                artist: failedTrack.artist,
              })
            }
            errorStreak++
            // Nothing recovered: stop every source and clear any held switch so a late iframe or
            // stalled element can never start playing under the error state.
            const { pos, order, repeat } = get()
            stopWatchdog()
            engine.releaseHold()
            engine.pause()
            if (iframeTried || iframeActive()) youtubeAudio.stop()
            // `errorSeq` bumps on every failure so the toast listener can react even to repeats.
            set((s) => ({ status: 'error', loading: false, error: reason, fatal, errorSeq: s.errorSeq + 1 }))
            if (fatal) {
              clearPlaybackIntent()
              if (holdWithRetry) {
                trace('track:held', {
                  ...(failedTrack ? traceTrack(failedTrack) : {}),
                  reason,
                  detail: 'transient failure after all recovery attempts; keeping the track selected with Retry',
                })
              }
              return
            }
            const p = nextPosition(pos, order.length, repeat === 'one' ? 'all' : repeat, false)
            if (p !== null) {
              trace('skip:next-track', {
                ...(failedTrack ? traceTrack(failedTrack) : {}),
                reason,
                permanent,
                errorStreak,
                nextPos: p,
                orderLength: order.length,
              })
              startAt(p)
            }
          })()
        },
      }
    },
    {
      name: 'monolith:player',
      storage: createScopedStorage(() => localStorage),
      version: 1,
      partialize: (s) => {
        const position = savedPosition.trackId === s.current?.id ? savedPosition.time : 0
        const snapshot = s.current ? buildPersistedSnapshot(s.queue, s.order, s.pos, position, s.context) : null
        return {
          shuffle: s.shuffle,
          repeat: s.repeat,
          volume: s.volume,
          muted: s.muted,
          smartAutoplay: s.smartAutoplay,
          ...(snapshot ? { snapshot } : {}),
        }
      },
      // Validate the stored settings and queue snapshot so corrupted or stale data can never
      // crash playback: any invalid part is simply ignored.
      merge: (persisted, current) => {
        const raw = persisted && typeof persisted === 'object' ? (persisted as Record<string, unknown>) : {}
        const next: PlayerState = { ...current }
        if (typeof raw.shuffle === 'boolean') next.shuffle = raw.shuffle
        if (raw.repeat === 'off' || raw.repeat === 'all' || raw.repeat === 'one') next.repeat = raw.repeat
        if (typeof raw.volume === 'number' && Number.isFinite(raw.volume)) {
          next.volume = Math.min(1, Math.max(0, raw.volume))
        }
        if (typeof raw.muted === 'boolean') next.muted = raw.muted
        if (typeof raw.smartAutoplay === 'boolean') next.smartAutoplay = raw.smartAutoplay
        const snapshot = validatePersistedSnapshot(raw.snapshot)
        if (snapshot) {
          // A saved queue snapshot holds the metadata from when it was stored. Apply the latest
          // shared / device edits before restoring it, so edits never revert after a reload.
          const queue = snapshot.queue.map(applyOverride)
          const currentTrack = queue[snapshot.order[snapshot.pos]]
          if (currentTrack) {
            next.queue = queue
            next.order = snapshot.order
            next.pos = snapshot.pos
            next.current = currentTrack
            next.context = snapshot.context
            next.status = 'paused'
            next.loading = false
            next.error = null
            next.fatal = false
            next.offlinePaused = false
            pendingRestore = { trackId: currentTrack.id, position: snapshot.position }
            savedPosition = { trackId: currentTrack.id, time: snapshot.position }
          }
        }
        return next
      },
    },
  ),
)

/**
 * Record the live playback position for the persisted queue snapshot. Called by the audio layer on a
 * gentle interval and when the page is hidden, so the next visit restores the queue at that point.
 */
export function capturePlaybackPosition(): void {
  const state = usePlayer.getState()
  if (!state.current) return
  const time = iframeActive() ? youtubeAudio.currentTime : engine.currentTime
  if (!Number.isFinite(time) || time < 0) return
  const position = Math.min(time, MAX_PERSISTED_POSITION)
  if (savedPosition.trackId === state.current.id && Math.abs(savedPosition.time - position) < 1) return
  savedPosition = { trackId: state.current.id, time: position }
  // An empty update runs the persist middleware and writes the new snapshot.
  usePlayer.setState({})
}

/** The URL currently loaded into the audio element for the active track (falls back to `src`). */
export function activeSourceUrl(): string | null {
  const current = usePlayer.getState().current
  if (!current) return null
  return activeStream?.id === current.id ? activeStream.url : current.src || null
}

/** True while audio is actively playing (used to defer disruptive service-worker reloads). */
export function isPlaybackActive(): boolean {
  const state = usePlayer.getState()
  if (state.status === 'playing') return true
  return iframeActive() && !youtubeAudio.paused
}

// Account switch: stop playback, drop the queue and load the new account's own preferences, so no
// track from the previous account stays queued or exposed.
onScopeChange(() => {
  clearPlaybackIntent()
  loadSeq++
  errorStreak = 0
  shortSkipHandledFor = ''
  shortUpgradeAttemptedFor = ''
  durationMismatchHandledFor = ''
  pendingRestore = null
  savedPosition = { trackId: '', time: 0 }
  queuedTopUp = null
  continuationSeq++
  activeContinuation = 0
  autoplayController?.abort()
  autoplayController = null
  loadAbort?.abort()
  loadAbort = null
  offlineResume = null
  streamTried = null
  previewStream = null
  activeStream = null
  recovering = false
  streamRotations = 0
  iframeTried = false
  try {
    youtubeAudio.stop()
  } catch {
    // The hidden player may not be created yet.
  }
  try {
    engine.pause()
    engine.seek(0)
  } catch {
    // The audio element may have no source loaded.
  }
  useProgress.getState().reset(0)
  usePlayer.setState({
    queue: [],
    order: [],
    pos: -1,
    current: null,
    context: null,
    status: 'idle',
    loading: false,
    error: null,
    fatal: false,
    offlinePaused: false,
    autoplayLoading: false,
    shuffle: false,
    repeat: 'off',
    volume: 0.8,
    muted: false,
    smartAutoplay: true,
  })
  void usePlayer.persist.rehydrate()
})

/**
 * A HTMLMediaElement `MediaError` code -> the i18n key for the toast detail line. 1 = aborted,
 * 2 = network (offline / CORS / mixed-content block), 3 = decode, 4 = source unsupported.
 */
const ERROR_KEY: Record<number, TKey> = {
  1: 'player.error.aborted',
  2: 'player.error.network',
  3: 'player.error.decode',
  4: 'player.error.source',
}

/** Plain functions wired to engine events in audio/init.ts (keeps errorStreak private to this module). */
export const engineHandlers = {
  play: () => usePlayer.setState({ status: 'playing' }),
  playing: () => {
    errorStreak = 0
    usePlayer.setState({ status: 'playing', loading: false, error: null, fatal: false })
  },
  waiting: () => usePlayer.setState({ loading: true }),
  canplay: () => usePlayer.setState({ loading: false }),
  pause: () => {
    // 'pause' also fires right before 'ended', during source swaps, and when a source fails to load;
    // none of those is a user pause.
    if (engine.ended || engine.isSwitching || engine.failed) return
    usePlayer.setState({ status: 'paused', loading: false })
  },
  ended: () => {
    // A late `ended` from the previous source during a swap, or from a dead element, must never
    // advance the queue a second time.
    if (engine.isSwitching || engine.failed) return
    usePlayer.getState().handleEnded()
  },
  error: () => {
    const code = engine.errorCode
    if (code === null) return
    usePlayer.getState().handleError(ERROR_KEY[code] ?? 'player.error.generic')
  },
}

/**
 * Handler set for the hidden IFrame fallback, wired in audio/init.ts. Mirrors `engineHandlers`, but
 * the failure / ended logic stays in this module so `errorStreak` and `iframeTried` stay private.
 * The state handlers ignore events from a detached player (a source switch stops the iframe first),
 * so a late `paused`/`ended` can never override the track the user just started.
 */
export const youtubeHandlers = {
  playing: () => {
    if (!iframeActive()) return
    errorStreak = 0
    usePlayer.setState({ status: 'playing', loading: false, error: null, fatal: false })
  },
  paused: () => {
    if (!iframeActive()) return
    usePlayer.setState({ status: 'paused', loading: false })
  },
  buffering: () => {
    if (!iframeActive()) return
    usePlayer.setState({ loading: true })
  },
  ended: () => {
    if (!iframeActive()) return
    usePlayer.getState().handleEnded()
  },
  error: () => {
    if (!youtubeAudio.hasFailed) return
    const track = usePlayer.getState().current
    trace('iframe:error', {
      track: track ? traceTrack(track) : null,
      videoId: youtubeAudio.activeVideoId,
      elapsedMs: Date.now() - loadStartedAt,
      reason: 'hidden YouTube iframe reported an error',
    })
    usePlayer.getState().handleError('player.error.iframe')
  },
}