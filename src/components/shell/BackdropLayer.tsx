import { useEffect, useRef } from 'react'
import { imageSrc } from '@/services/imageProxy'
import { useSettings } from '@/store/settings'

/**
 * Custom backdrop painted behind the whole app: a user-picked still image or a short muted,
 * looping video, always covered by a contrast scrim (`.backdrop-scrim`) so text and controls stay
 * legible over any photo or clip.
 *
 * Battery / performance guards: the clip only plays while the tab is visible and motion is allowed,
 * so a hidden tab, a reduced-motion preference or a reduced-data (low-power) preference pauses it
 * and leaves the scrim alone. `-z-10` keeps the layer under every in-flow surface without the app
 * shell needing an explicit stacking context.
 */
export function BackdropLayer() {
  const kind = useSettings((s) => s.backdropKind)
  const image = useSettings((s) => s.backdropImage)
  const video = useSettings((s) => s.backdropVideo)
  const videoRef = useRef<HTMLVideoElement>(null)
  const src = kind === 'video' ? video : kind === 'image' ? image : null
  const isVideo = kind === 'video' && !!video

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    // `(prefers-reduced-data)` is the low-power / data-saver signal where it exists; harmless
    // (never matches) elsewhere.
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const reduceData = window.matchMedia('(prefers-reduced-data: reduce)')
    const sync = () => {
      const allowed = document.visibilityState === 'visible' && !reduceMotion.matches && !reduceData.matches
      if (allowed) void el.play().catch(() => {})
      else el.pause()
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    reduceMotion.addEventListener('change', sync)
    reduceData.addEventListener('change', sync)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      reduceMotion.removeEventListener('change', sync)
      reduceData.removeEventListener('change', sync)
    }
  }, [isVideo, video])

  // Flag the document while a backdrop is live, which switches the shell's chrome to its frosted
  // variant. Removing the flag means no blur layer runs at all on the plain theme.
  useEffect(() => {
    if (!src) return
    const root = document.documentElement
    root.dataset.backdrop = 'on'
    return () => {
      delete root.dataset.backdrop
    }
  }, [src])

  if (!src) return null

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {isVideo ? (
        <video
          ref={videoRef}
          src={src}
          className="h-full w-full object-cover"
          muted
          loop
          playsInline
          autoPlay
          preload="metadata"
          disablePictureInPicture
        />
      ) : (
        <img src={imageSrc(src)} alt="" decoding="async" className="h-full w-full object-cover object-center" />
      )}
      <div className="backdrop-scrim absolute inset-0" />
    </div>
  )
}
