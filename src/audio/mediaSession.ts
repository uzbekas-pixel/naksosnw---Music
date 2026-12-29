import type { Track } from '@/data/types'
import { cleanTrackMetadata } from '@/services/trackMetadata'
import { hasTrackOverride } from '@/services/trackOverrides'

const ms: MediaSession | null =
  typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : null

export interface MediaSessionHandlers {
  play: () => void
  pause: () => void
  stop: () => void
  next: () => void
  previous: () => void
  seekTo: (seconds: number) => void
  /** Relative jump (lock-screen / notification shade skip buttons): negative rewinds, positive advances. */
  seekBy: (delta: number) => void
}

/** Default skip distance for `seekbackward` / `seekforward` when the OS does not name one. */
const SKIP_SECONDS = 10

export function registerActions(h: MediaSessionHandlers) {
  if (!ms) return
  const set = (action: MediaSessionAction, fn: MediaSessionActionHandler | null) => {
    try { ms.setActionHandler(action, fn) } catch { /* action unsupported on this browser */ }
  }
  set('play', () => h.play())
  set('pause', () => h.pause())
  set('stop', () => h.stop())
  set('nexttrack', () => h.next())
  set('previoustrack', () => h.previous())
  set('seekto', (d) => { if (typeof d.seekTime === 'number') h.seekTo(d.seekTime) })
  // Skip buttons (±10s) shown by Android / iOS alongside previous / next.
  set('seekbackward', (d) => h.seekBy(-(typeof d.seekOffset === 'number' ? d.seekOffset : SKIP_SECONDS)))
  set('seekforward', (d) => h.seekBy(typeof d.seekOffset === 'number' ? d.seekOffset : SKIP_SECONDS))
}

function mimeFromUrl(url: string): string | undefined {
  // Custom covers are persisted as data URLs, so the extension sniff won't find them.
  const inline = /^data:(image\/[a-z0-9.+-]+)[;,]/.exec(url)
  if (inline) return inline[1]
  const ext = url.split(/[?#]/)[0].split('.').pop()?.toLowerCase()
  if (ext === 'png') return 'image/png'
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'gif') return 'image/gif'
  if (ext === 'svg') return 'image/svg+xml'
  return undefined
}

/**
 * The app's official icons, used as a last-resort artwork when the generated fallback cannot be
 * drawn (no canvas, no DOM) — so the shade shows `naksosnw - Music` rather than a blank placeholder.
 */
const APP_ICONS: readonly MediaImage[] = [
  { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
  { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
]

/** Sizes the generated lock-screen artwork is rendered at (Android picks the closest match). */
const FALLBACK_SIZES = [192, 512] as const

/** Resolve a path to an absolute URL the Media Session can load; null when it cannot be used. */
function absolute(path: string): string | null {
  try {
    return new URL(path, location.href).href
  } catch {
    return null
  }
}

/**
 * Validate and normalise cover artwork for the Media Session. Data URLs pass through untouched
 * (they can be large custom uploads), http(s)/blob URLs are resolved to absolute URLs; anything
 * malformed or unsupported returns null so the caller falls back to generated artwork instead of
 * throwing and dropping the whole metadata update.
 */
function safeArtwork(raw: string): { src: string; type?: string } | null {
  const value = raw.trim()
  if (!value) return null
  if (/^data:image\//i.test(value)) {
    const type = mimeFromUrl(value)
    return type ? { src: value, type } : { src: value }
  }
  if (/^blob:/i.test(value)) return { src: value, type: mimeFromUrl(value) }
  const resolved = absolute(value)
  if (!resolved || !/^https?:/i.test(resolved)) return null
  const type = mimeFromUrl(value)
  return type ? { src: resolved, type } : { src: resolved }
}

/** Build a MediaImage, omitting an empty type so the browser sniffs it rather than rejecting it. */
function imageOf(src: string, sizes: string, type?: string): MediaImage {
  return type ? { src, sizes, type } : { src, sizes }
}

/** The live accent from the theme, so generated artwork matches the user's current tint. */
function themeAccent(): string {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim()
    if (value) return value
  } catch { /* no DOM (SSR / tests) */ }
  return '#FFB020'
}

/** Up to two initials for the track, used as the monogram on generated artwork. */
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

/** Rasterize the monogram artwork to a PNG data URL at `size`px; null when canvas is unavailable. */
function pngArtwork(size: number, title: string, artist: string): string | null {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const g = canvas.getContext('2d')
    if (!g) return null
    const accent = themeAccent()
    const c = size / 2
    g.fillStyle = '#0E0E10'
    g.fillRect(0, 0, size, size)
    g.globalAlpha = 0.18
    g.fillStyle = accent
    g.beginPath()
    g.arc(c, c, size * 0.37, 0, Math.PI * 2)
    g.fill()
    g.globalAlpha = 0.5
    g.strokeStyle = accent
    g.lineWidth = Math.max(1, size * 0.012)
    g.beginPath()
    g.arc(c, c, size * 0.293, 0, Math.PI * 2)
    g.stroke()
    g.globalAlpha = 1
    g.fillStyle = '#F4F4F5'
    g.font = `700 ${Math.round(size * 0.39)}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(initialsOf(title, artist), c, c + size * 0.02)
    return canvas.toDataURL('image/png')
  } catch {
    return null
  }
}

/** Vector twin of `pngArtwork`, used when a canvas context is not available. */
function svgArtwork(size: number, title: string, artist: string): string {
  const accent = themeAccent()
  const label = initialsOf(title, artist).replace(/[<>&"']/g, '')
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">` +
    `<rect width="512" height="512" fill="#0E0E10"/>` +
    `<circle cx="256" cy="256" r="190" fill="${accent}" opacity="0.18"/>` +
    `<circle cx="256" cy="256" r="150" fill="none" stroke="${accent}" stroke-width="6" opacity="0.5"/>` +
    `<text x="256" y="268" fill="#F4F4F5" font-family="system-ui, sans-serif" font-size="200" ` +
    `font-weight="700" text-anchor="middle">${label}</text></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/**
 * Multi-size generated artwork for a track with no usable cover, so Android / iOS lock screens (which
 * refuse to render controls without an image) always get one. A PNG data URL keeps full compatibility;
 * the SVG twin covers browsers with no canvas.
 */
function generatedArtwork(title: string, artist: string): MediaImage[] {
  try {
    const images: MediaImage[] = FALLBACK_SIZES.map((size) => {
      const png = pngArtwork(size, title, artist)
      return imageOf(
        png ?? svgArtwork(size, title, artist),
        `${size}x${size}`,
        png ? 'image/png' : 'image/svg+xml',
      )
    })
    if (images.length > 0) return images
  } catch { /* fall through to the app icons */ }
  const icons: MediaImage[] = []
  for (const icon of APP_ICONS) {
    const src = absolute(icon.src)
    if (src) icons.push(imageOf(src, icon.sizes ?? '512x512', icon.type))
  }
  return icons
}

/** Title / artist / album (or playlist) / cover for the lock screen and notification shade. */
export function setMetadata(track: Track | null, extra?: { album?: string; artwork?: string }) {
  if (!ms) return
  if (!track) {
    try { ms.metadata = null } catch { /* noop */ }
    try { ms.setPositionState() } catch { /* noop */ }
    return
  }
  // Strip SEO noise from raw metadata, but never rewrite an admin's deliberate title / artist edit.
  const cleaned = hasTrackOverride(track.id)
    ? { title: track.title, artist: track.artist }
    : cleanTrackMetadata(track.title, track.artist)
  const title = cleaned.title || track.title
  const artist = cleaned.artist || track.artist
  const album = extra?.album ?? ''
  // Real artwork (embedded / uploaded) wins; with none — or with an unusable URL — a generated
  // monogram stands in. Slow remote artwork is loaded by the OS asynchronously: the metadata update
  // itself never waits on it, and any failure below falls back to metadata without artwork.
  let artwork: MediaImage[] = []
  try {
    const real = extra?.artwork ? safeArtwork(extra.artwork) : null
    artwork = real
      ? [imageOf(real.src, '512x512', real.type)]
      : generatedArtwork(title, artist)
  } catch {
    artwork = []
  }
  try {
    ms.metadata = new MediaMetadata({ title, artist, album, artwork })
    return
  } catch { /* artwork rejected: retry without it */ }
  try {
    ms.metadata = new MediaMetadata({ title, artist, album })
  } catch {
    try { ms.metadata = null } catch { /* noop */ }
  }
}

export function setPlaybackState(status: 'idle' | 'playing' | 'paused' | 'error') {
  if (!ms) return
  try {
    ms.playbackState = status === 'playing' ? 'playing' : status === 'idle' ? 'none' : 'paused'
  } catch { /* unsupported; ignore */ }
}

/** Clear the lock-screen scrubber when the active track is unloaded or switched. */
export function clearPositionState() {
  if (!ms || !('setPositionState' in ms)) return
  try {
    // Calling without an object clears the OS position state (duration / position / rate).
    ms.setPositionState()
  } catch { /* unsupported or invalid state; ignore */ }
}

/**
 * Push the active source's position to the OS lock screen / notification shade. Works for both the
 * audio element and the hidden YouTube iframe, so the scrubber stays accurate regardless of which
 * source is playing (including while the app is in the background).
 */
export function updatePosition(position: number, duration: number, playbackRate = 1) {
  if (!ms || !('setPositionState' in ms)) return
  if (!Number.isFinite(duration) || duration <= 0) return
  const safePosition = Number.isFinite(position) ? Math.min(Math.max(position, 0), duration) : 0
  const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1
  try {
    ms.setPositionState({ duration, playbackRate: safeRate, position: safePosition })
  } catch { /* invalid state; ignore */ }
}

/** Convenience wrapper for the primary `<audio>` element. */
export function updatePositionState(el: HTMLAudioElement) {
  updatePosition(el.currentTime, el.duration, el.playbackRate || 1)
}
