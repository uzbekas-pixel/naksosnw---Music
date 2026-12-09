import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { engine } from '@/audio/engine'
import { youtubeAudio } from '@/audio/youtube'
import { buildOrder, nextPosition, prevPosition, randomIndex, shuffled } from '@/audio/queue'
import { resolveStreamSrc, youtubeIdOf } from '@/services/discovery'
import { fetchAutoplayTracks } from '@/services/autoplay'
import type { TKey } from '@/lib/i18n'
import { useHistory } from '@/store/history'
import { useLibrary } from '@/store/library'
import { useProgress } from '@/store/progress'
import { useSleepTimer } from '@/store/sleepTimer'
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
  // settings (persisted)
  shuffle: boolean
  repeat: RepeatMode
  volume: number
  muted: boolean
  /** Smart Autoplay: top the queue up with related online tracks when it runs out. */
  smartAutoplay: boolean
  /** True while a Smart Autoplay lookup is in flight (drives the queue-sheet indicator). */
  autoplayLoading: boolean

  playQueue: (tracks: Track[], startIndex?: number, context?: QueueContext) => void
  shufflePlay: (tracks: Track[], context?: QueueContext) => void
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
  /** Report a dead source. `reason` is the i18n key naming the `MediaError`, rendered by the toast. */
  handleError: (reason: TKey) => void
}

let errorStreak = 0 // consecutive failed tracks; stops auto-skip from looping forever
/** Bumped on every `startAt`, so a slow async stream resolution can't clobber a newer track. */
let loadSeq = 0
/**
 * The stream URLs already tried for the playing YouTube track. A resolved public URL can 403 or
 * have expired by the time it is used, so on a failure the player asks for the next candidate (a
 * different Invidious / Piped instance) before it gives the track up for dead.
 */
let streamTried: { id: string; urls: Set<string> } | null = null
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

/** Guards against two Smart Autoplay lookups running at once (e.g. a `next` racing an auto-advance). */
let autoplayFetching = false

/** The hidden YouTube IFrame is the active source when a track has fallen back to it. */
const iframeActive = (): boolean => youtubeAudio.activeVideoId !== null

/**
 * Whether playback currently runs through the hidden YouTube IFrame rather than the audio element.
 * The element (and therefore the analyser) is idle in that case, so an audio scan must be skipped.
 */
export const isYouTubeFallbackActive = (): boolean => iframeActive()

/** Rewind whichever source is playing (queue end / sleep-timer stop) and leave it paused. */
const rewindActive = (): void => {
  if (iframeActive()) {
    youtubeAudio.seek(0)
    youtubeAudio.pause()
  } else {
    engine.seek(0)
  }
  useProgress.getState().setTime(0)
}

export const usePlayer = create<PlayerState>()(
  persist(
    (set, get) => {
      const tryPlay = async () => {
        const result = await engine.play()
        if (result === 'blocked') set({ status: 'paused', loading: false })
      }

      /**
       * Play a YouTube track through the hidden IFrame player — the guaranteed fallback when every
       * direct stream URL is unreachable (Vercel's datacenter IPs get 403 from googlevideo). The
       * audio element is silenced first so the two sources never overlap, and the iframe is given
       * the persisted volume / mute so it starts at the user's level.
       */
      const playViaYouTube = async (videoId: string, autoplay: boolean) => {
        engine.hold()
        engine.pause()
        iframeTried = true
        set({ status: autoplay ? 'playing' : 'paused', loading: true, error: null, fatal: false })
        await youtubeAudio.play(videoId, autoplay)
        const { volume, muted } = get()
        youtubeAudio.setVolume(volume)
        youtubeAudio.setMuted(muted)
      }

      /**
       * Point the engine at a track. A YouTube track (`yt-<id>`) is re-resolved to a fresh stream
       * first — its saved URL may point at the local backend (absent on a static deploy like Vercel)
       * or be an expired public-instance link — so a track saved in an earlier session still plays.
       */
      const load = async (track: Track, seq: number, autoplay: boolean) => {
        const videoId = youtubeIdOf(track.id)
        const src = track.src
        const cors = track.online === true
        streamTried = null
        iframeTried = false
        // Leaving a fallback track: tear the hidden iframe down before the next source starts.
        if (iframeActive()) youtubeAudio.stop()
        if (!videoId) {
          engine.load(src, cors)
          if (autoplay) void tryPlay()
          return
        }
        // Silence the outgoing track without the player mistaking it for a user pause, then resolve
        // a playable URL (backend proxy or a fresh public instance).
        engine.hold()
        engine.pause()
        const tried = new Set<string>()
        const resolved = await resolveStreamSrc(videoId, tried)
        if (seq !== loadSeq) return // another track was started while we resolved
        if (!resolved) {
          // No direct stream is obtainable at all: hand the exact videoId to the hidden iframe so
          // the track still makes sound instead of being silently skipped.
          await playViaYouTube(videoId, autoplay)
          return
        }
        tried.add(resolved)
        streamTried = { id: track.id, urls: tried }
        engine.load(resolved, true)
        if (autoplay) void tryPlay()
      }

      /**
       * A YouTube stream URL can 403 or expire between resolution and playback. Ask for the next
       * candidate from `resolveStreamSrc` (a different instance not yet tried) and, when one comes
       * back, reload it without counting a failure — so a single dead instance never surfaces as
       * "Source not found or not supported". When every candidate is gone the track is handed to the
       * hidden IFrame player; only a failure there is counted. Returns false once nothing is left.
       */
      const retryStream = async (): Promise<boolean> => {
        const state = streamTried
        const { current } = get()
        if (!state || !current || state.id !== current.id) return false
        const videoId = youtubeIdOf(current.id)
        if (!videoId || iframeTried) return false
        const next = await resolveStreamSrc(videoId, state.urls)
        // The user moved on while another candidate was resolving.
        if (state.id !== get().current?.id) return false
        if (next) {
          state.urls.add(next)
          engine.hold()
          engine.load(next, true)
          set({ status: 'playing', loading: true, error: null })
          void tryPlay()
          return true
        }
        // Every direct candidate is gone: fall back to the IFrame instead of skipping the track.
        await playViaYouTube(videoId, true)
        return true
      }

      const startAt = (pos: number, autoplay = true) => {
        const { queue, order } = get()
        const track = queue[order[pos]]
        if (!track) return
        set({
          pos,
          current: track,
          status: autoplay ? 'playing' : 'paused', // optimistic: UI flips instantly
          loading: true,
          error: null,
          fatal: false,
        })
        useProgress.getState().reset(track.duration ?? 0)
        void load(track, ++loadSeq, autoplay)
      }

      // The rest of the library that is not already queued. Only meaningful when the queue came
      // from a subset (liked / album / playlist / smart / search); the full library has nothing left.
      const autoplayCandidates = (): Track[] => {
        const { queue, context } = get()
        if (!context || context.type === 'library') return []
        const inQueue = new Set(queue.map((t) => t.id))
        return useLibrary.getState().tracks.filter((t) => !inQueue.has(t.id))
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
       * Smart Autoplay: when the queue runs out, fetch fresh online tracks matching the last played
       * track's artist and language (via `fetchAutoplayTracks`) and append them, so playback keeps
       * going instead of stopping. Returns false — letting the caller fall back to the library or
       * stop — when it is disabled, already running, offline, or the lookup finds nothing.
       */
      const topUpWithAutoplay = async (endedPos: number): Promise<boolean> => {
        if (!get().smartAutoplay || autoplayFetching) return false
        const last = get().current
        if (!last) return false
        autoplayFetching = true
        set({ autoplayLoading: true })
        try {
          const { queue, order, context } = get()
          const avoid = [...queue, ...useHistory.getState().entries]
          const tracks = await fetchAutoplayTracks(last, avoid)
          // The user may have started something else while the lookup was in flight.
          if (get().current?.id !== last.id || get().pos !== endedPos) return false
          if (tracks.length === 0) return false
          set({
            queue: [...queue, ...tracks],
            order: [...order, ...tracks.map((_, i) => queue.length + i)],
            context: context && context.type === 'library' ? context : { type: 'autoplay' },
          })
          return true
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
        set({ loading: true })
        if (await topUpWithAutoplay(endedPos)) { startAt(endedPos + 1); return }
        if (extendQueue()) { startAt(endedPos + 1); return }
        rewindActive()
        set({ status: 'paused', loading: false })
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
        shuffle: false,
        repeat: 'off',
        volume: 0.8,
        muted: false,
        smartAutoplay: true,
        autoplayLoading: false,

        playQueue: (tracks, startIndex = 0, context) => {
          if (tracks.length === 0) return
          errorStreak = 0 // a fresh, user-chosen queue gets a fresh failure budget
          const { order, pos } = buildOrder(tracks.length, startIndex, get().shuffle)
          set({ queue: tracks, order, context: context ?? null })
          startAt(pos)
        },

        shufflePlay: (tracks, context) => {
          if (tracks.length === 0) return
          set({ shuffle: true })
          get().playQueue(tracks, randomIndex(tracks.length), context)
        },

        play: () => {
          const { current, status, pos } = get()
          if (!current) return
          if (status === 'error') { startAt(pos); return } // source is dead: reload the track
          if (iframeActive()) { youtubeAudio.resume(); return }
          void tryPlay()
        },

        pause: () => {
          if (iframeActive()) { youtubeAudio.pause(); return }
          engine.pause()
        },

        togglePlay: () =>
          iframeActive()
            ? (youtubeAudio.paused ? get().play() : get().pause())
            : (engine.paused ? get().play() : get().pause()),

        next: () => {
          const { pos, order, repeat } = get()
          const p = nextPosition(pos, order.length, repeat, false)
          if (p !== null) { startAt(p); return }
          // At the end of a subset with repeat off: flow into the rest of the library.
          if (extendQueue()) startAt(pos + 1)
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

        hasAutoplayContinuation: () => autoplayCandidates().length > 0,

        resetToLibrary: () => {
          const library = useLibrary.getState().tracks
          if (library.length === 0) return
          // Only resume playback when the dismissed source was actually playing; a paused source
          // stays paused on the first library track.
          const wasPlaying = get().status === 'playing'
          errorStreak = 0 // a fresh, user-chosen queue gets a fresh failure budget
          const { order, pos } = buildOrder(library.length, 0, get().shuffle)
          set({ queue: library, order, context: { type: 'library' } })
          startAt(pos, wasPlaying)
        },

        seek: (seconds) => {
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

        handleEnded: () => {
          // Sleep timer set to "end of current track": stop here instead of advancing.
          if (useSleepTimer.getState().consumeEndOfTrack()) {
            rewindActive()
            set({ status: 'paused', loading: false })
            return
          }
          const { pos, order, repeat } = get()
          const p = nextPosition(pos, order.length, repeat, true)
          if (p !== null) { startAt(p); return }
          // End of the queue with repeat off: Smart Autoplay keeps the music going (related online
          // tracks), falling back to the rest of the library, and only then rewinding to a stop.
          void continueAtEnd(pos)
        },

        handleError: (reason) => {
          // First, try another stream URL for a YouTube track (the resolved one may have expired or
          // 403'd); only when no candidate is left is the track counted as failed and skipped.
          void (async () => {
            if (await retryStream()) return
            errorStreak++
            // A short run of failures means the queue itself is unplayable (offline, a provider that
            // went away, expired stream URLs). Give up rather than skipping through the whole library.
            const { pos, order, repeat } = get()
            const fatal = errorStreak >= MAX_CONSECUTIVE_ERRORS || order.length <= 1
            // `errorSeq` bumps on every failure so the toast listener can react even to repeats.
            set((s) => ({ status: 'error', loading: false, error: reason, fatal, errorSeq: s.errorSeq + 1 }))
            if (fatal) return
            const p = nextPosition(pos, order.length, repeat === 'one' ? 'all' : repeat, false)
            if (p !== null) startAt(p)
          })()
        },
      }
    },
    {
      name: 'monolith:player',
      version: 1,
      partialize: (s) => ({
        shuffle: s.shuffle,
        repeat: s.repeat,
        volume: s.volume,
        muted: s.muted,
        smartAutoplay: s.smartAutoplay,
      }),
    },
  ),
)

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
  ended: () => usePlayer.getState().handleEnded(),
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
    usePlayer.getState().handleError('player.error.iframe')
  },
}