import type { TKey } from '@/lib/i18n'

/**
 * High-resolution "lyrics share card" renderer.
 *
 * Draws a social-ready 1080×1350 PNG (Instagram 4:5) straight onto a canvas: a clean themed
 * gradient backdrop, up to four selected lyric lines in clean typography, and light app branding,
 * with the track artwork confined to the bottom footer thumbnail. Everything is drawn by hand with
 * the Canvas 2D API so the export is crisp, dependency-free and identical on every device — no DOM
 * rasterizer involved.
 */

export type CardThemeId = 'cover' | 'glass' | 'sunset' | 'paper'

/** The four card looks, in the order they appear in the picker. */
export const CARD_THEMES: readonly { id: CardThemeId; label: TKey }[] = [
  { id: 'cover', label: 'card.theme.cover' },
  { id: 'glass', label: 'card.theme.glass' },
  { id: 'sunset', label: 'card.theme.sunset' },
  { id: 'paper', label: 'card.theme.paper' },
]

/** Full export size (4:5). The preview renders the same layout at a smaller scale. */
export const CARD_WIDTH = 1080
export const CARD_HEIGHT = 1350

/**
 * Card typeface: Inter first, then Plus Jakarta Sans and Apple's display face, then the platform
 * UI font. None are bundled, so on a machine without them the system face steps in — but the stack
 * keeps the copy consistent, crisp and airy wherever a modern sans is installed.
 */
const CARD_FONT = '"Inter", "Plus Jakarta Sans", "SF Pro Display", system-ui, sans-serif'

/** Lyric copy metrics: a light-medium weight and a balanced rhythm (authored for the 1080px export). */
const LYRIC_WEIGHT = 500
const LYRIC_LINE_SPACING = 1.32
const LYRIC_PARA_GAP = 0.55
/** Auto-fit bounds: the lyric font steps down from max to min until the block fits its zone. */
const LYRIC_FONT_MAX = 52
const LYRIC_FONT_MIN = 34
/** Clear vertical separation kept between the header brand mark and the quote mark below it. */
const HEADER_BRAND_GAP = 44
/** Generous gap kept between the header quote mark and the first lyric line. */
const HEADER_QUOTE_GAP = 50
/** Distance from the bottom edge of the card to the bottom of the cover thumbnail. */
const FOOTER_BOTTOM_MARGIN = 80
/** Minimum clearance guaranteed between the lyric block and the top of the cover thumbnail. */
const FOOTER_CLEARANCE = 64

export interface CardRenderOptions {
  title: string
  artist: string
  lines: string[]
  theme: CardThemeId
  accent: string
  /** Decoded cover art, or null when the track has none (a generated monogram is drawn instead). */
  artwork: CanvasImageSource | null
  /** Backing-store scale: 1 = full 1080p export, 0.5 = preview. */
  scale?: number
}

/** `#RRGGBB` -> `rgba(r,g,b,a)`; non-hex input falls back to the accent untouched. */
function rgba(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return hex
  const n = Number.parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

/** Ink colours for a theme: the primary text, the muted secondary, and the quote-mark accent. */
function themeInk(theme: CardThemeId, accent: string) {
  if (theme === 'paper') {
    return { main: '#111114', muted: 'rgba(17,17,20,0.62)', brand: 'rgba(17,17,20,0.85)', quote: accent }
  }
  return { main: '#FFFFFF', muted: 'rgba(255,255,255,0.72)', brand: 'rgba(255,255,255,0.92)', quote: accent }
}

/** Paint the theme backdrop. Artwork is never used here — the cover lives only in the footer thumbnail. */
function paintBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  theme: CardThemeId,
  accent: string,
) {
  if (theme === 'cover') {
    // A clean, rich dark gradient — no blurry artwork — so the lyric copy stays high-contrast.
    const g = ctx.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, '#17171D')
    g.addColorStop(0.5, '#0D0D11')
    g.addColorStop(1, '#08080A')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    // An optional, very soft accent glow in the top corner for a touch of depth.
    const glow = ctx.createRadialGradient(w * 0.18, h * 0.1, 0, w * 0.18, h * 0.1, w)
    glow.addColorStop(0, rgba(accent, 0.28))
    glow.addColorStop(1, rgba(accent, 0))
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, w, h)
    return
  }
  if (theme === 'glass') {
    const g = ctx.createLinearGradient(0, 0, w, h)
    g.addColorStop(0, '#16161B')
    g.addColorStop(1, '#0A0A0C')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    const glow = ctx.createRadialGradient(w * 0.88, h * 0.04, 0, w * 0.88, h * 0.04, w * 0.9)
    glow.addColorStop(0, rgba(accent, 0.34))
    glow.addColorStop(1, rgba(accent, 0))
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, w, h)
    // A soft inner border that reads as frosted glass.
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'
    ctx.lineWidth = Math.max(1, w * 0.0018)
    ctx.strokeRect(w * 0.03, w * 0.03, w * 0.94, h - w * 0.06)
    return
  }
  if (theme === 'sunset') {
    const g = ctx.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, '#FFB25E')
    g.addColorStop(0.45, '#FF7A59')
    g.addColorStop(0.75, '#D6455E')
    g.addColorStop(1, '#6E2A6B')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    return
  }
  // paper
  ctx.fillStyle = '#F4F4F1'
  ctx.fillRect(0, 0, w, h)
}

/**
 * Greedy word wrap within `maxWidth` for the font already set on the context. Words are kept whole
 * so apostrophes (`o'`, `g'`) and digraphs (`sh`) never split mid-word; only a single word that is
 * itself wider than the card is broken character by character, so nothing ever bleeds off the edge.
 */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']
  const out: string[] = []
  let line = ''

  const addWord = (word: string) => {
    // A lone word still too wide: hard-break it so it stays on the card.
    if (ctx.measureText(word).width > maxWidth) {
      if (line) {
        out.push(line)
        line = ''
      }
      let chunk = ''
      for (const ch of word) {
        if (chunk && ctx.measureText(chunk + ch).width > maxWidth) {
          out.push(chunk)
          chunk = ch
        } else {
          chunk += ch
        }
      }
      line = chunk
      return
    }
    if (!line) {
      line = word
      return
    }
    const candidate = `${line} ${word}`
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate
    } else {
      out.push(line)
      line = word
    }
  }

  for (const word of words) addWord(word)
  if (line) out.push(line)
  return out.length > 0 ? out : ['']
}

/** A rounded rectangle path (manual, so it works on browsers without `ctx.roundRect`). */
function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

/** Draw the cover art clipped to a rounded square; a themed monogram stands in when there is none. */
function drawArtwork(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  artwork: CanvasImageSource | null,
  accent: string,
  initials: string,
) {
  const radius = size * 0.16
  ctx.save()
  roundRectPath(ctx, x, y, size, size, radius)
  ctx.clip()
  if (artwork) {
    const iw = (artwork as HTMLImageElement).width || size
    const ih = (artwork as HTMLImageElement).height || size
    const ratio = Math.max(size / iw, size / ih)
    const dw = iw * ratio
    const dh = ih * ratio
    ctx.drawImage(artwork, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh)
  } else {
    const g = ctx.createLinearGradient(x, y, x + size, y + size)
    g.addColorStop(0, accent)
    g.addColorStop(1, rgba(accent, 0.35))
    ctx.fillStyle = g
    ctx.fillRect(x, y, size, size)
    ctx.fillStyle = 'rgba(0,0,0,0.55)'
    ctx.font = `600 ${Math.round(size * 0.42)}px ${CARD_FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(initials, x + size / 2, y + size / 2 + size * 0.02)
  }
  ctx.restore()
  ctx.save()
  roundRectPath(ctx, x, y, size, size, radius)
  ctx.strokeStyle = 'rgba(255,255,255,0.16)'
  ctx.lineWidth = Math.max(1, size * 0.012)
  ctx.stroke()
  ctx.restore()
}

/** The decorative equalizer bars + wordmark drawn at the top of every card. */
function drawBrand(ctx: CanvasRenderingContext2D, x: number, y: number, unit: number, accent: string, brand: string) {
  const heights = [0.5, 1, 0.7, 0.9]
  const barW = unit * 0.16
  const gap = unit * 0.12
  heights.forEach((hf, i) => {
    const bh = unit * hf
    ctx.fillStyle = i === 1 ? accent : brand
    roundRectPath(ctx, x + i * (barW + gap), y + (unit - bh), barW, bh, barW / 2)
    ctx.fill()
  })
  ctx.fillStyle = brand
  ctx.font = `600 ${Math.round(unit * 0.62)}px ui-monospace, "SF Mono", Menlo, monospace`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('NAKSOSNW - MUSIC', x + 4 * (barW + gap), y + unit * 0.9)
}

/**
 * Render the lyrics card onto a fresh canvas at the requested scale. Purely synchronous — callers
 * can `toDataURL`/`toBlob` the result for preview or export.
 */
export function renderLyricCard(opts: CardRenderOptions): HTMLCanvasElement {
  const scale = opts.scale ?? 1
  const w = Math.round(CARD_WIDTH * scale)
  const h = Math.round(CARD_HEIGHT * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  const ink = themeInk(opts.theme, opts.accent)
  paintBackground(ctx, w, h, opts.theme, opts.accent)

  // Layout constants are authored for the 1080px export; `px` scales them to the requested size so
  // the preview is a faithful miniature of the full-resolution card.
  const px = (v: number) => v * scale

  const pad = Math.round(w * 0.089)
  const contentW = w - pad * 2

  // --- Header zone: the brand mark, then the decorative quote mark below it. ---
  const brandUnit = Math.round(w * 0.032)
  const brandTop = Math.round(h * 0.055)
  drawBrand(ctx, pad, brandTop, brandUnit, opts.accent, ink.brand)
  const brandBottom = brandTop + brandUnit

  // The quote mark sits a clear gap below the brand. Position it from the glyph's real bounding
  // box so it never rides up into the header (opening quotes are drawn high above the baseline).
  const quoteFont = Math.round(w * 0.11)
  ctx.font = `700 ${quoteFont}px Georgia, "Times New Roman", serif`
  const qm = ctx.measureText('“')
  const qAscent =
    Number.isFinite(qm.actualBoundingBoxAscent) && qm.actualBoundingBoxAscent > 0
      ? qm.actualBoundingBoxAscent
      : quoteFont * 0.72
  const qDescent =
    Number.isFinite(qm.actualBoundingBoxDescent) && qm.actualBoundingBoxDescent > 0
      ? qm.actualBoundingBoxDescent
      : 0
  const quoteBaseline = brandBottom + px(HEADER_BRAND_GAP) + qAscent
  const quoteBottom = quoteBaseline + qDescent
  ctx.fillStyle = ink.quote
  ctx.globalAlpha = 0.9
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('“', pad, quoteBaseline)
  ctx.globalAlpha = 1

  // --- Footer zone: cover thumbnail + title / artist, anchored near the bottom margin. ---
  const thumb = Math.round(w * 0.15)
  const footY = h - px(FOOTER_BOTTOM_MARGIN) - thumb
  drawArtwork(ctx, pad, footY, thumb, opts.artwork, opts.accent, initialsOf(opts.title, opts.artist))

  // --- Middle lyric zone: strictly bounded above the footer, with guaranteed clearance. ---
  const lyricTop = quoteBottom + px(HEADER_QUOTE_GAP)
  const lyricBottom = footY - px(FOOTER_CLEARANCE)
  const zoneH = Math.max(0, lyricBottom - lyricTop)

  const lines = opts.lines.map((l) => l.trim()).filter(Boolean).slice(0, 4)
  let fontSize = px(LYRIC_FONT_MAX)
  const minFont = px(LYRIC_FONT_MIN)
  let wrapped: string[][] = []
  let lineHeight = fontSize * LYRIC_LINE_SPACING
  let paraGap = fontSize * LYRIC_PARA_GAP
  let blockH = 0
  // Auto-fit: step the font down until the wrapped block fits the bounded zone (never the footer).
  for (;;) {
    ctx.font = `${LYRIC_WEIGHT} ${fontSize}px ${CARD_FONT}`
    wrapped = lines.map((l) => wrapText(ctx, l, contentW))
    lineHeight = fontSize * LYRIC_LINE_SPACING
    paraGap = fontSize * LYRIC_PARA_GAP
    const visual = wrapped.reduce((n, ls) => n + ls.length, 0)
    blockH = visual * lineHeight + Math.max(0, wrapped.length - 1) * paraGap
    if (blockH <= zoneH || fontSize <= minFont) break
    fontSize -= scale
  }

  // Vertically centre the block inside the zone, so it can never creep into the footer.
  const blockTop = lyricTop + Math.max(0, (zoneH - blockH) / 2)
  ctx.font = `${LYRIC_WEIGHT} ${fontSize}px ${CARD_FONT}`
  ctx.fillStyle = ink.main
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  let y = blockTop + lineHeight
  for (const paragraph of wrapped) {
    for (const visual of paragraph) {
      ctx.fillText(visual, pad, y)
      y += lineHeight
    }
    y += paraGap
  }

  // --- Footer text: title over artist, vertically centred against the thumbnail. ---
  const textX = pad + thumb + px(26)
  const labelMax = contentW - thumb - px(26)
  const titleFont = Math.round(w * 0.031)
  const artistFont = Math.round(w * 0.026)
  const labelGap = px(11)
  const betweenBaselines = titleFont * 0.5 + labelGap + artistFont * 0.5
  // Centre the two-line label block on the thumbnail's vertical middle.
  const titleBaseline =
    footY + thumb / 2 - (betweenBaselines + artistFont * 0.25 - titleFont * 0.25) / 2
  ctx.textAlign = 'left'
  ctx.fillStyle = ink.main
  ctx.font = `600 ${titleFont}px ${CARD_FONT}`
  ctx.fillText(ellipsize(ctx, opts.title, labelMax), textX, titleBaseline)
  ctx.fillStyle = ink.muted
  ctx.font = `400 ${artistFont}px ${CARD_FONT}`
  ctx.fillText(ellipsize(ctx, opts.artist, labelMax), textX, titleBaseline + betweenBaselines)

  return canvas
}

/** Truncate a single line with an ellipsis so it never bleeds past the card edge. */
function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let cut = text
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1)
  return `${cut}…`
}

/** Up to two initials for the monogram fallback. */
function initialsOf(title: string, artist: string): string {
  const source = title.trim() || artist.trim()
  const letters = source
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => [...word][0] ?? '')
    .join('')
  return (letters || '♪').toUpperCase()
}

const EXT = /^https?:\/\//i

/** Decode one image URL with an explicit `crossOrigin` mode, resolving to null on any failure. */
function loadImage(url: string, crossOrigin: 'anonymous' | null): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    if (crossOrigin) img.crossOrigin = crossOrigin
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = url
  })
}

/**
 * Pull a remote image down as bytes and hand back a same-origin object URL. Used when the direct
 * `crossOrigin="anonymous"` request is refused by the host, so the cover still lands in the card
 * through a taint-free local URL. Returns null when the fetch or the response is unusable.
 */
async function fetchObjectUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'force-cache' })
    if (!res.ok) return null
    const blob = await res.blob()
    if (blob.size === 0) return null
    return URL.createObjectURL(blob)
  } catch {
    return null
  }
}

/**
 * Decode track artwork for the canvas, doing everything possible to keep the *real* cover instead
 * of the monogram:
 *
 * 1. `data:` / `blob:` / same-origin sources decode directly — no CORS involved.
 * 2. A remote cover is first requested with `crossOrigin="anonymous"`, which keeps the canvas
 *    origin-clean so `toBlob`/`toDataURL` never throw.
 * 3. If that host refuses CORS (or the direct load fails), the bytes are fetched as a Blob and
 *    drawn from a taint-free object URL.
 *
 * Only when there is no URL at all, or every attempt fails, does it resolve to null — the caller
 * then falls back to the accent monogram tile.
 */
export async function loadArtwork(url: string | undefined): Promise<HTMLImageElement | null> {
  if (!url) return null
  // Local / inline sources never taint the canvas, so they load without a CORS request.
  if (!EXT.test(url)) return loadImage(url, null)

  const direct = await loadImage(url, 'anonymous')
  if (direct) return direct

  // The direct CORS request was refused: fetch the bytes and draw from a local object URL.
  const objectUrl = await fetchObjectUrl(url)
  if (!objectUrl) return null
  try {
    return await loadImage(objectUrl, null)
  } finally {
    // The decoded image is retained by the element, so the URL can be released straight away.
    URL.revokeObjectURL(objectUrl)
  }
}

/** Rasterize a canvas to a PNG blob. Returns null instead of throwing if the canvas is tainted. */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/png')
    } catch {
      resolve(null)
    }
  })
}

/** Rasterize a canvas to a PNG data URL for the on-screen preview, or null if it is tainted. */
export function canvasToDataUrl(canvas: HTMLCanvasElement): string | null {
  try {
    return canvas.toDataURL('image/png')
  } catch {
    return null
  }
}

/** `naksosnw-<slug>.png`, safe for every OS. */
export function cardFileName(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40)
  return `naksosnw-${slug || 'lyrics'}.png`
}

/** Trigger a browser download for a blob. */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Give the browser a beat to start the download before revoking the object URL.
  window.setTimeout(() => URL.revokeObjectURL(url), 4000)
}

export type ShareResult = 'shared' | 'unsupported' | 'failed'

/** Whether the device can share an actual image file (as opposed to a link). */
export function canShareFiles(file: File): boolean {
  const nav = navigator as Navigator & { canShare?: (data?: ShareData) => boolean }
  return typeof navigator.share === 'function' && (nav.canShare?.({ files: [file] }) ?? false)
}

/** Share the rendered card as an image file through the native share sheet. */
export async function shareCardFile(
  blob: Blob,
  opts: { title: string; text: string; filename: string },
): Promise<ShareResult> {
  if (typeof navigator.share !== 'function') return 'unsupported'
  const file = new File([blob], opts.filename, { type: 'image/png' })
  if (!canShareFiles(file)) return 'unsupported'
  try {
    await navigator.share({ files: [file], title: opts.title, text: opts.text })
    return 'shared'
  } catch {
    // User dismissed the sheet, or sharing was blocked.
    return 'failed'
  }
}
