import { engine } from '@/audio/engine'
import { useLibrary } from '@/store/library'

/** Center frequencies (Hz) of the five EQ bands, low to high. */
export const EQ_FREQUENCIES = [60, 230, 910, 3600, 14000] as const
export const EQ_MIN_DB = -12
export const EQ_MAX_DB = 12

/** Set to false to never attach an analyser (the visualizer then falls back to CSS bars). */
const ENABLE_ANALYSER = true

let ctx: AudioContext | null = null
let bands: BiquadFilterNode[] = []
let mainGain: GainNode | null = null
let crossGain: GainNode | null = null
let fadeGain: GainNode | null = null
let analyser: AnalyserNode | null = null
let setup: Promise<boolean> | null = null
let pendingGains: number[] = EQ_FREQUENCIES.map(() => 0)

const spectrum = new Uint8Array(32) // fftSize 64 -> 32 bins
let fadePrevVolume: number | null = null

/** Listeners for AudioContext state transitions; see `onContextStateChange`. */
const stateListeners = new Set<(state: string) => void>()

function isIOSLike(): boolean {
  const ua = navigator.userAgent
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function isDesktopClass(): boolean {
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches && !isIOSLike()
}

const clampDb = (db: number) => Math.min(EQ_MAX_DB, Math.max(EQ_MIN_DB, db))

/** Cross-origin audio is silenced when routed through Web Audio, so the graph is only safe when every track is local. */
export function audioGraphAllowed(): boolean {
  return useLibrary.getState().tracks.every((track) => {
    try {
      return new URL(track.src, location.href).origin === location.origin
    } catch {
      return false
    }
  })
}

/**
 * Build the single shared Web Audio graph: element → EQ bands → fade gain → (analyser) → output.
 * `createMediaElementSource` may only be called once per element, so the equalizer, the sleep-timer
 * fade and the visualizer all reuse this one graph instead of each wiring their own.
 */
export function ensureGraph(allowed: boolean): Promise<boolean> {
  if (setup) return setup
  if (!allowed || typeof AudioContext === 'undefined') return Promise.resolve(false)

  setup = (async () => {
    try {
      const context = new AudioContext()
      if (context.state !== 'running') await context.resume().catch(() => undefined)
      if (context.state !== 'running') {
        // Connecting a suspended context would silence the audio. Back off and retry on a gesture.
        void context.close()
        setup = null
        return false
      }

      const source = context.createMediaElementSource(engine.el)
      // The mix bus: the primary element and the crossfade element both feed the EQ bands.
      const main = context.createGain()
      main.gain.value = 1
      source.connect(main)

      bands = EQ_FREQUENCIES.map((freq, i) => {
        const band = context.createBiquadFilter()
        band.type = 'peaking'
        band.frequency.value = freq
        band.Q.value = 1
        band.gain.value = pendingGains[i]
        return band
      })
      const gain = context.createGain()
      gain.gain.value = 1

      let node: AudioNode = main
      for (const band of bands) {
        node.connect(band)
        node = band
      }
      node.connect(gain)

      let tail: AudioNode = gain
      if (ENABLE_ANALYSER && isDesktopClass()) {
        const analyserNode = context.createAnalyser()
        analyserNode.fftSize = 64
        analyserNode.smoothingTimeConstant = 0.82
        gain.connect(analyserNode)
        analyser = analyserNode
        tail = analyserNode
      }
      tail.connect(context.destination)

      ctx = context
      mainGain = main
      fadeGain = gain

      context.onstatechange = () => {
        for (const listener of stateListeners) listener(context.state)
      }

      const wake = () => {
        if (context.state !== 'running') void context.resume().catch(() => undefined)
      }
      engine.on('play', wake)
      document.addEventListener('visibilitychange', wake)
      return true
    } catch {
      setup = null
      return false
    }
  })()

  return setup
}

/** Build the graph if the whole library can safely be routed through Web Audio. */
export function activateAudioGraph(): Promise<boolean> {
  return ensureGraph(audioGraphAllowed())
}

/** Whether FFT data is available (true only when the graph was built on a desktop-class device). */
export function hasAnalyser(): boolean {
  return analyser !== null
}

/**
 * Observe AudioContext state transitions. Mobile browsers interrupt the context (iOS names the
 * state "interrupted") when the output device disappears or another app takes the audio session,
 * which is a signal the UI can act on. Returns an unsubscribe function.
 */
export function onContextStateChange(listener: (state: string) => void): () => void {
  stateListeners.add(listener)
  return () => {
    stateListeners.delete(listener)
  }
}

/** Apply per-band gains in dB. Safe before the graph exists: values are remembered and applied on attach. */
export function setEqGains(gains: number[]): void {
  pendingGains = EQ_FREQUENCIES.map((_, i) => clampDb(gains[i] ?? 0))
  if (!bands.length || !ctx) return
  const now = ctx.currentTime
  bands.forEach((band, i) => {
    try {
      band.gain.cancelScheduledValues(now)
      band.gain.setTargetAtTime(pendingGains[i], now, 0.02)
    } catch {
      band.gain.value = pendingGains[i]
    }
  })
}

/** Fills `out` with 0..1 levels (low to mid frequencies). Returns false if no analyser is attached. */
export function readLevels(out: number[]): boolean {
  if (!analyser) return false
  analyser.getByteFrequencyData(spectrum)
  const usable = Math.floor(spectrum.length * 0.7) // top bins are mostly empty
  const per = usable / out.length
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor(i * per)
    const to = Math.max(from + 1, Math.floor((i + 1) * per))
    let sum = 0
    for (let j = from; j < to; j++) sum += spectrum[j]
    out[i] = Math.min(1, (sum / (to - from) / 255) * 1.25)
  }
  return true
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

/** Ramp the output to silence over `seconds`, using the graph gain node when available. */
export async function fadeOutAudio(seconds: number): Promise<void> {
  if (fadeGain && ctx) {
    const now = ctx.currentTime
    try {
      fadeGain.gain.cancelScheduledValues(now)
      fadeGain.gain.setValueAtTime(fadeGain.gain.value, now)
      fadeGain.gain.linearRampToValueAtTime(0, now + seconds)
    } catch {
      fadeGain.gain.value = 0
    }
    await wait(seconds * 1000)
    return
  }
  // No graph (cross-origin audio, unsupported browser or a suspended context): ramp the element volume.
  const el = engine.el
  fadePrevVolume = el.volume
  const steps = Math.max(1, Math.round(seconds * 20))
  for (let i = 1; i <= steps; i++) {
    el.volume = Math.max(0, fadePrevVolume * (1 - i / steps))
    await wait((seconds * 1000) / steps)
  }
  el.volume = 0
}

/** Restore full output after a fade (also used when the timer is cancelled mid-fade). */
export function resetAudioGain(): void {
  if (fadeGain && ctx) {
    const now = ctx.currentTime
    try {
      fadeGain.gain.cancelScheduledValues(now)
      fadeGain.gain.setValueAtTime(1, now)
    } catch {
      fadeGain.gain.value = 1
    }
  }
  if (fadePrevVolume !== null) {
    engine.el.volume = fadePrevVolume
    fadePrevVolume = null
  }
}

/**
 * Route a second audio element into the shared graph through its own gain node, so a crossfade
 * can blend it with the primary element. Returns the gain node, or null when Web Audio is
 * unavailable (cross-origin audio, a suspended context). The element's own volume still applies.
 */
export function attachSecondaryElement(el: HTMLAudioElement): GainNode | null {
  if (!ctx || !bands.length) return null
  if (crossGain) return crossGain
  try {
    const source = ctx.createMediaElementSource(el)
    const gain = ctx.createGain()
    gain.gain.value = 0
    source.connect(gain)
    gain.connect(bands[0])
    crossGain = gain
    return gain
  } catch {
    return null
  }
}

/**
 * Start a crossfade: the secondary element (the outgoing track's tail) jumps to full while the
 * primary (the incoming track) starts silent, then both ramp over `seconds`. Call right before
 * advancing the primary to the next track.
 */
export function beginCrossfade(seconds: number): void {
  if (!ctx || !mainGain || !crossGain) return
  const now = ctx.currentTime
  try {
    crossGain.gain.cancelScheduledValues(now)
    crossGain.gain.setValueAtTime(1, now)
    mainGain.gain.cancelScheduledValues(now)
    mainGain.gain.setValueAtTime(0, now)
    crossGain.gain.linearRampToValueAtTime(0, now + seconds)
    mainGain.gain.linearRampToValueAtTime(1, now + seconds)
  } catch {
    crossGain.gain.value = 0
    mainGain.gain.value = 1
  }
}

/** Reset the mix bus to the primary element at full output (after a crossfade, or when aborted). */
export function endCrossfade(): void {
  if (!ctx) return
  const now = ctx.currentTime
  if (mainGain) {
    try {
      mainGain.gain.cancelScheduledValues(now)
      mainGain.gain.setValueAtTime(1, now)
    } catch {
      mainGain.gain.value = 1
    }
  }
  if (crossGain) {
    try {
      crossGain.gain.cancelScheduledValues(now)
      crossGain.gain.setValueAtTime(0, now)
    } catch {
      crossGain.gain.value = 0
    }
  }
}
