import { useCallback, useRef, useState } from 'react'
import { ListIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import { usePlayer } from '@/store/player'
import type { Track } from '@/data/types'
import { Artwork } from './Artwork'
import { LikeButton } from './LikeButton'
import { NowPlayingModal } from './NowPlayingModal'
import { ProgressBar, ProgressLine } from './ProgressBar'
import { QueueSheet } from './QueueSheet'
import { PlayPauseButton, TransportControls } from './TransportControls'
import { VolumeControl } from './VolumeControl'

function TrackText({ track }: { track: Track }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="block truncate text-sm text-fg">{track.title}</span>
      <span className="block truncate text-xs text-dim">{track.artist}</span>
    </span>
  )
}

const SWIPE_THRESHOLD = 50 // px before a drag counts as a skip gesture

export function PlayerBar() {
  const current = usePlayer((s) => s.current)
  const next = usePlayer((s) => s.next)
  const prev = usePlayer((s) => s.prev)
  const [open, setOpen] = useState(false)
  const [queueOpen, setQueueOpen] = useState(false)
  const close = useCallback(() => {
    setOpen(false)
    setQueueOpen(false)
  }, [])

  // Mobile swipe-to-skip: left = next, right = previous; a plain tap still opens the modal.
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)

  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0]
    touchStart.current = { x: t.clientX, y: t.clientY }
    swiped.current = false
  }

  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchStart.current
    touchStart.current = null
    if (!start) return
    const t = e.changedTouches[0]
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    // Require a horizontal swipe that clearly dominates vertical movement.
    if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) < Math.abs(dy)) return
    swiped.current = true // swallow the click that would otherwise open the modal
    if (dx < 0) next()
    else prev()
  }

  // The browser fires touchcancel (not touchend) when it takes over the gesture
  // (e.g. vertical scroll) — clear the start so a later touchend can't misfire.
  const onTouchCancel = () => {
    touchStart.current = null
  }

  // Swallow the click that follows a swipe so the modal doesn't pop open mid-skip.
  const openModal = () => {
    if (swiped.current) {
      swiped.current = false
      return
    }
    setOpen(true)
  }

  if (!current) return null

  return (
    <>
      <div role="region" aria-label="Player" className="glass pb-safe fixed inset-x-0 bottom-0 z-30">
        {/* Mobile: mini-bar. Swipe left/right to skip; tap to expand. */}
        <div
          className="relative touch-pan-y md:hidden"
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchCancel}
        >
          <ProgressLine />
          <div className="flex items-center gap-1 px-3 py-2.5">
            <button
              type="button"
              onClick={openModal}
              aria-label="Open now playing"
              className="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <Artwork track={current} className="h-11 w-11 shrink-0" />
              <TrackText track={current} />
            </button>
            <LikeButton trackId={current.id} />
            <PlayPauseButton />
          </div>
        </div>

        {/* Desktop: info | transport + scrubber | volume + queue */}
        <div className="hidden grid-cols-[1fr_auto_1fr] items-center gap-6 px-6 md:grid md:h-[90px]">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label="Open now playing"
              className="flex min-w-0 items-center gap-3 text-left"
            >
              <Artwork track={current} className="h-[52px] w-[52px] shrink-0" />
              <TrackText track={current} />
            </button>
            <LikeButton trackId={current.id} />
          </div>
          <div className="flex flex-col items-center justify-center gap-2">
            <TransportControls />
            <div className="w-[320px] md:w-[420px]">
              <ProgressBar />
            </div>
          </div>
          <div className="flex items-center justify-end gap-3">
            <VolumeControl />
            <IconButton label="Open queue" onClick={() => setQueueOpen(true)}>
              <ListIcon size={20} />
            </IconButton>
          </div>
        </div>
      </div>

      <NowPlayingModal open={open} onClose={close} onOpenQueue={() => setQueueOpen(true)} />
      <QueueSheet open={queueOpen} onClose={() => setQueueOpen(false)} />
    </>
  )
}
