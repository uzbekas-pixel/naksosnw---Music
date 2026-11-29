import { useState } from 'react'
import { CoverArt } from '@/components/ui/CoverArt'
import { useLibrary } from '@/store/library'

interface Props {
  trackIds: string[]
  name: string
  className?: string
}

/** First available track/album artwork, otherwise a generative cover seeded by the playlist name. */
export function PlaylistCover({ trackIds, name, className = '' }: Props) {
  const src = useLibrary((s) => {
    for (const id of trackIds) {
      const track = s.tracksById[id]
      const art = track?.artwork ?? (track?.albumId ? s.albumsById[track.albumId]?.artwork : undefined)
      if (art) return art
    }
    return undefined
  })
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showImage = Boolean(src) && failedSrc !== src

  return (
    <div className={`hairline relative overflow-hidden rounded-sm bg-raised ${className}`}>
      {showImage ? (
        <img src={src} alt="" draggable={false} className="h-full w-full object-cover" onError={() => setFailedSrc(src ?? null)} />
      ) : (
        <CoverArt seed={`playlist:${name}`} className="h-full w-full" />
      )}
    </div>
  )
}