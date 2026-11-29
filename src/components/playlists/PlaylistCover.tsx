import { useState } from 'react'
import { CoverArt } from '@/components/ui/CoverArt'
import { useLibrary } from '@/store/library'

interface Props {
  trackIds: string[]
  name: string
  /** User-chosen cover (data URL). Takes priority over the derived track artwork. */
  artwork?: string
  /** Accent tint for the generative fallback cover; defaults to the built-in blue. */
  accent?: string
  className?: string
}

/** A custom cover if set, else the first available track/album artwork, else a generative cover. */
export function PlaylistCover({ trackIds, name, artwork, accent, className = '' }: Props) {
  const trackArt = useLibrary((s) => {
    for (const id of trackIds) {
      const track = s.tracksById[id]
      const art = track?.artwork ?? (track?.albumId ? s.albumsById[track.albumId]?.artwork : undefined)
      if (art) return art
    }
    return undefined
  })
  const src = artwork || trackArt
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showImage = Boolean(src) && failedSrc !== src

  return (
    <div className={`hairline relative overflow-hidden rounded-sm bg-raised ${className}`}>
      {showImage ? (
        <img src={src} alt="" draggable={false} className="h-full w-full object-cover" onError={() => setFailedSrc(src ?? null)} />
      ) : (
        <CoverArt seed={`playlist:${name}`} accent={accent} className="h-full w-full" />
      )}
    </div>
  )
}