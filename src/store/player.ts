import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { engine } from '@/audio/engine'
import { buildOrder, nextPosition, prevPosition, randomIndex, shuffled } from '@/audio/queue'
import { resolveStreamSrc, youtubeIdOf } from '@/services/discovery'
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
  error: string | null
  /** True once error handling gave up advancing: the rest of the queue looks unplayable. */
  fatal: boolean
  /** Bumped on every handled failure, so a listener can react without comparing error strings. */
  errorSeq: number
  // settings (persisted)
  shuffle: boolean
  repeat: RepeatMode
  volume: number
  muted: boolean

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
  setVolume: (v: number) => void
  toggleMute: () => void
  // called by engine event handlers
  handleEnded: () => void
  handleError: (message: string) => void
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

export const usePlayer = create<PlayerState>()(
  persist(
    (set, get) => {
      const tryPlay = async () => {
        const result = await engine.play()
        if (result === 'blocked') set({ status: 'paused', loading: false })
      }

      /**
       * Point the engine at a track. A YouTube track (`yt-<id>`) is re-resolved to a fresh stream
       * first — its saved URL may point at the local backend (absent on a static deploy like Vercel)
       * or be an expired public-instance link — so a track saved in an earlier session still plays.
       */
      const load = async (track: Track, seq: number, autoplay: boolean) => {
        const videoId = youtubeIdOf(track.id)
        let src = track.src
        let cors = track.online === true
        streamTried = null
        if (videoId) {
          // Silence the outgoing track without the player mistaking it for a user pause, then
          // resolve a playable URL (backend proxy or a fresh public instance).
          engine.hold()
          engine.pause()
          const tried = new Set<string>()
          const resolved = await resolveStreamSrc(videoId, tried)
          if (seq !== loadSeq) return // another track was started while we resolved
          if (resolved) tried.add(resolved)
          streamTried = { id: track.id, urls: tried }
          src = resolved ?? track.src
          cors = true
        }
        engine.load(src, cors)
        if (autoplay) void tryPlay()
      }

      /**
       * A YouTube stream URL can 403 or expire between resolution and playback. Ask for the next
       * candidate from `resolveStreamSrc` (a different instance not yet tried) and, when one comes
       * back, reload it without counting a failure — so a single dead instance never surfaces as
       * "Source not found or not supported". Returns false once every candidate is exhausted.
       */
      const retryStream = async (): Promise<boolean> => {
        const state = streamTried
        const { current } = get()
        if (!state || !current || state.id !== current.id) return false
        const videoId = youtubeIdOf(current.id)
        if (!videoId) return false
        const next = await resolveStreamSrc(videoId, state.urls)
        // Gave up, or the user moved on while the fallback was resolving.
        if (!next || state.id !== get().current?.id) return false
        state.urls.add(next)
        engine.hold()
        engine.load(next, true)
        set({ status: 'playing', loading: true, error: null })
        void tryPlay()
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
          if (status === 'error') { startAt(pos); return } // element is in a failed state: reload
          void tryPlay()
        },

        pause: () => engine.pause(),

        togglePlay: () => (engine.paused ? get().play() : get().pause()),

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
          if (engine.currentTime > 3) { get().seek(0); return }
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

        setVolume: (v) => {
          const volume = Math.min(1, Math.max(0, v))
          engine.setVolume(volume)
          engine.setMuted(false)
          set({ volume, muted: false })
        },

        toggleMute: () => {
          const muted = !get().muted
          engine.setMuted(muted)
          set({ muted })
        },

        handleEnded: () => {
          // Sleep timer set to "end of current track": stop here instead of advancing.
          if (useSleepTimer.getState().consumeEndOfTrack()) {
            engine.seek(0)
            useProgress.getState().setTime(0)
            set({ status: 'paused', loading: false })
            return
          }
          const { pos, order, repeat } = get()
          const p = nextPosition(pos, order.length, repeat, true)
          if (p !== null) { startAt(p); return }
          // End of a subset with repeat off: keep playing from the rest of the library.
          if (extendQueue()) { startAt(pos + 1); return }
          // Truly nothing left: rewind and stop.
          engine.seek(0)
          useProgress.getState().setTime(0)
          set({ status: 'paused', loading: false })
        },

        handleError: (message) => {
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
            set((s) => ({ status: 'error', loading: false, error: message, fatal, errorSeq: s.errorSeq + 1 }))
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
      partialize: (s) => ({ shuffle: s.shuffle, repeat: s.repeat, volume: s.volume, muted: s.muted }),
    },
  ),
)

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
    if (!engine.el.error) return
    usePlayer.getState().handleError(engine.errorMessage ?? 'Playback error')
  },
}