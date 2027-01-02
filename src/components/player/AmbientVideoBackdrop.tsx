import { useEffect, useState } from 'react'
import { AmbientVideoPlayer } from '@/components/player/AmbientVideoPlayer'
import { findAmbientVideo, rejectAmbientVideo, type AmbientVideoMatch } from '@/services/ambientVideo'
import { useProgress } from '@/store/progress'
import type { Track } from '@/data/types'

/**
 * Full-sheet ambient background layer, mounted once by `NowPlayingModal` only while the Lyrics
 * View is open and the toggle is on. It renders at the lowest stacking layer (`z-0`); every
 * foreground column, header and dock sits above it at `z-10+`.
 */
export function AmbientVideoBackdrop({
  track,
  onUnavailable,
}: {
  track: Track
  onUnavailable?: (trackId: string) => void
}) {
  const liveDuration = useProgress((s) => s.duration)
  const durationReady = useProgress((s) => s.durationReady)
  const duration = Math.round(durationReady && liveDuration > 0 ? liveDuration : (track.duration ?? 0))
  const [result, setResult] = useState<{ trackId: string; match: AmbientVideoMatch | null } | null>(null)
  const [blockedTrack, setBlockedTrack] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false
    const timer = window.setTimeout(() => {
      void findAmbientVideo(track, duration, controller.signal)
        .then((match) => {
          if (!cancelled) setResult({ trackId: track.id, match })
        })
        .catch(() => {
          if (!cancelled) setResult({ trackId: track.id, match: null })
        })
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [track, duration])

  const match = result?.trackId === track.id && blockedTrack !== track.id ? result.match : null
  if (!match) return null

  return (
    <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      <AmbientVideoPlayer
        key={match.videoId}
        match={match}
        onUnavailable={() => {
          // Cache the failed candidate as unsuitable, then unmount it so the gradient/mesh
          // background shows cleanly instead of a frozen or cover-like frame.
          rejectAmbientVideo(track.id, match.videoId)
          setBlockedTrack(track.id)
          onUnavailable?.(track.id)
        }}
      />
    </div>
  )
}
