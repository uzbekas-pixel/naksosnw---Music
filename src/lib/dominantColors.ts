const cache = new Map<string, string[]>()

/**
 * Extract up to three dominant colors from an image URL, biased toward vivid tones and ignoring
 * near-black / near-white pixels. Returns [] when the image can't be read (tainted canvas, error),
 * so callers can fall back to the theme accent. Results are memoised per URL.
 */
export function extractPalette(src: string): Promise<string[]> {
  const cached = cache.get(src)
  if (cached && cached.length > 0) return Promise.resolve(cached)
  return load(src).then((colors) => {
    // Never cache an empty result: a CORS or network failure may be temporary, and the caller
    // already has a deterministic track palette to show in the meantime.
    if (colors.length > 0) cache.set(src, colors)
    return colors
  })
}

/** Stable, track-specific palette used until (or instead of) a readable cover palette. */
export function seedPalette(seed: string, accent: string): string[] {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const hue = Math.abs(hash) % 360
  return [
    `hsl(${hue} 68% 52%)`,
    accent,
    `hsl(${(hue + 58) % 360} 64% 46%)`,
  ]
}

/** First hue (0–359) found in an `rgb(...)` or `hsl(...)` colour string, for wave tinting. */
export function hueOfColor(color: string | undefined, fallback = 196): number {
  if (!color) return fallback
  const hsl = /^hsl\(\s*([\d.]+)/i.exec(color.trim())
  if (hsl) return ((Number(hsl[1]) % 360) + 360) % 360
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(color.trim())
  if (!rgb) return fallback
  const r = Number(rgb[1]) / 255
  const g = Number(rgb[2]) / 255
  const b = Number(rgb[3]) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  if (d === 0) return fallback
  let hue = 0
  if (max === r) hue = ((g - b) / d) % 6
  else if (max === g) hue = (b - r) / d + 2
  else hue = (r - g) / d + 4
  hue *= 60
  return ((hue % 360) + 360) % 360
}

function load(src: string): Promise<string[]> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    img.onload = () => resolve(sample(img))
    img.onerror = () => resolve([])
    img.src = src
  })
}

function sample(img: HTMLImageElement): string[] {
  const size = 32
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return []

  try {
    context.drawImage(img, 0, 0, size, size)
  } catch {
    return []
  }

  let pixels: Uint8ClampedArray
  try {
    pixels = context.getImageData(0, 0, size, size).data
  } catch {
    return [] // tainted canvas: cross-origin art without CORS
  }

  // Quantise to 5 bits per channel and weight by saturation so flat/grey areas don't dominate.
  const bins = new Map<number, { r: number; g: number; b: number; n: number }>()
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue
    const r = pixels[i]
    const g = pixels[i + 1]
    const b = pixels[i + 2]
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const lum = (r + g + b) / 3
    if (lum < 24 || lum > 236) continue
    const sat = max === 0 ? 0 : (max - min) / max
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
    const bin = bins.get(key) ?? { r: 0, g: 0, b: 0, n: 0 }
    const weight = 0.35 + sat
    bin.r += r * weight
    bin.g += g * weight
    bin.b += b * weight
    bin.n += weight
    bins.set(key, bin)
  }

  return [...bins.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, 3)
    .map((bin) => `rgb(${Math.round(bin.r / bin.n)}, ${Math.round(bin.g / bin.n)}, ${Math.round(bin.b / bin.n)})`)
}
