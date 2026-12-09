import { useEffect, useMemo, useState } from 'react'
import { fetchArtistBio, readCachedArtistBio, type ArtistBio } from '@/services/artistBio'

interface Resolved {
  name: string
  bio: ArtistBio | null
}

/**
 * Short biography for an artist name. Resolves from the cache during render when possible, otherwise
 * kicks off a lookup. `loading` is true only while no cached answer exists and a lookup is in flight.
 */
export function useArtistBio(name: string): { bio: ArtistBio | null; loading: boolean } {
  const [resolved, setResolved] = useState<Resolved>(() => ({ name, bio: readCachedArtistBio(name) ?? null }))

  useEffect(() => {
    if (readCachedArtistBio(name) !== undefined) return
    let cancelled = false
    void fetchArtistBio(name)
      .then((bio) => {
        if (!cancelled) setResolved({ name, bio })
      })
      .catch(() => {
        // A failed lookup (offline / CORS / timeout) is a normal miss — resolve to null silently
        // so the caller shows the stats fallback instead of an error or a stuck loading state.
        if (!cancelled) setResolved({ name, bio: null })
      })
    return () => {
      cancelled = true
    }
  }, [name])

  // Results are tagged with the name they belong to, so a change of artist falls straight back to
  // the cache instead of briefly showing the previous artist's biography.
  const settled = resolved.name === name
  const bio = settled ? resolved.bio : (readCachedArtistBio(name) ?? null)
  const loading = !settled && readCachedArtistBio(name) === undefined
  // Memoise the returned object so memoised consumers don't re-render on every parent render — a
  // freshly allocated `{ bio, loading }` would otherwise be a new reference every call.
  return useMemo(() => ({ bio, loading }), [bio, loading])
}
