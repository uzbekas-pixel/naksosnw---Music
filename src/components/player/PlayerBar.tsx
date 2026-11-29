import { useCallback, useState } from 'react'
import { ListIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import { useSwipe } from '@/hooks/useSwipe'
import { useT } from '@/lib/i18n'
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

export function PlayerBar() {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const [open, setOpen] = useState(false)
  const [queueOpen, setQueueOpen] = useState(false)
  const close = useCallback(() => {
    setOpen(false)
    setQueueOpen(false)
  }, [])

  // Mobile: swipe the mini-bar to change tracks without expanding the full player.
  const swipe = useSwipe({
    onSwipe: (direction) => {
      const player = usePlayer.getState()
      if (direction === 'left') player.next()
      else player.prev()
    },
  })

  if (!current) return null

  return (
    <>
      <div role="region" aria-label={t('player.region')} className="glass pb-safe fixed inset-x-0 bottom-0 z-30">
        {/* Mobile: mini-bar. Tap to expand, swipe left/right to skip. */}
        <div
          className="relative touch-pan-y md:hidden"
          onTouchStart={swipe.onTouchStart}
          onTouchEnd={swipe.onTouchEnd}
        >
          <ProgressLine />
          <div className="flex items-center gap-1 px-3 py-2.5">
            <button
              type="button"
              onClick={() => {
                if (swipe.takeSwipe()) return // a swipe already changed the track
                setOpen(true)
              }}
              aria-label={t('player.openNowPlaying')}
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
              aria-label={t('player.openNowPlaying')}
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
            <IconButton label={t('queue.open')} onClick={() => setQueueOpen(true)}>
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
