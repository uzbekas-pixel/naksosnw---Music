import { useCallback } from 'react'
import { usePlayer } from '@/store/player'
import { formatTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { ChevronDownIcon, PauseIcon, PlayIcon, TrashIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import { Artwork } from './Artwork'
import type { Track } from '@/data/types'

interface QueueSheetProps {
  open: boolean
  onClose: () => void
}

export function QueueSheet({ open, onClose }: QueueSheetProps) {
  const t = useT()
  const { queue, order, pos, current, playQueue, status } = usePlayer()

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

  const currentIndex = pos >= 0 ? order[pos] : -1
  const nowPlaying = currentIndex >= 0 ? queue[currentIndex] : null
  const upcoming = order.slice(pos + 1).map((i) => queue[i]).filter((t): t is Track => Boolean(t))

  return (
    <div className={`fixed inset-0 z-[60] ${open ? '' : 'pointer-events-none'}`} inert={!open}>
      {/* Backdrop fades with the sheet. */}
      <div
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-300 ease-out motion-reduce:transition-none ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Bottom sheet: rises from the bottom edge and slides back down when closed. */}
      <div
        className={`absolute inset-x-0 bottom-0 mx-auto flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-md border-t border-line bg-elevated shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-medium uppercase tracking-wider text-fg">{t('queue.title')}</h2>
          <IconButton label={t('queue.close')} size="sm" onClick={onClose}>
            <ChevronDownIcon size={20} />
          </IconButton>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto">
          {queue.length === 0 ? (
            <div className="flex h-32 items-center justify-center text-sm text-dim">
              {t('queue.empty')}
            </div>
          ) : (
            <>
              {/* Now Playing */}
              {nowPlaying && (
                <div className="border-b border-line">
                  <div className="px-4 py-2 text-xs font-medium uppercase tracking-wider text-dim">
                    {t('queue.nowPlaying')}
                  </div>
                  <QueueTrackItem
                    track={nowPlaying}
                    isCurrent
                    isPlaying={status === 'playing'}
                    onClick={() => handleTrackClick(currentIndex)}
                  />
                </div>
              )}

              {/* Up Next */}
              {upcoming.length > 0 && (
                <div>
                  <div className="flex items-center justify-between px-4 py-2">
                    <span className="text-xs font-medium uppercase tracking-wider text-dim">
                      {t('queue.upNext', { n: upcoming.length })}
                    </span>
                    <button
                      type="button"
                      onClick={handleClearUpcoming}
                      className="text-xs text-dim hover:text-accent transition-colors"
                    >
                      {t('action.clear')}
                    </button>
                  </div>
                  {upcoming.map((track, i) => {
                    const originalIndex = order[pos + 1 + i]
                    return (
                      <QueueTrackItem
                        key={track.id}
                        track={track}
                        onClick={() => handleTrackClick(originalIndex)}
                        onRemove={(e) => handleRemoveTrack(e, originalIndex)}
                      />
                    )
                  })}
                </div>
              )}

              {upcoming.length === 0 && nowPlaying && (
                <div className="flex h-20 items-center justify-center text-sm text-dim">
                  {t('queue.noUpcoming')}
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
  isPlaying?: boolean
  onClick: () => void
  onRemove?: (e: React.MouseEvent) => void
}

function QueueTrackItem({ track, isCurrent, isPlaying, onClick, onRemove }: QueueTrackItemProps) {
  const t = useT()
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full items-center gap-3 px-4 py-2.5 text-left transition-all duration-300 ease-out hover:bg-elevated/50"
    >
      {/* Cover art doubles as the play/pause status indicator. */}
      <span className="relative h-9 w-9 shrink-0">
        <Artwork track={track} className="h-9 w-9" />
        <span
          className={`pointer-events-none absolute inset-0 grid place-items-center rounded-sm bg-black/55 transition-opacity duration-200 ${
            isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {isCurrent ? (
            isPlaying ? (
              <PauseIcon size={14} className="text-accent" />
            ) : (
              <PlayIcon size={14} className="text-accent" />
            )
          ) : (
            <PlayIcon size={14} className="text-white" />
          )}
        </span>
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
          label={t('queue.remove')}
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
