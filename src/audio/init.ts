import { engine } from '@/audio/engine'
import { registerActions, setMetadata, setPlaybackState, updatePositionState } from '@/audio/mediaSession'
import { engineHandlers, usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'
import { trackMeta } from '@/store/library'

let initialised = false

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
  engine.on('timeupdate', () => progress.setTime(engine.currentTime))
  engine.on('seeked', () => progress.setTime(engine.currentTime))
  engine.on('loadedmetadata', () => progress.setDuration(engine.duration))
  engine.on('durationchange', () => progress.setDuration(engine.duration))
  engine.on('progress', () => progress.setBuffered(engine.bufferedEnd))

  // 4. Media Session: lock-screen buttons call the SAME store actions as the UI.
  registerActions({
    play: () => usePlayer.getState().play(),
    pause: () => usePlayer.getState().pause(),
    next: () => usePlayer.getState().next(),
    previous: () => usePlayer.getState().prev(),
    seekTo: (s) => usePlayer.getState().seek(s),
  })

  // 5. Store -> Media Session (metadata on track change, state on status change).
  usePlayer.subscribe((state, prev) => {
    if (state.current !== prev.current) {
      setMetadata(state.current, state.current ? trackMeta(state.current) : undefined)
    }
    if (state.status !== prev.status) setPlaybackState(state.status)
  })

  const positionEvents = ['loadedmetadata', 'durationchange', 'play', 'pause', 'seeked', 'ratechange'] as const
  for (const e of positionEvents) engine.on(e, () => updatePositionState(engine.el))

  // 6. Returning from background: timers may have been throttled, so re-sync from the element.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    progress.setTime(engine.currentTime)
    progress.setDuration(engine.duration)
    progress.setBuffered(engine.bufferedEnd)
    if (usePlayer.getState().current && !engine.isSwitching && !engine.ended) {
      usePlayer.setState({ status: engine.paused ? 'paused' : 'playing' })
    }
  })
}