import { useMemo, useState, type ComponentType } from 'react'
import { BookIcon, CartoonIcon, PodcastIcon } from '@/components/icons-extra'
import type { Track } from '@/data/types'
import type { HubKind } from '@/services/hubSeries'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { usableArtwork } from '@/services/trackArtwork'

/** A standard YouTube video still URL (with any of its resolution names). */
const YT_STILL =
  /^https:\/\/i\.ytimg\.com\/vi\/([\w-]{11})\/(?:maxresdefault|hq720|sddefault|hqdefault|mqdefault|default)\.(?:jpe?g|webp)$/i

const KIND_ICON: Record<HubKind, ComponentType<{ size?: number; className?: string }>> = {
  podcasts: PodcastIcon,
  audiobooks: BookIcon,
  cartoons: CartoonIcon,
}

/**
 * Ordered sharpest-first image candidates. YouTube stills step from 1280x720 down to 320x180 so a
 * hub card never keeps a blurry 4:3 still with black bars while a clean 16:9 frame exists.
 */
function imageCandidates(src: string | undefined): string[] {
  if (!src) return []
  const match = YT_STILL.exec(src)
  if (!match) return [src]
  const id = match[1]
  return [
    `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
    `https://i.ytimg.com/vi/${id}/hq720.jpg`,
    `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
  ]
}

/**
 * Our own branded fallback art card: accent-tinted gradient, subtle rings, a clean equalizer mark
 * and the matching category icon. It contains no text, so nothing can clip at any thumbnail size,
 * and its colours come from theme tokens so it reads clearly in both Dark and Light themes.
 */
function HubBrandedFallback({ kind }: { kind: HubKind }) {
  const Icon = KIND_ICON[kind]
  return (
    <div className="hub-art-fallback" aria-hidden="true">
      <span className="hub-art-fallback-rings" />
      <span className="hub-art-fallback-icon">
        <Icon size={18} className="shrink-0" />
      </span>
      <span className="hub-art-fallback-eq">
        {[42, 88, 64, 100].map((height, index) => (
          <span
            key={height}
            style={{ height: `${height}%`, animationDelay: `${-index * 170}ms` }}
          />
        ))}
      </span>
    </div>
  )
}

/**
 * Hub thumbnail: shows the real cover with consistent `object-cover` framing and steps through
 * sharper candidates on error. When the track has no real artwork (only a generated marker), or
 * every candidate fails, it shows the branded NAKOSNW fallback card instead of a broken or random
 * placeholder.
 */
export function HubArtwork({
  track,
  kind,
  className = '',
}: {
  track: Track
  kind: HubKind
  className?: string
}) {
  const src = usableArtwork(track.artwork)
  const candidates = useMemo(() => imageCandidates(src), [src])
  const [attempt, setAttempt] = useState<{ src: string; index: number }>({ src: '', index: 0 })
  const index = src && attempt.src === src ? attempt.index : 0
  const currentSrc = index < candidates.length ? candidates[index] : undefined

  const advance = () => {
    if (src) setAttempt({ src, index: index + 1 })
  }

  return (
    <div className={`hub-art relative h-full w-full overflow-hidden bg-raised ${className}`}>
      {currentSrc ? (
        <img
          src={imageSrc(currentSrc)}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover object-center"
          onLoad={(event) => {
            if (isProxyFailure(event.currentTarget, currentSrc)) advance()
          }}
          onError={advance}
        />
      ) : (
        <HubBrandedFallback kind={kind} />
      )}
    </div>
  )
}
