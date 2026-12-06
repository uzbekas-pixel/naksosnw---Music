import type { Track } from '@/data/types'

const ms: MediaSession | null =
  typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : null

export interface MediaSessionHandlers {
  play: () => void
  pause: () => void
  next: () => void
  previous: () => void
  seekTo: (seconds: number) => void
}

export function registerActions(h: MediaSessionHandlers) {
  if (!ms) return
  const set = (action: MediaSessionAction, fn: MediaSessionActionHandler | null) => {
    try { ms.setActionHandler(action, fn) } catch { /* action unsupported on this browser */ }
  }
  set('play', () => h.play())
  set('pause', () => h.pause())
  set('nexttrack', () => h.next())
  set('previoustrack', () => h.previous())
  set('seekto', (d) => { if (typeof d.seekTime === 'number') h.seekTo(d.seekTime) })
  // Deliberately NOT registering seekbackward/seekforward: on iOS and Android
  // they replace the previous/next buttons with "-10s / +10s" skip buttons.
  set('seekbackward', null)
  set('seekforward', null)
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
 * The app's official icons, used as the lock-screen / notification artwork for a track that has no
 * real cover — so the shade shows `naksosnw - Music` instead of a generic browser placeholder.
 */
const APP_ICONS: readonly MediaImage[] = [
  { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
  { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
]

/** `/icons/...` resolved to an absolute URL the Media Session can load. */
function absolute(path: string): string {
  return new URL(path, location.href).href
}

/** Title / artist / album (or playlist) / cover for the lock screen and notification shade. */
export function setMetadata(track: Track | null, extra?: { album?: string; artwork?: string }) {
  if (!ms) return
  if (!track) {
    ms.metadata = null
    try { ms.setPositionState() } catch { /* noop */ }
    return
  }
  // Real artwork (embedded / uploaded) wins; with none, the app's own icon stands in.
  const artwork: MediaImage[] = extra?.artwork
    ? [{ src: absolute(extra.artwork), sizes: '512x512', type: mimeFromUrl(extra.artwork) }]
    : APP_ICONS.map((icon) => ({ ...icon, src: absolute(icon.src) }))
  ms.metadata = new MediaMetadata({
    title: track.title,
    artist: track.artist,
    album: extra?.album ?? '',
    artwork,
  })
}

export function setPlaybackState(status: 'idle' | 'playing' | 'paused' | 'error') {
  if (!ms) return
  ms.playbackState = status === 'playing' ? 'playing' : status === 'idle' ? 'none' : 'paused'
}

/** Call on metadata load / play / pause / seek, NOT on every timeupdate. */
export function updatePositionState(el: HTMLAudioElement) {
  if (!ms || !('setPositionState' in ms)) return
  const d = el.duration
  if (!Number.isFinite(d) || d <= 0) return
  try {
    ms.setPositionState({
      duration: d,
      playbackRate: el.playbackRate || 1,
      position: Math.min(el.currentTime, d),
    })
  } catch { /* invalid state; ignore */ }
}