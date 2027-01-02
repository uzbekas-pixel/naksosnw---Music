import { readTrackDeepLink } from '@/lib/trackLink'

export interface SharedLink {
  kind: 'track' | 'playlist'
  id: string
  title: string
  artist: string
}

/** Parse a single app-origin share URL into a track or playlist reference. */
export function parseSharedLink(text: string): SharedLink | null {
  if (typeof window === 'undefined') return null
  const raw = text.trim()
  if (!raw || /\s/.test(raw)) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.origin !== window.location.origin) return null
  const deepLink = readTrackDeepLink(url.search)
  if (deepLink) {
    return { kind: 'track', id: deepLink.id, title: deepLink.title, artist: deepLink.artist }
  }
  const playlistMatch = /^\/(?:my-)?playlists\/([^/]+)\/?$/.exec(url.pathname)
  if (playlistMatch) {
    return { kind: 'playlist', id: decodeURIComponent(playlistMatch[1]), title: '', artist: '' }
  }
  return null
}
