import { useState } from 'react'
import { CoverArt } from '@/components/ui/CoverArt'
import { useLibrary } from '@/store/library'
import type { Track } from '@/data/types'

export function Artwork({ track, className = '' }: { track: Track; className?: string }) {
  const album = useLibrary((s) => (track.albumId ? s.albumsById[track.albumId] : undefined))
  const src = track.artwork ?? album?.artwork
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showImage = Boolean(src) && failedSrc !== src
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
          onError={() => setFailedSrc(src ?? null)}
        />
      ) : (
        <CoverArt seed={seed} className="h-full w-full" />
      )}
    </div>
  )
}