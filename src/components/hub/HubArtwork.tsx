import { useMemo, useState } from 'react'
import type { Track } from '@/data/types'
import type { HubKind } from '@/services/hubSeries'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { usableArtwork } from '@/services/trackArtwork'

/** A standard YouTube video still URL (with any of its resolution names). */
const YT_STILL =
  /^https:\/\/i\.ytimg\.com\/vi\/([\w-]{11})\/(?:maxresdefault|hq720|sddefault|hqdefault|mqdefault|default)\.(?:jpe?g|webp)$/i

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

/** Distinct geometric artwork per Hub category; no text clipping, fixed square framing. */
function HubPattern({ kind }: { kind: HubKind }) {
  if (kind === 'podcasts') {
    // Soundwave arcs radiating from a microphone dot.
    return (
      <svg className="hub-art-glyph" viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r="7" className="hub-glyph-solid" />
        {[22, 36, 50].map((radius, index) => (
          <path
            key={radius}
            d={`M ${60 - radius} 60 A ${radius} ${radius} 0 0 1 ${60 + radius} 60`}
            className="hub-glyph-stroke"
            style={{ opacity: 1 - index * 0.22 }}
          />
        ))}
        {[30, 44, 58, 72, 86].map((x, index) => {
          const height = [14, 26, 38, 24, 16][index]
          return (
            <rect
              key={x}
              x={x}
              y={98 - height}
              width="4"
              height={height}
              rx="2"
              className="hub-glyph-solid"
              style={{ opacity: 0.45 + index * 0.08 }}
            />
          )
        })}
      </svg>
    )
  }
  if (kind === 'audiobooks') {
    // Open book: stacked pages and a spine.
    return (
      <svg className="hub-art-glyph" viewBox="0 0 120 120" aria-hidden="true">
        <rect x="26" y="26" width="68" height="68" rx="6" className="hub-glyph-stroke" />
        <path d="M60 26 V94" className="hub-glyph-stroke" />
        <path d="M38 40 H52 M38 52 H52 M38 64 H52" className="hub-glyph-stroke" />
        <path d="M68 40 H82 M68 52 H82 M68 64 H82" className="hub-glyph-stroke" />
        <path d="M26 94 L16 102 V34 L26 26 Z" className="hub-glyph-solid" style={{ opacity: 0.7 }} />
        <path d="M94 94 L104 102 V34 L94 26 Z" className="hub-glyph-solid" style={{ opacity: 0.45 }} />
      </svg>
    )
  }
  // Cartoon songs: soft concentric circles and a playful star.
  return (
    <svg className="hub-art-glyph" viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r="42" className="hub-glyph-stroke" style={{ opacity: 0.35 }} />
      <circle cx="60" cy="60" r="30" className="hub-glyph-stroke" style={{ opacity: 0.55 }} />
      <circle cx="60" cy="60" r="18" className="hub-glyph-solid" style={{ opacity: 0.8 }} />
      <path
        d="M60 14 L66 28 L81 29 L70 39 L73 54 L60 46 L47 54 L50 39 L39 29 L54 28 Z"
        className="hub-glyph-solid"
        style={{ opacity: 0.55 }}
      />
    </svg>
  )
}

/**
 * Our own branded fallback art card: accent-tinted gradient, a distinct geometric pattern for
 * podcasts / audiobooks / cartoon songs, the subtle NAKSOSNW accent mark and an equalizer badge.
 * It contains no clipped text and its colours come from theme tokens so it reads clearly in both
 * Dark and Light themes.
 */
function HubBrandedFallback({ kind }: { kind: HubKind }) {
  return (
    <div className={`hub-art-fallback hub-art-fallback-${kind}`} data-kind={kind} aria-hidden="true">
      <span className="hub-art-fallback-rings" />
      <HubPattern kind={kind} />
      <span className="hub-art-mark">NAKSOSNW</span>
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
 * every candidate fails, it shows the branded NAKSOSNW fallback card instead of a broken or random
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
    <div className={`hub-art relative aspect-square h-full w-full overflow-hidden bg-raised ${className}`}>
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
