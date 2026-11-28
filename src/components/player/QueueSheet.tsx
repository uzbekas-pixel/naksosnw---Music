import { useCallback } from 'react'
import { usePlayer } from '@/store/player'
import { formatTime } from '@/lib/format'
import { ChevronDownIcon, TrashIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import type { Track } from '@/data/types'

interface QueueSheetProps {
  open: boolean
  onClose: () => void
}

export function QueueSheet({ open, onClose }: QueueSheetProps) {
  const { queue, order, pos, current, playQueue } = usePlayer()

  const handleTrackClick = useCallback(
    (index: number) => {
      playQueue(queue, index, usePlayer.getState().context ?? undefined)
    },
    [queue, playQueue],
  )

  const handleRemoveTrack = useCallback(
    (e: React.MouseEvent, queueIndex: number) => {
      e.stopPropagation()
      // Only allow removing upcoming tracks (not currently playing)
      const currentIndex = pos >= 0 ? order[pos] : -1
      if (queueIndex <= currentIndex) return

      const newQueue = queue.filter((_, i) => i !== queueIndex)
      const shuffle = usePlayer.getState().shuffle
      const context = usePlayer.getState().context
      // Rebuild queue with updated order
      playQueue(newQueue, pos, context ?? undefined)
      // Restore shuffle state
      usePlayer.setState({ shuffle })
    },
    [queue, pos, order, playQueue],
  )

  const handleClearUpcoming = useCallback(() => {
    if (!current) return
    const context = usePlayer.getState().context
    const shuffle = usePlayer.getState().shuffle
    // Keep only the current track
    playQueue([current], 0, context ?? undefined)
    usePlayer.setState({ shuffle })
  }, [current, playQueue])

  if (!open) return null

  const currentIndex = pos >= 0 ? order[pos] : -1
  const nowPlaying = currentIndex >= 0 ? queue[currentIndex] : null
  const upcoming = order.slice(pos + 1).map((i) => queue[i]).filter((t): t is Track => Boolean(t))

  return (
    <div className="fixed inset-0 z-50">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Sheet */}
      <div className="absolute inset-x-0 bottom-0 flex max-h-[70vh] flex-col rounded-t-xl bg-elevated border-t border-line shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-medium uppercase tracking-wider text-fg">Queue</h2>
          <IconButton label="Close queue" size="sm" onClick={onClose}>
            <ChevronDownIcon size={20} />
          </IconButton>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto">
          {queue.length === 0 ? (
            <div className="flex h-32 items-center justify-center text-sm text-dim">
              Queue is empty
            </div>
          ) : (
            <>
              {/* Now Playing */}
              {nowPlaying && (
                <div className="border-b border-line">
                  <div className="px-4 py-2 text-xs font-medium uppercase tracking-wider text-dim">
                    Now Playing
                  </div>
                  <QueueTrackItem
                    track={nowPlaying}
                    isCurrent
                    onClick={() => handleTrackClick(currentIndex)}
                  />
                </div>
              )}

              {/* Up Next */}
              {upcoming.length > 0 && (
                <div>
                  <div className="flex items-center justify-between px-4 py-2">
                    <span className="text-xs font-medium uppercase tracking-wider text-dim">
                      Up Next ({upcoming.length})
                    </span>
                    <button
                      type="button"
                      onClick={handleClearUpcoming}
                      className="text-xs text-dim hover:text-accent transition-colors"
                    >
                      Clear
                    </button>
                  </div>
                  {upcoming.map((track, i) => {
                    const originalIndex = order[pos + 1 + i]
                    return (
                      <QueueTrackItem
                        key={track.id}
                        track={track}
                        index={pos + 1 + i}
                        onClick={() => handleTrackClick(originalIndex)}
                        onRemove={(e) => handleRemoveTrack(e, originalIndex)}
                      />
                    )
                  })}
                </div>
              )}

              {upcoming.length === 0 && nowPlaying && (
                <div className="flex h-20 items-center justify-center text-sm text-dim">
                  No upcoming tracks
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

interface QueueTrackItemProps {
  track: Track
  isCurrent?: boolean
  index?: number
  onClick: () => void
  onRemove?: (e: React.MouseEvent) => void
}

function QueueTrackItem({ track, isCurrent, index, onClick, onRemove }: QueueTrackItemProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-elevated/50 transition-colors group"
    >
      <span className="w-6 text-center text-xs text-dim group-hover:text-fg transition-colors">
        {isCurrent ? (
          <span className="text-accent">▶</span>
        ) : (
          <span className="tnum">{(index ?? 0) + 1}</span>
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className={`truncate text-sm ${isCurrent ? 'text-accent' : 'text-fg'}`}>
          {track.title}
        </p>
        <p className="truncate text-xs text-dim">{track.artist}</p>
      </div>
      {track.duration && (
        <span className="tnum text-xs text-dim">{formatTime(track.duration)}</span>
      )}
      {onRemove && (
        <IconButton
          label="Remove from queue"
          size="sm"
          className="opacity-0 group-hover:opacity-100 transition-opacity"
          onClick={onRemove}
        >
          <TrashIcon size={16} />
        </IconButton>
      )}
    </button>
  )
}
