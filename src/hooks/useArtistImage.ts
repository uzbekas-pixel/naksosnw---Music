import { useCallback, useEffect } from 'react'
import { artistKey, withImageVersion } from '@/lib/artists'
import { useArtistImages } from '@/store/artistImages'
import { useArtistOverrides } from '@/store/artistOverrides'

/** Where the shown portrait comes from: manual override, catalog portrait, or none. */
export type ArtistImageSource = 'manual' | 'auto' | 'none'

export interface ArtistImageHandle {
  /**
   * Manual override first, then the automatic verified catalog portrait, otherwise undefined (the
   * component shows its generated monogram / icon). A track's album cover is never used as a
   * portrait: it can belong to a collaboration or an unrelated upload and would show the wrong image.
   */
  src: string | undefined
  /** Which layer supplied `src`, so UI can label a saved photo vs. an automatic one. */
  source: ArtistImageSource
  /** Ordered fallback portrait URLs: manual, then every verified automatic size. */
  candidates: string[]
  /** Call from `<img onError>`: automatic images advance to the next candidate or fall back. */
  onError: () => void
  /** Report one broken candidate URL; automatic candidates advance to the next size. */
  reportError: (url: string) => void
}

/**
 * The portrait for an artist, in priority order:
 * 1. a manually set / shared override (with its cache buster),
 * 2. the automatically fetched, name-verified free-catalog portrait,
 * 3. nothing — the component falls back to its clean monogram / gradient icon.
 */
export function useArtistImage(name: string): ArtistImageHandle {
  const key = artistKey(name)
  const override = useArtistOverrides((s) => s.artistOverrides[key])
  const manual = withImageVersion(override?.imageUrl, override?.updatedAt)
  const auto = useArtistImages((s) => s.images[key])
  const listed = useArtistImages((s) => s.candidates[key])
  const request = useArtistImages((s) => s.request)

  // The effect only requests a lookup when there is no override, so overrides stay highest priority.
  useEffect(() => {
    if (manual || !key) return
    request(name)
  }, [manual, key, name, request])

  const reportError = useCallback(
    (url: string) => {
      if (!url || url === manual) return
      const state = useArtistImages.getState()
      if (state.images[key] === url || state.candidates[key]?.includes(url)) {
        state.reject(name, url)
      }
    },
    [manual, key, name],
  )

  const onError = useCallback(() => {
    if (manual) return
    const autoUrl = useArtistImages.getState().images[key]
    if (autoUrl) reportError(autoUrl)
  }, [manual, key, reportError])

  const autoUrl = typeof auto === 'string' ? auto : undefined
  const autoCandidates = Array.isArray(listed) ? listed : []
  const candidates: string[] = []
  const add = (url: string | undefined) => {
    if (url && !candidates.includes(url)) candidates.push(url)
  }
  add(manual)
  add(autoUrl)
  for (const url of autoCandidates) add(url)
  const src = manual ?? autoUrl
  const source: ArtistImageSource = manual ? 'manual' : autoUrl ? 'auto' : 'none'

  return { src, source, candidates, onError, reportError }
}
