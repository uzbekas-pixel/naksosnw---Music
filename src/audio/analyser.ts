import { engine } from '@/audio/engine'

/** Set to false to never touch the Web Audio graph (visualizer falls back to CSS bars). */
const ENABLE_ANALYSER = true

let setup: Promise<boolean> | null = null
let analyser: AnalyserNode | null = null
const data = new Uint8Array(32) // fftSize 64 -> 32 bins

function isIOSLike(): boolean {
  const ua = navigator.userAgent
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function isDesktopClass(): boolean {
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches && !isIOSLike()
}

/**
 * Attach an AnalyserNode to the playback element if it is safe to do so.
 * `allowed` must be false when any track is cross-origin (it would be muted without CORS).
 */
export function ensureAnalyser(allowed: boolean): Promise<boolean> {
  if (setup) return setup
  if (!ENABLE_ANALYSER || !allowed || typeof AudioContext === 'undefined' || !isDesktopClass()) {
    return Promise.resolve(false)
  }

  setup = (async () => {
    try {
      const ctx = new AudioContext()
      if (ctx.state !== 'running') await ctx.resume().catch(() => undefined)
      if (ctx.state !== 'running') {
        // Connecting a suspended context would silence the audio. Back off and retry later.
        void ctx.close()
        setup = null
        return false
      }
      const source = ctx.createMediaElementSource(engine.el)
      const node = ctx.createAnalyser()
      node.fftSize = 64
      node.smoothingTimeConstant = 0.82
      source.connect(node)
      node.connect(ctx.destination)
      analyser = node

      const wake = () => {
        if (ctx.state !== 'running') void ctx.resume().catch(() => undefined)
      }
      engine.on('play', wake)
      document.addEventListener('visibilitychange', wake)
      return true
    } catch {
      return false
    }
  })()

  return setup
}

/** Fills `out` with 0..1 levels (low to mid frequencies). Returns false if no analyser is attached. */
export function readLevels(out: number[]): boolean {
  if (!analyser) return false
  analyser.getByteFrequencyData(data)
  const usable = Math.floor(data.length * 0.7) // top bins are mostly empty
  const per = usable / out.length
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor(i * per)
    const to = Math.max(from + 1, Math.floor((i + 1) * per))
    let sum = 0
    for (let j = from; j < to; j++) sum += data[j]
    out[i] = Math.min(1, (sum / (to - from) / 255) * 1.25)
  }
  return true
}