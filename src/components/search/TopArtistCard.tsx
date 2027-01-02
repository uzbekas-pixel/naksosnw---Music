import { useState } from 'react'
import { useArtistImage } from '@/hooks/useArtistImage'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { tCount } from '@/lib/i18n'
import { ArtistLikeButton } from '@/components/artist/ArtistLikeButton'

/** Stable hue from the artist name, so the monogram disc colour never jumps between renders. */
function hueFrom(value: string): number {
  let hash = 0
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) | 0
  return Math.abs(hash) % 360
}

/**
 * Top-artist shelf item: a circular portrait (manual override → catalog portrait → track cover)
 * with a gradient monogram fallback, the artist name and the local play count underneath. A broken
 * image is skipped instead of ever showing a broken-image icon.
 */
export function TopArtistCard({
  name,
  count,
  onSelect,
}: {
  name: string
  count: number
  /** Start a search for this artist name. */
  onSelect: (name: string) => void
}) {
  const { src, onError } = useArtistImage(name)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showPhoto = Boolean(src && src !== failedSrc)
  const hue = hueFrom(name)
  const initial = name.trim().charAt(0).toLocaleUpperCase()

  return (
    <li className="w-[5.75rem] shrink-0 snap-start sm:w-24">
      <div className="group flex w-full min-w-0 flex-col items-center gap-1.5 rounded-2xl border border-line/70 bg-raised/45 p-1.5 pb-1.5 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-md transition-[border-color,background-color] duration-150 hover:border-accent/45 hover:bg-raised/70 motion-reduce:transition-none">
        <button
          type="button"
          onClick={() => onSelect(name)}
          aria-label={`${name} — ${tCount('count.play', count)}`}
          className="flex w-full min-w-0 flex-col items-center gap-1.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
        >
          <span className="relative grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-full border border-line/70 bg-raised-2 sm:h-[4.5rem] sm:w-[4.5rem]">
            {showPhoto && src ? (
              <img
                src={imageSrc(src)}
                alt=""
                draggable={false}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onLoad={(event) => {
                  if (isProxyFailure(event.currentTarget, src)) {
                    setFailedSrc(src)
                    onError()
                  }
                }}
                onError={() => {
                  setFailedSrc(src)
                  onError()
                }}
                className="h-full w-full object-cover object-[center_20%]"
              />
            ) : (
              <span
                aria-hidden="true"
                className="grid h-full w-full place-items-center text-xl font-semibold text-white/90"
                style={{
                  backgroundImage: `linear-gradient(135deg, hsl(${hue} 48% 34%), hsl(${(hue + 48) % 360} 42% 16%))`,
                }}
              >
                {initial || '♪'}
              </span>
            )}
          </span>
          <span className="block w-full truncate text-xs font-medium text-fg transition-colors duration-150 group-hover:text-accent motion-reduce:transition-none">
            {name}
          </span>
        </button>
        <span className="flex w-full min-w-0 items-center justify-between gap-1 px-0.5">
          <span className="tnum min-w-0 truncate font-mono text-[10px] text-dim/80">
            {tCount('count.play', count)}
          </span>
          <ArtistLikeButton name={name} compact tone="surface" size={13} />
        </span>
      </div>
    </li>
  )
}
