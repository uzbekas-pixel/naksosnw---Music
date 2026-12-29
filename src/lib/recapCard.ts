/**
 * "Recap" share card renderer: a 1080×1350 PNG drawn by hand on a canvas, like the lyrics card.
 * It combines the period, total listening time, track count, top artist and top track in a clean
 * gradient layout, and stays dependency-free so it renders the same on every device.
 */

export const RECAP_CARD_WIDTH = 1080
export const RECAP_CARD_HEIGHT = 1350

const CARD_FONT = '"Inter", "Plus Jakarta Sans", "SF Pro Display", system-ui, sans-serif'

export interface RecapCardOptions {
  periodTitle: string
  kicker: string
  brand: string
  accent: string
  timeLabel: string
  timeValue: string
  tracksLabel: string
  tracksValue: string
  topArtistLabel: string
  topArtist: string
  topTrackLabel: string
  topTrack: string
  topTrackArtist: string
  /** Decoded cover art of the top track, or null for a generated tile. */
  cover: CanvasImageSource | null
  footer: string
}

function rgba(color: string, alpha: number): string {
  const hex = color.trim()
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (m) {
    const n = Number.parseInt(m[1], 16)
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
  }
  const short = /^#([0-9a-f]{3})$/i.exec(hex)
  if (short) {
    const [r, g, b] = short[1].split('').map((c) => Number.parseInt(c + c, 16))
    return `rgba(${r}, ${g}, ${b}, ${alpha})`
  }
  return color
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let cut = text
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1)
  return `${cut}…`
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next
    } else {
      lines.push(line)
      line = word
      if (lines.length === maxLines) break
    }
  }
  if (lines.length < maxLines && line) lines.push(line)
  if (lines.length === 0) return ['']
  // If words remain after the last allowed line, ellipsize the last line so nothing is silent.
  const used = lines.join(' ').split(/\s+/).length
  if (used < words.length) lines[lines.length - 1] = ellipsize(ctx, `${lines[lines.length - 1]} …`, maxWidth)
  else lines[lines.length - 1] = ellipsize(ctx, lines[lines.length - 1], maxWidth)
  return lines
}

function drawBrand(ctx: CanvasRenderingContext2D, x: number, y: number, unit: number, accent: string, color: string, label: string) {
  const heights = [0.5, 1, 0.7, 0.9]
  const barW = unit * 0.16
  const gap = unit * 0.12
  heights.forEach((hf, i) => {
    const bh = unit * hf
    ctx.fillStyle = i === 1 ? accent : color
    roundRect(ctx, x + i * (barW + gap), y + (unit - bh), barW, bh, barW / 2)
    ctx.fill()
  })
  ctx.fillStyle = color
  ctx.font = `600 ${Math.round(unit * 0.62)}px ui-monospace, "SF Mono", Menlo, monospace`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(label, x + 4 * (barW + gap), y + unit * 0.9)
}

/** Render the recap summary card at the requested scale (1 = full 1080×1350 export). */
export function renderRecapCard(opts: RecapCardOptions, scale = 1): HTMLCanvasElement {
  const w = Math.round(RECAP_CARD_WIDTH * scale)
  const h = Math.round(RECAP_CARD_HEIGHT * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  const px = (v: number) => v * scale

  // Backdrop: dark gradient with two soft accent glows.
  const bg = ctx.createLinearGradient(0, 0, w, h)
  bg.addColorStop(0, '#15151B')
  bg.addColorStop(0.55, '#0D0D11')
  bg.addColorStop(1, '#08080A')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)
  const glowA = ctx.createRadialGradient(w * 0.12, h * 0.08, 0, w * 0.12, h * 0.08, w * 0.86)
  glowA.addColorStop(0, rgba(opts.accent, 0.38))
  glowA.addColorStop(1, rgba(opts.accent, 0))
  ctx.fillStyle = glowA
  ctx.fillRect(0, 0, w, h)
  const glowB = ctx.createRadialGradient(w * 0.9, h * 0.92, 0, w * 0.9, h * 0.92, w * 0.8)
  glowB.addColorStop(0, rgba(opts.accent, 0.2))
  glowB.addColorStop(1, rgba(opts.accent, 0))
  ctx.fillStyle = glowB
  ctx.fillRect(0, 0, w, h)

  const pad = px(78)
  const contentW = w - pad * 2

  // Header: brand mark + kicker + period title.
  drawBrand(ctx, pad, px(74), px(36), opts.accent, 'rgba(255,255,255,0.92)', opts.brand)

  ctx.fillStyle = opts.accent
  ctx.font = `600 ${Math.round(px(26))}px ${CARD_FONT}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(opts.kicker.toUpperCase(), pad, px(206))

  const titleSize = px(84)
  ctx.font = `700 ${Math.round(titleSize)}px ${CARD_FONT}`
  ctx.fillStyle = '#FFFFFF'
  const titleLines = wrapLines(ctx, opts.periodTitle, contentW, 2)
  let y = px(306)
  for (const line of titleLines) {
    ctx.fillText(line, pad, y)
    y += titleSize * 1.06
  }

  // Two stat tiles: listening time and tracks played.
  const tileY = px(500)
  const tileH = px(196)
  const tileGap = px(28)
  const tileW = (contentW - tileGap) / 2
  const tiles = [
    { label: opts.timeLabel, value: opts.timeValue },
    { label: opts.tracksLabel, value: opts.tracksValue },
  ]
  tiles.forEach((tile, i) => {
    const x = pad + i * (tileW + tileGap)
    roundRect(ctx, x, tileY, tileW, tileH, px(34))
    ctx.fillStyle = 'rgba(255,255,255,0.06)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.lineWidth = Math.max(1, px(2))
    ctx.stroke()
    ctx.fillStyle = 'rgba(255,255,255,0.6)'
    ctx.font = `600 ${Math.round(px(23))}px ${CARD_FONT}`
    ctx.fillText(ellipsize(ctx, tile.label.toUpperCase(), tileW - px(56)), x + px(30), tileY + px(66))
    ctx.fillStyle = '#FFFFFF'
    ctx.font = `700 ${Math.round(px(64))}px ${CARD_FONT}`
    ctx.fillText(ellipsize(ctx, tile.value, tileW - px(56)), x + px(30), tileY + px(146))
  })

  // Top artist row.
  let rowY = px(786)
  ctx.fillStyle = 'rgba(255,255,255,0.55)'
  ctx.font = `600 ${Math.round(px(23))}px ${CARD_FONT}`
  ctx.fillText(opts.topArtistLabel.toUpperCase(), pad, rowY)
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `600 ${Math.round(px(50))}px ${CARD_FONT}`
  ctx.fillText(ellipsize(ctx, opts.topArtist, contentW), pad, rowY + px(66))

  // Top track block with cover thumbnail.
  rowY = px(940)
  const coverSize = px(220)
  const coverX = pad
  ctx.save()
  roundRect(ctx, coverX, rowY, coverSize, coverSize, px(32))
  ctx.clip()
  if (opts.cover) {
    const img = opts.cover as HTMLImageElement
    const iw = img.naturalWidth || img.width || coverSize
    const ih = img.naturalHeight || img.height || coverSize
    const ratio = Math.max(coverSize / iw, coverSize / ih)
    const dw = iw * ratio
    const dh = ih * ratio
    ctx.drawImage(opts.cover, coverX + (coverSize - dw) / 2, rowY + (coverSize - dh) / 2, dw, dh)
  } else {
    const g = ctx.createLinearGradient(coverX, rowY, coverX + coverSize, rowY + coverSize)
    g.addColorStop(0, opts.accent)
    g.addColorStop(1, rgba(opts.accent, 0.35))
    ctx.fillStyle = g
    ctx.fillRect(coverX, rowY, coverSize, coverSize)
  }
  ctx.restore()
  ctx.strokeStyle = 'rgba(255,255,255,0.14)'
  ctx.lineWidth = Math.max(1, px(2))
  roundRect(ctx, coverX, rowY, coverSize, coverSize, px(32))
  ctx.stroke()

  const textX = coverX + coverSize + px(36)
  const textMax = w - pad - textX
  ctx.fillStyle = 'rgba(255,255,255,0.55)'
  ctx.font = `600 ${Math.round(px(23))}px ${CARD_FONT}`
  ctx.fillText(opts.topTrackLabel.toUpperCase(), textX, rowY + px(52))
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `600 ${Math.round(px(46))}px ${CARD_FONT}`
  const trackLines = wrapLines(ctx, opts.topTrack, textMax, 2)
  let ty = rowY + px(118)
  for (const line of trackLines) {
    ctx.fillText(line, textX, ty)
    ty += px(56)
  }
  ctx.fillStyle = 'rgba(255,255,255,0.66)'
  ctx.font = `400 ${Math.round(px(32))}px ${CARD_FONT}`
  ctx.fillText(ellipsize(ctx, opts.topTrackArtist, textMax), textX, ty + px(8))

  // Footer.
  ctx.fillStyle = 'rgba(255,255,255,0.4)'
  ctx.font = `500 ${Math.round(px(24))}px ${CARD_FONT}`
  ctx.textAlign = 'left'
  ctx.fillText(opts.footer, pad, h - px(64))

  return canvas
}
