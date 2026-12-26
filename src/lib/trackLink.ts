import type { Track } from '@/data/types'

/**
 * Build a shareable link that opens the app on one specific track. The track id is the primary
 * key; artist and title travel along so a receiver without that id (a device-local file, or an
 * online row) can still find the song through a fallback search.
 */
export function buildTrackShareUrl(track: Pick<Track, 'id' | 'title' | 'artist'>): string {
  if (typeof window === 'undefined') return ''
  const params = new URLSearchParams()
  params.set('track', track.id)
  if (track.artist) params.set('artist', track.artist)
  if (track.title) params.set('title', track.title)
  return `${window.location.origin}/?${params.toString()}`
}

/** The track reference carried by a shared link. */
export interface TrackDeepLink {
  id: string
  title: string
  artist: string
}

/** Read a track deep link from a query string, or null when the URL carries none. */
export function readTrackDeepLink(search: string): TrackDeepLink | null {
  const params = new URLSearchParams(search)
  const id = params.get('track')?.trim()
  if (!id) return null
  return {
    id,
    title: params.get('title')?.trim() ?? '',
    artist: params.get('artist')?.trim() ?? '',
  }
}
