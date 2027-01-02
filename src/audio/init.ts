import { engine } from '@/audio/engine'
import { youtubeAudio } from '@/audio/youtube'
import { activateAudioGraph } from '@/audio/graph'
import { initCrossfade } from '@/audio/crossfade'
import { initAmbientMixer } from '@/audio/ambientMixer'
import { initPrefetch } from '@/audio/prefetch'
import { initAcousticProfiles } from '@/services/acousticProfiles'
import { syncAudioBalance } from '@/services/audioBalance'
import { initTrimSilence } from '@/services/trimSilence'
import { initOfflineCache } from '@/services/offlineCache'
import { initDiscoveryJournal } from '@/services/discoveryJournal'
import { startOutputGuard } from '@/audio/outputGuard'
import { startStatsTracking } from '@/audio/statsTracker'
import { clearPlaybackIntent, isPlaybackWanted } from '@/audio/playbackIntent'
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
import { capturePlaybackPosition, engineHandlers, notePlaybackProgress, usePlayer, youtubeHandlers } from '@/store/player'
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
  // reload/reselect its URL at the live position using the existing player source. Bounded per
  // track so a dead network can never cause an endless reload loop or battery drain in the
  // background; the budget resets on the next track or the next explicit user play.
  // Cold yt-dlp / proxy extraction can take several seconds: give the first audio bytes plenty of
  // time before any stall recovery runs, so a slow start is never mistaken for a dead source.
  const STALL_RECOVERY_MS = 5_000
  const MAX_STALL_RECOVERIES = 2
  let recoverTimer = 0
  let stallRecoveries = 0
  const clearRecovery = () => {
    if (!recoverTimer) return
    window.clearTimeout(recoverTimer)
    recoverTimer = 0
  }
  const scheduleRecovery = () => {
    if (recoverTimer) return
    const state = usePlayer.getState()
    if (!state.current || state.status !== 'playing' || !isPlaybackWanted()) return
    // Only streamed sources need network recovery; a local file stalling is not fixed by reloading.
    if (!state.current.online && youtubeAudio.activeVideoId === null) return
    recoverTimer = window.setTimeout(() => {
      recoverTimer = 0
      const latest = usePlayer.getState()
      if (!latest.current || latest.status !== 'playing' || !isPlaybackWanted()) return
      if (stallRecoveries >= MAX_STALL_RECOVERIES) {
        // Give up on a source that stays stalled after every recovery: surface the normal error
        // toast and let the player skip instead of hanging silently.
        latest.handleError('player.error.iframe')
        return
      }
      stallRecoveries++
      latest.recoverStream()
      // If the source makes no progress after a recovery, check again on the next window instead
      // of waiting for an event that may never come.
      scheduleRecovery()
    }, STALL_RECOVERY_MS)
  }

  engine.on('timeupdate', () => {
    // Ignore events from the outgoing source while a new track is still being attached.
    if (engine.isSwitching) return
    notePlaybackProgress(engine.currentTime)
    progress.setTime(engine.currentTime)
    // The lock-screen scrubber needs periodic updates while playing in the background, not only on
    // state changes (some browsers pause timeupdate delivery to hidden pages).
    if (Date.now() - lastPositionSync >= 1000) syncPosition()
  })
  engine.on('seeked', () => {
    if (engine.isSwitching) return
    progress.setTime(engine.currentTime)
  })
  engine.on('loadedmetadata', () => {
    // A stale metadata event from the previous source must never be judged against the new track.
    if (engine.isSwitching) return
    // A normal stream that reports a 30-second clip (or an overlong wrong upload) is rejected by
    // the duration guard; keep the expected hint instead of showing the wrong total time.
    if (usePlayer.getState().handlePlaybackDuration(engine.duration)) progress.setDuration(engine.duration)
  })
  engine.on('durationchange', () => {
    if (engine.isSwitching) return
    if (usePlayer.getState().handlePlaybackDuration(engine.duration)) progress.setDuration(engine.duration)
  })
  engine.on('progress', () => {
    if (engine.isSwitching) return
    progress.setBuffered(engine.bufferedEnd)
  })

  // 3b. Hidden IFrame fallback -> player / progress. Wired like the engine, so a track that fell
  //     back to the iframe drives the same status, loading state, seek bar and duration a direct
  //     stream would — the UI cannot tell the two sources apart.
  youtubeAudio.on('playing', youtubeHandlers.playing)
  youtubeAudio.on('paused', youtubeHandlers.paused)
  youtubeAudio.on('buffering', youtubeHandlers.buffering)
  youtubeAudio.on('ended', youtubeHandlers.ended)
  youtubeAudio.on('error', youtubeHandlers.error)
  youtubeAudio.on('timeupdate', () => {
    // A detached iframe emits nothing useful: never let a stale tick overwrite the new track's time.
    if (youtubeAudio.activeVideoId === null) return
    notePlaybackProgress(youtubeAudio.currentTime)
    progress.setTime(youtubeAudio.currentTime)
    syncPosition()
  })
  youtubeAudio.on('duration', () => {
    if (usePlayer.getState().handlePlaybackDuration(youtubeAudio.duration)) {
      progress.setDuration(youtubeAudio.duration)
    }
  })

  // 4. Media Session: lock-screen buttons call the SAME store actions as the UI. The ±10s skip
  //    buttons seek relative to whichever source is live (the element or the hidden iframe).
  registerActions({
    play: () => usePlayer.getState().play(),
    pause: () => usePlayer.getState().pause(),
    stop: () => {
      // Stop clears the play intent and rewinds to the start; the lock-screen controls and scrubber
      // are synced through the normal store/position updates.
      const player = usePlayer.getState()
      player.pause()
      player.seek(0)
      progress.setTime(0)
      syncPosition()
    },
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
  engine.on('playing', () => notePlaybackProgress(engine.currentTime))
  youtubeAudio.on('playing', () => notePlaybackProgress(youtubeAudio.currentTime))

  // 6. Store -> Media Session (metadata on track change, state on status change). Sync the restored
  //    track once up front so the lock screen has metadata before the next track change.
  {
    const initial = usePlayer.getState()
    if (initial.current) setMetadata(initial.current, metadataFor(initial.current, initial.context))
    setPlaybackState(initial.status)
  }
  usePlayer.subscribe((state, prev) => {
    const trackChanged = state.current !== prev.current
    const contextChanged = state.current !== null && state.context !== prev.context
    if (trackChanged) {
      clearRecovery()
      stallRecoveries = 0
    }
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

  // 6b. Keep the one persistent <audio> element attached to the document and keep the armed source
  //     playing while the app is hidden or in the background, for every track source (local,
  //     Search, sections). An OS interruption pause keeps the play intent, so playback resumes
  //     through the same element. An explicit pause/stop clears the intent and is never undone.
  let hiddenResumeTimer = 0
  const resumeInBackground = () => {
    engine.ensureAttached()
    if (document.visibilityState !== 'hidden' || !isPlaybackWanted()) return
    const player = usePlayer.getState()
    if (!player.current || player.status === 'idle' || player.status === 'error') return
    if (youtubeAudio.activeVideoId !== null) {
      if (youtubeAudio.paused && !youtubeAudio.hasFailed) {
        youtubeAudio.refreshKeepAlive()
        youtubeAudio.resume()
      }
      return
    }
    if (engine.paused && !engine.failed && !engine.ended && !engine.isSwitching) {
      // Never clear the play intent here: if the browser refuses, the foreground reconcile retries.
      void engine.play().then((result) => {
        if (result === 'blocked') usePlayer.setState({ status: 'paused', loading: false })
      })
    }
  }
  const scheduleBackgroundResume = () => {
    if (document.visibilityState !== 'hidden' || !isPlaybackWanted()) return
    if (hiddenResumeTimer) return
    hiddenResumeTimer = window.setTimeout(() => {
      hiddenResumeTimer = 0
      resumeInBackground()
    }, 250)
  }
  engine.on('pause', scheduleBackgroundResume)
  youtubeAudio.on('paused', scheduleBackgroundResume)
  engine.on('playing', () => setPlaybackState('playing'))
  youtubeAudio.on('playing', () => setPlaybackState('playing'))

  // 7. Background transitions: hiding the page never pauses or tears down the active source. The
  //    hidden iframe's silent audio session stays armed, and on every return path (visibility,
  //    pageshow, unfreeze/resume, network back, focus) reconcile the live source with the
  //    listener's play intent — resuming an OS/network pause through the SAME source and recovering
  //    a stream that made no progress while hidden. An explicit user pause clears the intent and is
  //    never overridden.
  let hiddenAt = 0
  let hiddenPos = 0
  const activeTime = () =>
    youtubeAudio.activeVideoId !== null ? youtubeAudio.currentTime : engine.currentTime

  const reconcileForeground = () => {
    engine.ensureAttached()
    if (document.visibilityState !== 'visible') return
    if (youtubeAudio.activeVideoId !== null) youtubeAudio.refreshKeepAlive()
    const player = usePlayer.getState()
    const wanted = isPlaybackWanted() && player.current !== null
    const awayMs = hiddenAt > 0 ? Date.now() - hiddenAt : 0
    const stalledWhileHidden =
      awayMs > 12_000 && Math.abs(activeTime() - hiddenPos) < 1 && player.current?.online === true
    hiddenAt = 0
    // The hidden IFrame is the source: the engine's fields are stale, so read from the iframe and
    // keep both the UI store and the lock-screen scrubber in sync with its real play state.
    if (youtubeAudio.activeVideoId !== null) {
      progress.setTime(youtubeAudio.currentTime)
      progress.setDuration(youtubeAudio.duration)
      if (player.current && !youtubeAudio.hasFailed) {
        if (youtubeAudio.paused) {
          if (wanted) {
            usePlayer.setState({ status: 'playing', loading: false })
            youtubeAudio.resume()
          } else {
            usePlayer.setState({ status: 'paused', loading: false })
          }
        } else if (player.status !== 'playing') {
          usePlayer.setState({ status: 'playing' })
        } else if (wanted && stalledWhileHidden) {
          player.recoverStream()
        }
      }
      syncPosition()
      return
    }
    progress.setTime(engine.currentTime)
    progress.setDuration(engine.duration)
    progress.setBuffered(engine.bufferedEnd)
    if (player.current && !engine.isSwitching && !engine.ended) {
      if (engine.paused && wanted && !engine.failed) {
        // Resume through the same element (keeps mobile background-playback permission) after an
        // OS/network interruption paused an online stream in the background.
        usePlayer.setState({ status: 'playing', loading: false })
        void engine.play().then((result) => {
          if (result === 'blocked') {
            clearPlaybackIntent()
            usePlayer.setState({ status: 'paused', loading: false })
          }
        })
      } else if (!engine.failed) {
        if (engine.paused) usePlayer.setState({ status: 'paused', loading: false })
        else if (player.status !== 'playing') usePlayer.setState({ status: 'playing' })
        if (!engine.paused && wanted && stalledWhileHidden) player.recoverStream()
      }
    }
    syncPosition()
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now()
      hiddenPos = activeTime()
      engine.ensureAttached()
      if (youtubeAudio.activeVideoId !== null) youtubeAudio.refreshKeepAlive()
      resumeInBackground()
      syncPosition()
      return
    }
    reconcileForeground()
  })
  document.addEventListener('freeze', () => { capturePlaybackPosition() })
  document.addEventListener('resume', reconcileForeground)
  window.addEventListener('pageshow', reconcileForeground)
  window.addEventListener('offline', () => {
    // Do not pause or clear the current source when the connection drops: audio already buffered
    // keeps playing. A source that really fails while offline is held by the player store and
    // resumed through the normal load path when the online event fires below.
    engine.ensureAttached()
  })
  window.addEventListener('online', () => {
    usePlayer.getState().resumeAfterOffline()
    reconcileForeground()
  })
  window.addEventListener('focus', reconcileForeground)

  // 8. Smart crossfade: blend the outgoing track's tail into the next one near its end.
  initCrossfade()

  // 8a. Personal audio features: acoustic profiles, soft mono/balance, trim/fade, focus ambience,
  //     offline cache and the quiet discovery journal. Each one is wired to the single audio sources
  //     above, so no feature ever spawns a second audio element or bypasses the generation tokens.
  syncAudioBalance()
  initAcousticProfiles()
  initTrimSilence()
  initAmbientMixer()
  initOfflineCache()
  initDiscoveryJournal()

  // 8b. Warm the next track's source ahead of time so auto-advance never stalls while the tab is
  //     backgrounded or the phone is locked.
  initPrefetch()

  // 9. Local listening metrics for "naksosnw - Music Wrapped".
  startStatsTracking()

  // 10. Pause when the audio output disappears (headphones unplugged, Bluetooth dropped).
  startOutputGuard()

  // 11. Listening history: append every track heard per day, kept across sessions in localStorage.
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
  document.addEventListener('freeze', savePosition)
  window.addEventListener('pagehide', savePosition)

  // 11c. One quiet note when playback is held waiting for the network to come back.
  let seenOfflineSeq = usePlayer.getState().offlineSeq
  usePlayer.subscribe((state) => {
    if (state.offlineSeq === seenOfflineSeq) return
    seenOfflineSeq = state.offlineSeq
    useLocalTracks.getState().notify('warn', t('player.offlinePaused'))
  })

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
