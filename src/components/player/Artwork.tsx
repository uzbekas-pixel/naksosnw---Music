import { useState } from 'react'
import { NoteIcon } from '@/components/icons'
import { useLibrary } from '@/store/library'
import type { Track } from '@/data/types'

export function Artwork({ track, className = '' }: { track: Track; className?: string }) {
  const albumArt = useLibrary((s) => (track.albumId ? s.albumsById[track.albumId]?.artwork : undefined))
  const src = track.artwork ?? albumArt
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showImage = Boolean(src) && failedSrc !== src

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
        <div className="grid h-full w-full place-items-center text-dim/60">
          <NoteIcon size={24} className="h-2/5 w-2/5" />
        </div>
      )}
    </div>
  )
}