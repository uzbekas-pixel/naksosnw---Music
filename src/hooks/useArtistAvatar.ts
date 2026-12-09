import { useEffect, useState } from 'react'
import { fetchArtistAvatar, readCachedArtistAvatar } from '@/services/artistImage'

interface Resolved {
  name: string
  url: string | null
}

/**
 * Real photo for an artist name. Resolves from the cache during render when possible, otherwise
 * kicks off a lookup. Returns `undefined` while a lookup is in flight and `null` when no photo
 * exists, so callers can show their own placeholder in both cases.
 */
export function useArtistAvatar(name: string): string | null | undefined {
  const [resolved, setResolved] = useState<Resolved>(() => ({ name, url: readCachedArtistAvatar(name) ?? null }))

  useEffect(() => {
    if (readCachedArtistAvatar(name) !== undefined) return
    let cancelled = false
    void fetchArtistAvatar(name)
      .then((url) => {
        if (!cancelled) setResolved({ name, url })
      })
      .catch(() => {
        // A failed lookup (offline / CORS / timeout) is a normal miss — resolve to null silently.
        if (!cancelled) setResolved({ name, url: null })
      })
    return () => {
      cancelled = true
    }
  }, [name])

  // Results are tagged with the name they belong to, so a change of artist falls straight back to
  // the cache instead of briefly showing the previous artist's photo.
  return resolved.name === name ? resolved.url : readCachedArtistAvatar(name)
}
