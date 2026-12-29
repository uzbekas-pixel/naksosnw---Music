import { create } from 'zustand'
import { engine } from '@/audio/engine'
import { clearPlaybackIntent } from '@/audio/playbackIntent'
import { fadeOutAudio, resetAudioGain } from '@/audio/graph'

/** 'off' disables the timer, 'end' stops after the current track, a number is a minutes countdown. */
export type SleepPreset = 'off' | 15 | 30 | 45 | 60 | 'end'

/** Quick presets, in the order they are shown in the UI. */
export const SLEEP_PRESETS: SleepPreset[] = ['off', 15, 30, 45, 60, 'end']

/** Seconds the volume takes to fade out just before playback pauses. */
const FADE_SECONDS = 3

let deadline = 0
let tick = 0
// Bumped whenever the timer is changed, so a fade in flight can tell it was superseded.
let token = 0

function stopTicking() {
  if (tick) window.clearInterval(tick)
  tick = 0
}

interface SleepState {
  preset: SleepPreset
  /** Seconds left on a countdown preset; null when off or waiting for the track to end. */
  remaining: number | null
  /** True while the volume is fading out ahead of the automatic pause. */
  fading: boolean
  setPreset: (preset: SleepPreset) => void
  cancel: () => void
  /** Player hook: returns true when "end of current track" consumed this track end. */
  consumeEndOfTrack: () => boolean
}

export const useSleepTimer = create<SleepState>((set, get) => {
  const expire = async () => {
    const my = ++token
    stopTicking()
    const wasFading = get().fading
    set({ remaining: 0, fading: true })
    // Normally the fade already ran over the final seconds of the countdown; this only fires when
    // the clock jumps straight past zero (e.g. the tab was throttled), so we still fade cleanly.
    if (!wasFading) await fadeOutAudio(FADE_SECONDS)
    if (my !== token) return // cancelled or restarted while fading
    clearPlaybackIntent() // the timer is a deliberate stop: never auto-resume on return
    engine.pause() // the engine 'pause' event updates the player store
    resetAudioGain()
    set({ preset: 'off', remaining: null, fading: false })
  }

  const onTick = () => {
    const remaining = Math.max(0, Math.round((deadline - Date.now()) / 1000))
    set({ remaining })
    if (remaining <= 0) {
      void expire()
    } else if (remaining <= FADE_SECONDS && !get().fading) {
      // Start the voice fade over the last few seconds so the volume reaches silence exactly at zero.
      set({ fading: true })
      void fadeOutAudio(remaining)
    }
  }

  return {
    preset: 'off',
    remaining: null,
    fading: false,

    setPreset: (preset) => {
      token++
      stopTicking()
      resetAudioGain()
      if (preset === 'off') {
        set({ preset: 'off', remaining: null, fading: false })
        return
      }
      if (preset === 'end') {
        set({ preset: 'end', remaining: null, fading: false })
        return
      }
      deadline = Date.now() + preset * 60_000
      set({ preset, remaining: preset * 60, fading: false })
      tick = window.setInterval(onTick, 1000)
    },

    cancel: () => get().setPreset('off'),

    consumeEndOfTrack: () => {
      if (get().preset !== 'end') return false
      token++
      stopTicking()
      set({ preset: 'off', remaining: null, fading: false })
      return true
    },
  }
})
