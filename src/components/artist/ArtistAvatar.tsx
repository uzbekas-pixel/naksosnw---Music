import { useState } from 'react'
import { UserIcon } from '@/components/icons-extra'
import { useArtistImage } from '@/hooks/useArtistImage'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'

/**
 * Circular artist avatar: manual or catalog portrait when available, otherwise the artist's initial
 * (or a headphone/user glyph) on the dark raised surface. Used by the recommended-artists row.
 */
export function ArtistAvatar({ name, className = '' }: { name: string; className?: string }) {
  const { src: photo, onError } = useArtistImage(name)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (photo && failedSrc !== photo) {
    return (
      <img
        src={imageSrc(photo)}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={(event) => {
          if (isProxyFailure(event.currentTarget, photo)) {
            setFailedSrc(photo)
            onError()
          }
        }}
        onError={() => {
          setFailedSrc(photo)
          onError()
        }}
        className={`rounded-full border border-line bg-raised-2 object-cover object-[center_20%] ${className}`}
      />
    )
  }

  const initial = name.trim().charAt(0).toLocaleUpperCase()
  return (
    <span
      aria-hidden="true"
      className={`grid place-items-center rounded-full border border-line bg-raised-2 text-lg font-semibold text-dim ${className}`}
    >
      {initial || <UserIcon size={20} />}
    </span>
  )
}
