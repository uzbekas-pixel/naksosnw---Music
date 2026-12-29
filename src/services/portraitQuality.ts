/**
 * Lightweight visual quality score for an artist portrait candidate.
 *
 * The automatic portrait picker wants clean studio / editorial headshots: a centred subject, a calm
 * dark or neutral background, and a darker lower area so a white artist name overlaid on the bottom
 * of a circular avatar stays readable. We sample the image on a tiny canvas and score those traits.
 * If the image host blocks canvas reads (no CORS), we still check dimensions and aspect ratio.
 */

export interface PortraitQuality {
  /** 0..1 aesthetic score; higher is better. */
  score: number
  /** True when the image is broken, too small or shaped like a banner / poster. */
  reject: boolean
  /** True when pixels could be sampled (CORS allowed). */
  readable: boolean
}

const SAMPLE = 48
const PROBE_TIMEOUT_MS = 1800

const clamp = (value: number): number => Math.min(1, Math.max(0, value))

function probeImage(url: string, cors: boolean): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      resolve(null)
      return
    }
    const img = new Image()
    if (cors) img.crossOrigin = 'anonymous'
    try {
      img.referrerPolicy = 'no-referrer'
    } catch {
      /* older browsers ignore it */
    }
    img.decoding = 'async'
    let done = false
    const finish = (value: HTMLImageElement | null) => {
      if (done) return
      done = true
      window.clearTimeout(timer)
      img.onload = null
      img.onerror = null
      resolve(value)
    }
    const timer = window.setTimeout(() => finish(null), PROBE_TIMEOUT_MS)
    img.onload = () => finish(img)
    img.onerror = () => finish(null)
    img.src = url
  })
}

interface RegionStats {
  mean: number
  variance: number
  edge: number
  saturation: number
}

function regionStats(
  lum: Float32Array,
  sat: Float32Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): RegionStats {
  const left = Math.max(0, Math.floor(x0 * SAMPLE))
  const right = Math.min(SAMPLE, Math.max(left + 1, Math.ceil(x1 * SAMPLE)))
  const top = Math.max(0, Math.floor(y0 * SAMPLE))
  const bottom = Math.min(SAMPLE, Math.max(top + 1, Math.ceil(y1 * SAMPLE)))
  let sum = 0
  let sumSq = 0
  let satSum = 0
  let edgeSum = 0
  let count = 0
  let edgeCount = 0
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = y * SAMPLE + x
      const value = lum[i]
      sum += value
      sumSq += value * value
      satSum += sat[i]
      count += 1
      if (x + 1 < right) {
        edgeSum += Math.abs(value - lum[i + 1])
        edgeCount += 1
      }
      if (y + 1 < bottom) {
        edgeSum += Math.abs(value - lum[i + SAMPLE])
        edgeCount += 1
      }
    }
  }
  const mean = count > 0 ? sum / count : 0
  const variance = count > 0 ? Math.max(0, sumSq / count - mean * mean) : 0
  return {
    mean,
    variance,
    edge: edgeCount > 0 ? edgeSum / edgeCount : 0,
    saturation: count > 0 ? satSum / count : 0,
  }
}

function readPixels(img: HTMLImageElement): { lum: Float32Array; sat: Float32Array } | null {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = SAMPLE
    canvas.height = SAMPLE
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, SAMPLE, SAMPLE)
    const data = ctx.getImageData(0, 0, SAMPLE, SAMPLE).data
    const lum = new Float32Array(SAMPLE * SAMPLE)
    const sat = new Float32Array(SAMPLE * SAMPLE)
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const r = data[i] / 255
      const g = data[i + 1] / 255
      const b = data[i + 2] / 255
      lum[p] = 0.2126 * r + 0.7152 * g + 0.0722 * b
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      sat[p] = max > 0.001 ? (max - min) / max : 0
    }
    return { lum, sat }
  } catch {
    // Canvas is tainted (no CORS headers) or the image could not be decoded.
    return null
  }
}

/**
 * Score one portrait candidate. Broken images and clear banners / low-resolution crops are rejected
 * so the picker can move to the next candidate or fall back to the clean monogram avatar.
 */
export async function scorePortraitImage(url: string): Promise<PortraitQuality> {
  // First try CORS mode so the pixels can be sampled; fall back to a plain probe for dimensions.
  const corsImg = await probeImage(url, true)
  let img = corsImg
  if (!img) img = await probeImage(url, false)
  if (!img) return { score: 0, reject: true, readable: false }

  const width = img.naturalWidth
  const height = img.naturalHeight
  if (width < 1 || height < 1) return { score: 0, reject: true, readable: false }

  const minDim = Math.min(width, height)
  const aspect = width / height
  if (minDim < 240 || aspect > 1.55 || aspect < 0.42) {
    return { score: 0.05, reject: true, readable: Boolean(corsImg) }
  }

  const resScore = clamp((minDim - 240) / 520)
  const aspectScore =
    aspect >= 0.72 && aspect <= 1.4
      ? 1
      : aspect > 1.4
        ? clamp((1.55 - aspect) / 0.15)
        : clamp((aspect - 0.42) / 0.3)

  const pixels = corsImg ? readPixels(corsImg) : null
  if (!pixels) {
    // Dimensions only: decent fallback score, still ranked below a verified clean portrait.
    return { score: 0.35 + resScore * 0.22 + aspectScore * 0.18, reject: false, readable: false }
  }

  const { lum, sat } = pixels
  const global = regionStats(lum, sat, 0, 0, 1, 1)
  if (global.variance < 0.0012) return { score: 0.1, reject: true, readable: true }

  // Calm background around the upper body: left / right / top bands, excluding the name overlay.
  const borderLeft = regionStats(lum, sat, 0, 0, 0.14, 0.78)
  const borderRight = regionStats(lum, sat, 0.86, 0, 1, 0.78)
  const borderTop = regionStats(lum, sat, 0, 0, 1, 0.1)
  const borderMean = (borderLeft.mean + borderRight.mean + borderTop.mean) / 3
  const borderEdge = (borderLeft.edge + borderRight.edge + borderTop.edge) / 3
  const borderSat = (borderLeft.saturation + borderRight.saturation + borderTop.saturation) / 3
  const center = regionStats(lum, sat, 0.28, 0.12, 0.72, 0.62)
  const bottom = regionStats(lum, sat, 0, 0.68, 1, 1)

  // A bright, busy lower area makes overlaid white artist names hard to read.
  const overlayScore = clamp((0.58 - bottom.mean) / 0.36) * clamp(1 - bottom.edge * 4)
  const darkBgScore = clamp((0.62 - borderMean) / 0.42)
  const calmScore = clamp(1 - borderEdge * 7) * clamp(1 - borderSat * 0.9)
  const focusScore = clamp(0.35 + Math.abs(center.mean - borderMean) * 1.4 + (center.edge - borderEdge) * 3)
  const cleanScore =
    clamp(1 - Math.max(0, global.saturation - 0.45) * 1.2) * clamp((0.86 - global.mean) / 0.5)

  // Clear posters / flyers: bright, saturated or very noisy frames.
  if (global.mean > 0.8 && borderEdge > 0.025) return { score: 0.15, reject: true, readable: true }
  if (bottom.mean > 0.82 && bottom.saturation > 0.38) return { score: 0.15, reject: true, readable: true }

  const score =
    resScore * 0.12 +
    aspectScore * 0.12 +
    calmScore * 0.22 +
    darkBgScore * 0.14 +
    overlayScore * 0.24 +
    focusScore * 0.08 +
    cleanScore * 0.08
  return { score: clamp(score), reject: false, readable: true }
}
