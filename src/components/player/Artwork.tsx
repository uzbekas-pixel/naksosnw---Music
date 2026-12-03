import { useState } from 'react'
import { CoverArt } from '@/components/ui/CoverArt'
import { resolveArtwork } from '@/services/defaultCovers'
import { useLibrary } from '@/store/library'
import { useSettings } from '@/store/settings'
import type { Track } from '@/data/types'

/** Acceptable aspect ratio (width / height) — rejects wide 16:9 thumbnails and tall crops alike. */
const MIN_RATIO = 0.85
const MAX_RATIO = 1.18
/** Below this the cover is too blurry to blow up in the player, so the default art wins instead. */
const MIN_EDGE = 250

export function Artwork({ track, className = '' }: { track: Track; className?: string }) {
  const album = useLibrary((s) => (track.albumId ? s.albumsById[track.albumId] : undefined))
  const accent = useSettings((s) => s.accent)
  // Re-render a built-in generated cover in the live accent, so it re-tints the moment the theme
  // changes instead of keeping the colour it was stored with. Real artwork passes straight through.
  const src = resolveArtwork(track.artwork ?? album?.artwork, accent)
  // A src that failed to load or flunked the quality check; compared against `src`, so switching
  // tracks re-evaluates automatically without a remount.
  const [rejectedSrc, setRejectedSrc] = useState<string | null>(null)
  const showImage = Boolean(src) && rejectedSrc !== src
  // Only covers fetched automatically from remote providers (http/https) get the square/resolution
  // check; a user-uploaded or hand-picked cover (data: / blob: URL) is always shown as-is.
  const isRemote = /^https?:\/\//i.test(src ?? '')
  // Album tracks share one cover; singles get their own.
  const seed = `${album?.title ?? track.title}|${track.artist}`

  return (
    <div className={`hairline relative overflow-hidden rounded-sm bg-raised ${className}`}>
      {showImage ? (
        <img
          src={src}
          alt=""
          draggable={false}
          className="h-full w-full object-cover"
          onError={() => setRejectedSrc(src ?? null)}
          // Reject cropped (16:9) or low-resolution remote covers on load so they never blow up
          // blurry or letterboxed in the player; the built-in generative cover takes over instead.
          // User-chosen covers skip this and are always shown, whatever their shape.
          onLoad={(e) => {
            if (!isRemote) return
            const { naturalWidth, naturalHeight } = e.currentTarget
            const ratio = naturalHeight > 0 ? naturalWidth / naturalHeight : 0
            if (
              naturalWidth < MIN_EDGE ||
              naturalHeight < MIN_EDGE ||
              ratio < MIN_RATIO ||
              ratio > MAX_RATIO
            ) {
              setRejectedSrc(src ?? null)
            }
          }}
        />
      ) : (
        <CoverArt seed={seed} className="h-full w-full" />
      )}
    </div>
  )
}
