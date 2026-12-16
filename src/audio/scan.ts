/**
 * Quick loudness-envelope scan of the playing track, used to calibrate pasted lyrics against where
 * the vocals/sections actually enter. It steps the shared audio element across the track and reads
 * the analyser at each point; the caller owns the playhead afterwards (see `LyricsView`), so a scan
 * never leaves the listener somewhere else than where they were.
 */

import { engine } from '@/audio/engine'
import { hasAnalyser, readLevels } from '@/audio/graph'

/** Pause after starting playback at each point, long enough for the analyser to fill a few frames. */
const SETTLE_MS = 130
/** How long a single seek may take to land before we sample whatever is available. */
const SEEK_TIMEOUT_MS = 650
/** Element output level during a scan — audible to the analyser, discreet to the room. */
const SCAN_VOLUME = 0.02

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

/**
 * Sample a 0..1 energy value at `samples` evenly spaced points across `duration`. Returns `null`
 * when there is no analyser (mobile / Web Audio unavailable) or the duration is unknown, so the
 * caller keeps the structural estimate. The audio element is dropped to a near-silent level while
 * stepping, and restored before returning.
 */
export interface IntroEnergyScanResult {
  envelope: number[]
  windowSeconds: number
}

/**
 * Sample the opening window only, for automatic intro-delay detection. A short scan (about 36s)
 * keeps the behind-the-scenes check quick while still catching a long video intro before the main
 * beat/vocals enter. Returns null when no analyser is attached or the audio is not ready.
 */
export async function scanIntroEnergy(
  duration: number,
  windowSeconds = 36,
  samples = 26,
): Promise<IntroEnergyScanResult | null> {
  if (!(duration > 0) || !hasAnalyser() || engine.el.readyState < 1) return null
  const actualDuration = engine.duration > 0 ? engine.duration : duration
  const span = Math.min(actualDuration, Math.max(10, windowSeconds))
  const count = Math.max(8, Math.min(36, Math.round(samples)))
  const previousVolume = engine.el.volume
  const previousMuted = engine.el.muted
  engine.el.volume = SCAN_VOLUME
  engine.el.muted = false

  const levels = new Array<number>(4).fill(0)
  const envelope: number[] = []
  try {
    for (let i = 0; i < count; i++) {
      const target = (span * (i + 0.5)) / count
      engine.seek(target)
      const deadline = performance.now() + SEEK_TIMEOUT_MS
      while (performance.now() < deadline && Math.abs(engine.currentTime - target) > 0.35) {
        await wait(30)
      }
      void engine.play()
      await wait(SETTLE_MS)
      let peak = 0
      if (readLevels(levels)) peak = levels.reduce((sum, level) => sum + level, 0) / levels.length
      envelope.push(peak)
    }
  } finally {
    engine.pause()
    engine.el.volume = previousVolume
    engine.el.muted = previousMuted
  }
  return { envelope, windowSeconds: span }
}

export async function scanEnergy(duration: number, samples = 40): Promise<number[] | null> {
  if (!(duration > 0) || !hasAnalyser()) return null

  const count = Math.max(12, Math.min(56, Math.round(samples)))
  const previousVolume = engine.el.volume
  const previousMuted = engine.el.muted
  engine.el.volume = SCAN_VOLUME
  engine.el.muted = false

  const levels = new Array<number>(4).fill(0)
  const envelope: number[] = []
  try {
    for (let i = 0; i < count; i++) {
      const target = (duration * (i + 0.5)) / count
      engine.seek(target)
      const deadline = performance.now() + SEEK_TIMEOUT_MS
      while (performance.now() < deadline && Math.abs(engine.currentTime - target) > 0.35) {
        await wait(30)
      }
      void engine.play()
      await wait(SETTLE_MS)
      let peak = 0
      if (readLevels(levels)) peak = levels.reduce((sum, level) => sum + level, 0) / levels.length
      envelope.push(peak)
    }
  } finally {
    engine.pause()
    engine.el.volume = previousVolume
    engine.el.muted = previousMuted
  }
  return envelope
}
