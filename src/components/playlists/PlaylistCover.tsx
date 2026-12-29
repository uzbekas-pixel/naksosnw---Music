import { useState } from 'react'
import { CoverArt } from '@/components/ui/CoverArt'
import { resolveArtwork } from '@/services/defaultCovers'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { useLibrary } from '@/store/library'
import { useSettings } from '@/store/settings'

interface Props {
  trackIds: string[]
  name: string
  /** User-chosen cover (data URL). Takes priority over the derived track artwork. */
  artwork?: string
  className?: string
}

/** A custom cover if set, else the first available track/album artwork, else a generative cover. */
export function PlaylistCover({ trackIds, name, artwork, className = '' }: Props) {
  const trackArt = useLibrary((s) => {
    for (const id of trackIds) {
      const track = s.tracksById[id]
      const art = track?.artwork ?? (track?.albumId ? s.albumsById[track.albumId]?.artwork : undefined)
      if (art) return art
    }
    return undefined
  })
  // Live accent, read here so every playlist cover (user and auto-generated) re-tints itself the
  // moment the user picks a new colour in Settings — no hardcoded blue anywhere in the fallback.
  const accent = useSettings((s) => s.accent)
  // A cover pulled from a track is often a built-in generated one; re-render it in the live accent.
  const src = resolveArtwork(artwork || trackArt, accent)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showImage = Boolean(src) && failedSrc !== src

  return (
    <div className={`hairline relative overflow-hidden rounded-sm bg-raised ${className}`}>
      {showImage ? (
        <img
          src={imageSrc(src)}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover object-center"
          onLoad={(event) => {
            if (isProxyFailure(event.currentTarget, src)) setFailedSrc(src ?? null)
          }}
          onError={() => setFailedSrc(src ?? null)}
        />
      ) : (
        <CoverArt seed={`playlist:${name}`} accent={accent} className="h-full w-full" />
      )}
    </div>
  )
}