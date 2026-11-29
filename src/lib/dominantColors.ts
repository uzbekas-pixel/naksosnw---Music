const cache = new Map<string, string[]>()

/**
 * Extract up to three dominant colors from an image URL, biased toward vivid tones and ignoring
 * near-black / near-white pixels. Returns [] when the image can't be read (tainted canvas, error),
 * so callers can fall back to the theme accent. Results are memoised per URL.
 */
export function extractPalette(src: string): Promise<string[]> {
  const cached = cache.get(src)
  if (cached) return Promise.resolve(cached)
  return load(src).then((colors) => {
    cache.set(src, colors)
    return colors
  })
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
