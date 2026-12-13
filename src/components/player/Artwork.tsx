import { useState } from 'react'
import { CoverArt } from '@/components/ui/CoverArt'
import { resolveArtwork } from '@/services/defaultCovers'
import { useLibrary } from '@/store/library'
import { useSettings } from '@/store/settings'
import type { Track } from '@/data/types'

/** An external (http/https) cover. Deliberately never fetched — the built-in cover shows instead. */
const EXTERNAL = /^https?:\/\//i

/**
 * Track cover art. Only a locally available image is shown: a built-in generated cover (re-rendered
 * in the live accent), an embedded cover from an imported file, or a user-uploaded cover — all of
 * which resolve to a `data:` / `blob:` URL. Remote provider artwork (a YouTube / Deezer / Audius
 * thumbnail) is never fetched, so a missing, disabled, 403-blocked or cropped external image falls
 * back to the built-in generative cover instantly instead of leaving a broken or letterboxed card.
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
  const showImage = Boolean(src) && !EXTERNAL.test(src ?? '') && rejectedSrc !== src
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
          className="h-full w-full object-cover"
          onError={() => setRejectedSrc(src ?? null)}
        />
      ) : (
        <CoverArt seed={seed} className="h-full w-full" />
      )}
    </div>
  )
}
