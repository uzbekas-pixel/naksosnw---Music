import { useCallback, useMemo } from 'react'
import { useHistory } from '@/store/history'
import { usePlayer } from '@/store/player'
import { formatTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { ChevronDownIcon, PauseIcon, PlayIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import { Artwork } from './Artwork'
import type { Track } from '@/data/types'

interface QueueSheetProps {
  open: boolean
  onClose: () => void
}

export function QueueSheet({ open, onClose }: QueueSheetProps) {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const status = usePlayer((s) => s.status)
  const entries = useHistory((s) => s.entries)
  const clearHistory = useHistory((s) => s.clear)

  const playTrack = useCallback((track: Track) => {
    usePlayer.getState().playQueue([track], 0, { type: 'library' })
  }, [])

  // Session history, newest first, dropping the entry for the track playing right now.
  const history = useMemo(() => {
    const list = [...entries].reverse()
    if (current && list[0]?.id === current.id) list.shift()
    return list
  }, [entries, current])

  return (
    <div className={`fixed inset-0 z-[60] overflow-hidden ${open ? '' : 'pointer-events-none'}`} inert={!open}>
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
        className={`absolute inset-x-0 bottom-0 mx-auto flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-md border-t border-line bg-raised shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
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
          {!current && history.length === 0 ? (
            <div className="flex h-32 items-center justify-center text-sm text-dim">{t('queue.empty')}</div>
          ) : (
            <>
              {/* Now Playing */}
              {current && (
                <div className="border-b border-line">
                  <div className="px-4 py-2 text-xs font-medium uppercase tracking-wider text-dim">
                    {t('queue.nowPlaying')}
                  </div>
                  <QueueTrackItem
                    track={current}
                    isCurrent
                    isPlaying={status === 'playing'}
                    onClick={() => usePlayer.getState().togglePlay()}
                  />
                </div>
              )}

              {/* Session history: tracks heard since the app was opened. */}
              {history.length > 0 && (
                <div>
                  <div className="flex items-center justify-between px-4 py-2">
                    <span className="text-xs font-medium uppercase tracking-wider text-dim">
                      {t('queue.history', { n: history.length })}
                    </span>
                    <button
                      type="button"
                      onClick={clearHistory}
                      className="text-xs text-dim transition-colors hover:text-accent"
                    >
                      {t('action.clear')}
                    </button>
                  </div>
                  {history.map((track, i) => (
                    <QueueTrackItem key={`${track.id}-${i}`} track={track} onClick={() => playTrack(track)} />
                  ))}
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
}

function QueueTrackItem({ track, isCurrent, isPlaying, onClick }: QueueTrackItemProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full items-center gap-3 px-4 py-2.5 text-left transition-all duration-300 ease-out hover:bg-fg/[0.06]"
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
        <p className={`truncate text-sm ${isCurrent ? 'text-accent' : 'text-fg'}`}>{track.title}</p>
        <p className="truncate text-xs text-dim">{track.artist}</p>
      </div>
      {track.duration && <span className="tnum text-xs text-dim">{formatTime(track.duration)}</span>}
    </button>
  )
}
