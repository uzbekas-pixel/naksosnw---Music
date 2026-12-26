import { useCallback, useEffect, useState } from 'react'
import { artistKey, findArtistArtwork, withImageVersion } from '@/lib/artists'
import { useArtistImages } from '@/store/artistImages'
import { useArtistOverrides } from '@/store/artistOverrides'
import { useLibrary } from '@/store/library'

/** Where the shown portrait comes from: manual override, catalog portrait, track cover, or none. */
export type ArtistImageSource = 'manual' | 'auto' | 'track' | 'none'

export interface ArtistImageHandle {
  /**
   * Manual override first, then the automatic Deezer portrait, then a real cover from the artist's
   * loaded tracks, otherwise undefined (the component shows its generated icon / initial).
   */
  src: string | undefined
  /** Which layer supplied `src`, so UI can label a saved photo vs. an automatic one. */
  source: ArtistImageSource
  /** Call from `<img onError>`: automatic images advance to the next candidate or fall back. */
  onError: () => void
}

/**
 * The portrait for an artist, in priority order:
 * 1. a manually set / shared override (with its cache buster),
 * 2. the automatically fetched free-catalog portrait,
 * 3. a real cover from one of the artist's loaded tracks,
 * 4. nothing — the component falls back to its generated note / gradient icon.
 */
export function useArtistImage(name: string): ArtistImageHandle {
  const key = artistKey(name)
  const override = useArtistOverrides((s) => s.artistOverrides[key])
  const manual = withImageVersion(override?.imageUrl, override?.updatedAt)
  const auto = useArtistImages((s) => s.images[key])
  const request = useArtistImages((s) => s.request)
  const trackArt = useLibrary((s) => (key ? findArtistArtwork(s.tracks, s.albumsById, key, name) : undefined))
  const [failedTrackArt, setFailedTrackArt] = useState<string | null>(null)

  // The effect only requests a lookup when there is no override, so overrides stay highest priority.
  useEffect(() => {
    if (manual || !key) return
    request(name)
  }, [manual, key, name, request])

  const onError = useCallback(() => {
    if (manual) return
    const autoUrl = useArtistImages.getState().images[key]
    if (autoUrl) {
      // Broken automatic portrait: advance to the next Deezer size, or drop to track artwork / icon.
      useArtistImages.getState().reject(name, autoUrl)
      return
    }
    if (trackArt) setFailedTrackArt(trackArt)
  }, [manual, key, name, trackArt])

  const autoUrl = typeof auto === 'string' ? auto : undefined
  const trackUrl = trackArt && failedTrackArt !== trackArt ? trackArt : undefined
  const src = manual ?? autoUrl ?? trackUrl
  const source: ArtistImageSource = manual ? 'manual' : autoUrl ? 'auto' : trackUrl ? 'track' : 'none'

  return { src, source, onError }
}
