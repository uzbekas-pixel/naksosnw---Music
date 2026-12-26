import { useEffect, useMemo, useState } from 'react'
import { extractPalette, seedPalette } from '@/lib/dominantColors'

/**
 * Dominant colours of an artwork URL, with a stable track-specific fallback so the player and
 * hero never sit on one static accent while the cover palette loads (or when a remote cover
 * blocks canvas reads). The first three colours are always safe CSS colour strings.
 */
export function useArtworkPalette(src: string | undefined, seed: string, accent: string): string[] {
  const fallback = useMemo(() => seedPalette(seed || 'monolith', accent), [seed, accent])
  const [loaded, setLoaded] = useState<{ src: string; colors: string[] } | null>(null)

  useEffect(() => {
    if (!src) return
    let alive = true
    void extractPalette(src).then((colors) => {
      if (alive && colors.length > 0) setLoaded({ src, colors })
    })
    return () => {
      alive = false
    }
  }, [src])

  return src && loaded?.src === src ? loaded.colors : fallback
}
