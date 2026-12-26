import { engine } from '@/audio/engine'
import { youtubeAudio } from '@/audio/youtube'
import { activateAudioGraph } from '@/audio/graph'
import { initCrossfade } from '@/audio/crossfade'
import { initPrefetch } from '@/audio/prefetch'
import { startOutputGuard } from '@/audio/outputGuard'
import { startStatsTracking } from '@/audio/statsTracker'
import {
  clearPositionState,
  registerActions,
  setMetadata,
  setPlaybackState,
  updatePosition,
  updatePositionState,
} from '@/audio/mediaSession'
import { t } from '@/lib/i18n'
import { isGeneratedCover } from '@/services/defaultCovers'
import { useHistory } from '@/store/history'
import { useLocalTracks } from '@/store/localTracks'
import { capturePlaybackPosition, engineHandlers, usePlayer, youtubeHandlers } from '@/store/player'
import { useProgress } from '@/store/progress'
import { trackMeta, useLibrary } from '@/store/library'
import type { QueueContext, Track } from '@/data/types'

let initialised = false

/**
 * Lock-screen metadata: the track's album art, labelled with the album title — or, for a
 * playlist queue, the playlist's name (user content, so it is never translated).
 */
function metadataFor(track: Track, context: QueueContext | null) {
  const base = trackMeta(track)
  const library = useLibrary.getState()
  let album = base.album
  let artwork = base.artwork
  if (context?.type === 'album') {
    const entry = library.albumsById[context.id]
    album = entry?.title ?? album
    artwork = artwork ?? entry?.artwork
  } else if (context?.type === 'playlist') {
    const entry = library.playlistsById[context.id]
    album = entry?.name ?? album
    artwork = artwork ?? entry?.artwork
  }
  // A built-in fallback cover is not a real image: hand the Media Session nothing so the lock screen
  // shows the app's own icon instead of a generated placeholder.
  return { album, artwork: isGeneratedCover(artwork) ? undefined : artwork }
}

/** Call exactly once, before React renders. Safe against double invocation. */
export function initAudio() {
  if (initialised) return
  initialised = true

  // 1. Restore persisted settings onto the element.
  const { volume, muted, repeat } = usePlayer.getState()
  engine.setVolume(volume)
  engine.setMuted(muted)
  engine.setLoop(repeat === 'one')

  // 2. Engine events -> player store.
  engine.on('play', engineHandlers.play)
  engine.on('playing', engineHandlers.playing)
  engine.on('waiting', engineHandlers.waiting)
  engine.on('canplay', engineHandlers.canplay)
  engine.on('pause', engineHandlers.pause)
  engine.on('ended', engineHandlers.ended)
  engine.on('error', engineHandlers.error)

  // 3. Engine events -> progress store (high-frequency, isolated).
  const progress = useProgress.getState()

  // Keep the OS lock-screen scrubber tracking whichever source is live (element or hidden iframe).
  let lastPositionSync = 0
  const syncPosition = () => {
    lastPositionSync = Date.now()
    if (youtubeAudio.activeVideoId !== null) {
      updatePosition(youtubeAudio.currentTime, youtubeAudio.duration, youtubeAudio.playbackRate)
    } else {
      updatePositionState(engine.el)
    }
  }

  // Online stream stall watchdog: give a buffering source a few seconds to recover by itself, then
  // reload/reselect its URL at the live position using the existing player source.
  const STALL_RECOVERY_MS = 8000
  let recoverTimer = 0
  const clearRecovery = () => {
    if (!recoverTimer) return
    window.clearTimeout(recoverTimer)
    recoverTimer = 0
  }
  const scheduleRecovery = () => {
    if (recoverTimer) return
    const state = usePlayer.getState()
    if (!state.current || state.status !== 'playing') return
    // Only streamed sources need network recovery; a local file stalling is not fixed by reloading.
    if (!state.current.online && youtubeAudio.activeVideoId === null) return
    recoverTimer = window.setTimeout(() => {
      recoverTimer = 0
      const latest = usePlayer.getState()
      if (latest.current && latest.status === 'playing') latest.recoverStream()
    }, STALL_RECOVERY_MS)
  }

  engine.on('timeupdate', () => {
    progress.setTime(engine.currentTime)
    // The lock-screen scrubber needs periodic updates while playing in the background, not only on
    // state changes (some browsers pause timeupdate delivery to hidden pages).
    if (Date.now() - lastPositionSync >= 1000) syncPosition()
  })
  engine.on('seeked', () => progress.setTime(engine.currentTime))
  engine.on('loadedmetadata', () => progress.setDuration(engine.duration))
  engine.on('durationchange', () => progress.setDuration(engine.duration))
  engine.on('progress', () => progress.setBuffered(engine.bufferedEnd))

  // 3b. Hidden IFrame fallback -> player / progress. Wired like the engine, so a track that fell
  //     back to the iframe drives the same status, loading state, seek bar and duration a direct
  //     stream would — the UI cannot tell the two sources apart.
  youtubeAudio.on('playing', youtubeHandlers.playing)
  youtubeAudio.on('paused', youtubeHandlers.paused)
  youtubeAudio.on('buffering', youtubeHandlers.buffering)
  youtubeAudio.on('ended', youtubeHandlers.ended)
  youtubeAudio.on('error', youtubeHandlers.error)
  youtubeAudio.on('timeupdate', () => {
    progress.setTime(youtubeAudio.currentTime)
    if (youtubeAudio.activeVideoId !== null) syncPosition()
  })
  youtubeAudio.on('duration', () => progress.setDuration(youtubeAudio.duration))

  // 4. Media Session: lock-screen buttons call the SAME store actions as the UI. The ±10s skip
  //    buttons seek relative to whichever source is live (the element or the hidden iframe).
  registerActions({
    play: () => usePlayer.getState().play(),
    pause: () => usePlayer.getState().pause(),
    next: () => usePlayer.getState().next(),
    previous: () => usePlayer.getState().prev(),
    seekTo: (s) => usePlayer.getState().seek(s),
    seekBy: (delta) => {
      if (!usePlayer.getState().current) return
      const time = youtubeAudio.activeVideoId !== null ? youtubeAudio.currentTime : engine.currentTime
      usePlayer.getState().seek(Math.max(0, time + delta))
    },
  })

  // 5. Build the shared Web Audio graph (equalizer + sleep-timer fade) from the first real play,
  //    which is also a user gesture the AudioContext can resume from.
  engine.on('play', () => void activateAudioGraph())

  // 6. Store -> Media Session (metadata on track change, state on status change).
  usePlayer.subscribe((state, prev) => {
    const trackChanged = state.current !== prev.current
    const contextChanged = state.current !== null && state.context !== prev.context
    if (trackChanged) clearRecovery()
    if (trackChanged || contextChanged) {
      if (trackChanged) clearPositionState()
      setMetadata(state.current, state.current ? metadataFor(state.current, state.context) : undefined)
    }
    if (state.status !== prev.status) setPlaybackState(state.status)
  })

  const positionEvents = [
    'loadedmetadata',
    'durationchange',
    'play',
    'playing',
    'pause',
    'waiting',
    'canplay',
    'seeked',
    'ratechange',
    'ended',
  ] as const
  for (const e of positionEvents) engine.on(e, syncPosition)
  // The hidden iframe updates its position on its own tick / seek events; mirror those to the OS.
  for (const e of ['playing', 'paused', 'buffering', 'ended', 'duration'] as const) {
    youtubeAudio.on(e, syncPosition)
  }
  // Stall recovery: if an online source stays buffering/waiting too long (common when the screen
  // turns off and the network is throttled), reload it near the current position instead of
  // leaving silent loading forever. Reuse the same engine/iframe instance — never a second audio.
  engine.on('waiting', scheduleRecovery)
  engine.on('stalled', scheduleRecovery)
  engine.on('playing', clearRecovery)
  engine.on('canplay', clearRecovery)
  engine.on('pause', clearRecovery)
  engine.on('ended', clearRecovery)
  engine.on('error', clearRecovery)
  youtubeAudio.on('buffering', scheduleRecovery)
  youtubeAudio.on('playing', clearRecovery)
  youtubeAudio.on('paused', clearRecovery)
  youtubeAudio.on('ended', clearRecovery)
  youtubeAudio.on('error', clearRecovery)

  // 7. Background transitions: keep the hidden iframe's silent audio session armed, and when the
  //    page returns to the foreground recover an unexpected pause that the OS applied while hidden.
  //    A pause requested by the user (status 'paused') is never overridden.
  document.addEventListener('visibilitychange', () => {
    if (youtubeAudio.activeVideoId !== null) youtubeAudio.refreshKeepAlive()
    if (document.visibilityState !== 'visible') return
    const player = usePlayer.getState()
    // The hidden IFrame is the source: the engine's fields are stale, so read from the iframe and
    // keep both the UI store and the lock-screen scrubber in sync with its real play state.
    if (youtubeAudio.activeVideoId !== null) {
      progress.setTime(youtubeAudio.currentTime)
      progress.setDuration(youtubeAudio.duration)
      if (player.current && !youtubeAudio.hasFailed) {
        const shouldPlay = player.status === 'playing' && youtubeAudio.paused
        usePlayer.setState({ status: youtubeAudio.paused ? 'paused' : 'playing' })
        if (shouldPlay) {
          youtubeAudio.resume()
          usePlayer.setState({ status: 'playing' })
        }
      }
      syncPosition()
      return
    }
    progress.setTime(engine.currentTime)
    progress.setDuration(engine.duration)
    progress.setBuffered(engine.bufferedEnd)
    if (player.current && !engine.isSwitching && !engine.ended) {
      const shouldResume = player.status === 'playing' && engine.paused && !engine.failed
      usePlayer.setState({ status: engine.paused ? 'paused' : 'playing' })
      if (shouldResume) {
        // Resume through the same element (keeps mobile background-playback permission) after an
        // OS/network interruption paused an online stream in the background.
        void engine.play().then((result) => {
          if (result === 'blocked') usePlayer.setState({ status: 'paused', loading: false })
        })
      }
    }
    syncPosition()
  })

  // 8. Smart crossfade: blend the outgoing track's tail into the next one near its end.
  initCrossfade()

  // 8b. Warm the next track's source ahead of time so auto-advance never stalls while the tab is
  //     backgrounded or the phone is locked.
  initPrefetch()

  // 9. Local listening metrics for "naksosnw - Music Wrapped".
  startStatsTracking()

  // 10. Pause when the audio output disappears (headphones unplugged, Bluetooth dropped).
  startOutputGuard()

  // 11. Session listening history: remember every track heard this session (cleared on restart).
  usePlayer.subscribe((state, prev) => {
    if (state.current && state.current !== prev.current) useHistory.getState().push(state.current)
  })

  // 11b. Persist the active queue + playback position for the next visit. Writes are throttled so a
  //      long track does not hammer localStorage, and flushed when the page is hidden or closed.
  let lastPositionSave = 0
  const savePosition = () => capturePlaybackPosition()
  const saveThrottled = () => {
    const now = Date.now()
    if (now - lastPositionSave < 5000) return
    lastPositionSave = now
    savePosition()
  }
  engine.on('timeupdate', saveThrottled)
  youtubeAudio.on('timeupdate', saveThrottled)
  engine.on('seeked', savePosition)
  engine.on('pause', savePosition)
  engine.on('ended', savePosition)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') savePosition()
  })
  window.addEventListener('pagehide', savePosition)

  // 12. Playback failures: turn a dead source into a visible toast instead of a silent skip. The
  //     player store already caps how many times it auto-skips; `errorSeq` bumps on every handled
  //     failure so repeats still surface, and `fatal` marks the point where it stopped advancing.
  let seenErrorSeq = usePlayer.getState().errorSeq
  usePlayer.subscribe((state) => {
    if (state.errorSeq === seenErrorSeq) return
    seenErrorSeq = state.errorSeq
    const reason = state.error
    // The player has already retried and tried fallback sources before reaching this point. Show a
    // clear final message only for a stopped queue, and a light "skipping" note for one bad track.
    const message = state.fatal
      ? state.current?.online
        ? t('player.streamUnavailable')
        : t('player.playbackStopped')
      : t('player.playbackFailed', { title: state.current?.title ?? '' })
    useLocalTracks.getState().notify('error', message, state.fatal && reason ? [t(reason)] : [])
  })
}