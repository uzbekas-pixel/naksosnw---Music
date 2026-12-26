import { useState } from 'react'
import { CoverArt } from '@/components/ui/CoverArt'
import { resolveArtwork } from '@/services/defaultCovers'
import { useLibrary } from '@/store/library'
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
  const accent = useSettings((s) => s.accent)
  // Re-render a built-in generated cover in the live accent, so it re-tints the moment the theme
  // changes; embedded / uploaded covers pass straight through.
  const src = resolveArtwork(track.artwork ?? album?.artwork, accent)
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
