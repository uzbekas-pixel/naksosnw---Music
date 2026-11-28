import { useCallback, useState } from 'react'
import { usePlayer } from '@/store/player'
import type { Track } from '@/data/types'
import { Artwork } from './Artwork'
import { LikeButton } from './LikeButton'
import { NowPlayingModal } from './NowPlayingModal'
import { ProgressBar, ProgressLine } from './ProgressBar'
import { PlayPauseButton, TransportControls } from './TransportControls'
import { VolumeControl } from './VolumeControl'
import { QueueSheet } from './QueueSheet'
import { ListIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'

function TrackText({ track }: { track: Track }) {
  return (
    <span className="min-w-0">
      <span className="block truncate text-sm text-fg">{track.title}</span>
      <span className="block truncate text-xs text-dim">{track.artist}</span>
    </span>
  )
}

export function PlayerBar() {
  const current = usePlayer((s) => s.current)
  const [open, setOpen] = useState(false)
  const [queueOpen, setQueueOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const closeQueue = useCallback(() => setQueueOpen(false), [])

  if (!current) return null

  return (
    <>
      <div role="region" aria-label="Player" className="glass pb-safe fixed inset-x-0 bottom-0 z-30">
        {/* Mobile: mini-bar. Tap the left side to expand. */}
        <div className="relative md:hidden">
          <ProgressLine />
          <div className="flex items-center gap-1 px-3 py-2.5">
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label="Open now playing"
              className="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <Artwork track={current} className="h-11 w-11 shrink-0" />
              <TrackText track={current} />
            </button>
            <LikeButton trackId={current.id} />
            <IconButton
              label="Open queue"
              size="md"
              onClick={() => setQueueOpen(true)}
            >
              <ListIcon size={20} />
            </IconButton>
            <PlayPauseButton />
          </div>
        </div>

        {/* Desktop: info | transport + scrubber | volume */}
        <div className="hidden h-[var(--spacing-player)] grid-cols-[1fr_minmax(0,560px)_1fr] items-center gap-6 px-6 md:grid">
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
          <div className="flex flex-col items-center gap-0.5">
            <TransportControls />
            <ProgressBar />
          </div>
          <div className="flex items-center gap-2 justify-end">
            <IconButton
              label="Open queue"
              size="md"
              onClick={() => setQueueOpen(true)}
            >
              <ListIcon size={20} />
            </IconButton>
            <VolumeControl />
          </div>
        </div>
      </div>

      {open && <NowPlayingModal onClose={close} />}
      <QueueSheet open={queueOpen} onClose={closeQueue} />
    </>
  )
}