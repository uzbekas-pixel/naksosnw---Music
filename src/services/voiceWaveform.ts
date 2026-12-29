/** Number of vertical bars used by every chat voice waveform. */
export const WAVE_BAR_COUNT = 48

type AudioCtxCtor = new () => AudioContext

/** Creates a temporary AudioContext when the browser has one (including webkit-prefixed builds). */
function createAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { AudioContext?: AudioCtxCtor; webkitAudioContext?: AudioCtxCtor }
  const Ctor = w.AudioContext ?? w.webkitAudioContext
  if (!Ctor) return null
  try {
    return new Ctor()
  } catch {
    return null
  }
}

/**
 * Decodes a recorded voice blob and samples real amplitude peaks across it, so each recording gets
 * its own waveform. The temporary AudioContext is always closed. Returns `undefined` when the
 * browser cannot decode the recording, so the caller can use `seededPeaks` instead.
 */
export async function analyzeVoicePeaks(blob: Blob, bars = WAVE_BAR_COUNT): Promise<number[] | undefined> {
  const ctx = createAudioContext()
  if (!ctx || typeof ctx.decodeAudioData !== 'function') return undefined
  try {
    const bytes = await blob.arrayBuffer()
    const buffer = await ctx.decodeAudioData(bytes)
    const data = buffer.getChannelData(0)
    const length = data.length
    if (!length) return undefined
    const size = Math.max(1, Math.floor(length / bars))
    const peaks: number[] = []
    for (let i = 0; i < bars; i++) {
      const start = i * size
      const end = Math.min(length, start + size)
      let peak = 0
      // Sample a bounded number of frames per bar so long recordings stay fast.
      const stride = Math.max(1, Math.floor((end - start) / 128))
      for (let j = start; j < end; j += stride) {
        const value = Math.abs(data[j])
        if (value > peak) peak = value
      }
      peaks.push(peak)
    }
    const max = Math.max(...peaks)
    if (!(max > 0.0001)) return undefined
    return peaks.map((peak) => Math.round(Math.min(1, Math.max(0.08, peak / max)) * 100) / 100)
  } catch {
    return undefined
  } finally {
    if (typeof ctx.close === 'function') void ctx.close().catch(() => undefined)
  }
}

/**
 * Deterministic waveform fallback. The same seed always gives the same shape, and different
 * message IDs give different shapes, so voice notes never look identical without decoding.
 */
export function seededPeaks(seed: string, bars = WAVE_BAR_COUNT): number[] {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  const random = () => {
    h += 0x6d2b79f5
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return Array.from({ length: bars }, () =>
    Math.round(Math.min(1, 0.16 + random() * 0.84) * 100) / 100,
  )
}
