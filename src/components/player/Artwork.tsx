import { useMemo, useState } from 'react'
import { CoverArt } from '@/components/ui/CoverArt'
import { resolveArtwork } from '@/services/defaultCovers'
import { findFallbackArtwork, usableArtwork } from '@/services/trackArtwork'
import { useHistory } from '@/store/history'
import { useLibrary } from '@/store/library'
import { useOnlineTracks } from '@/store/onlineTracks'
import { useSearchHistory } from '@/store/searchHistory'
import { useSettings } from '@/store/settings'
import type { Track } from '@/data/types'

/**
 * Track cover art. A built-in generated cover is re-rendered in the live accent, while an embedded
 * cover, user-uploaded cover or metadata catalogue album cover loads as an image. A missing,
 * blocked or broken remote image falls back to the built-in generative cover instead of leaving a
 * broken card.
 */
export function Artwork({ track, className = '' }: { track: Track; className?: string }) {
  const album = useLibrary((s) => (track.albumId ? s.albumsById[track.albumId] : undefined))
  const libraryTracks = useLibrary((s) => s.tracks)
  const albumsById = useLibrary((s) => s.albumsById)
  const savedOnline = useOnlineTracks((s) => s.tracks)
  const historyEntries = useHistory((s) => s.entries)
  const searchEntries = useSearchHistory((s) => s.entries)
  const accent = useSettings((s) => s.accent)
  // Preserve a real cover; when the track only has a missing/generated one, borrow the matching
  // cover from the library, saved online tracks, listening history or search history by normalized
  // title + primary artist, so collaboration credits also match.
  const resolvedArtwork = useMemo(() => {
    if (usableArtwork(track.artwork)) return track.artwork
    const pool = [
      ...libraryTracks,
      ...savedOnline,
      ...historyEntries.map((entry) => entry.track),
      ...searchEntries,
    ]
    return (
      findFallbackArtwork(track, pool, albumsById) ??
      track.artwork ??
      album?.artwork
    )
  }, [track, libraryTracks, savedOnline, historyEntries, searchEntries, albumsById, album?.artwork])
  // Re-render a built-in generated cover in the live accent, so it re-tints the moment the theme
  // changes; embedded / uploaded covers pass straight through.
  const src = resolveArtwork(resolvedArtwork, accent)
  // The last src that failed to load; compared against `src`, so switching tracks re-evaluates
  // automatically without a remount.
  const [rejectedSrc, setRejectedSrc] = useState<string | null>(null)
  const showImage = Boolean(src) && rejectedSrc !== src
  // Album tracks share one cover; singles get their own.
  const seed = `${album?.title ?? track.title}|${track.artist}`

  return (
    <div className={`hairline relative overflow-hidden rounded-sm bg-raised ${className}`}>
      {showImage ? (
        <img
          src={src}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
          onError={() => setRejectedSrc(src ?? null)}
        />
      ) : (
        <CoverArt seed={seed} className="h-full w-full" />
      )}
    </div>
  )
}
