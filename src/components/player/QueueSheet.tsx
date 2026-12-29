import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useHistory } from '@/store/history'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { chainFrom, subscribeTrackChains } from '@/services/trackChains'
import { tuneUpcomingQueue } from '@/services/queueTuner'
import { formatTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { ChevronDownIcon, ChevronUpIcon, CloseIcon, PauseIcon, PlayIcon, RadioIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import { Switch } from '@/components/ui/Switch'
import { Artwork } from './Artwork'
import type { Track } from '@/data/types'

interface QueueSheetProps {
  open: boolean
  onClose: () => void
}

export function QueueSheet({ open, onClose }: QueueSheetProps) {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const queue = usePlayer((s) => s.queue)
  const order = usePlayer((s) => s.order)
  const pos = usePlayer((s) => s.pos)
  const status = usePlayer((s) => s.status)
  const smartAutoplay = usePlayer((s) => s.smartAutoplay)
  const sheetRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open, sheetRef)
  const autoplayLoading = usePlayer((s) => s.autoplayLoading)
  const toggleSmartAutoplay = usePlayer((s) => s.toggleSmartAutoplay)
  const entries = useHistory((s) => s.entries)
  const clearHistory = useHistory((s) => s.clear)
  const libraryById = useLibrary((s) => s.tracksById)
  const [vibe, setVibe] = useState(0)
  const [, setTick] = useState(0)
  useEffect(() => subscribeTrackChains(() => setTick((value) => value + 1)), [])

  const playTrack = useCallback((track: Track) => {
    usePlayer.getState().playQueue([track], 0, { type: 'library' })
  }, [])

  // Upcoming tracks in play order. Each entry carries its exact position in `order`, so the
  // store actions can jump, move, or remove it without index confusion while shuffled.
  const upcoming = useMemo(() => {
    if (pos < 0) return []
    const out: { track: Track; orderPos: number }[] = []
    for (let i = pos + 1; i < order.length; i++) {
      const track = queue[order[i]]
      if (track) out.push({ track, orderPos: i })
    }
    return out
  }, [queue, order, pos])

  // Session history, newest first, dropping the entry for the track playing right now.
  const history = useMemo(() => {
    const list = [...entries].reverse()
    if (current && list[0]?.track.id === current.id) list.shift()
    return list
  }, [entries, current])

  return (
    <div
      ref={sheetRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('queue.title')}
      className={`fixed inset-0 z-[60] overflow-hidden ${open ? '' : 'pointer-events-none'}`}
      inert={!open}
    >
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

        {/* Smart Autoplay: keep the queue going with related online tracks when it runs out. */}
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <RadioIcon size={16} className={smartAutoplay ? 'shrink-0 text-accent' : 'shrink-0 text-dim'} />
            <div className="min-w-0">
              <p className="text-xs font-medium text-fg">{t('autoplay.title')}</p>
              <p className={`truncate text-[11px] ${autoplayLoading ? 'text-accent' : 'text-dim'}`}>
                {autoplayLoading ? t('autoplay.loading') : t('autoplay.hint')}
              </p>
            </div>
          </div>
          <Switch
            checked={smartAutoplay}
            onChange={toggleSmartAutoplay}
            label={t('autoplay.title')}
            className="focus-visible:ring-offset-raised"
          />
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

              {/* Upcoming tracks: the next items in the play order. */}
              {current && (
                <div className="border-b border-line">
                  <div className="px-4 py-2 text-xs font-medium uppercase tracking-wider text-dim">
                    {t('queue.upNext', { n: upcoming.length })}
                  </div>
                  {upcoming.length > 1 && (
                    <div className="px-4 pb-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-dim">
                        <span className="truncate">{t('queue.calmer')}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setVibe(0)
                            tuneUpcomingQueue(0)
                          }}
                          className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[10px] text-dim transition-colors hover:border-accent/50 hover:text-fg"
                        >
                          {t('queue.asIs')}
                        </button>
                        <span className="truncate text-right">{t('queue.livelier')}</span>
                      </div>
                      <input
                        type="range"
                        min={-100}
                        max={100}
                        step={5}
                        value={Math.round(vibe * 100)}
                        aria-label={t('queue.balance')}
                        onChange={(event) => {
                          const next = Number(event.target.value) / 100
                          setVibe(next)
                          tuneUpcomingQueue(next)
                        }}
                        className="mt-1.5 w-full accent-[var(--color-accent)]"
                      />
                    </div>
                  )}
                  {upcoming.length === 0 ? (
                    <p className="px-4 pb-3 text-xs text-dim">{t('queue.upNextEmpty')}</p>
                  ) : (
                    upcoming.map(({ track, orderPos }, i) => {
                      const link = chainFrom(track)
                      const chainTarget = link
                        ? queue.find((item) => item.id === link.toTrackId) ?? libraryById[link.toTrackId]
                        : undefined
                      return (
                        <UpcomingTrackItem
                          key={`${track.id}-${orderPos}`}
                          track={track}
                          chainLabel={link ? chainTarget?.title ?? link.toTrackId : undefined}
                          canMoveUp={i > 0}
                          canMoveDown={i < upcoming.length - 1}
                          onPlay={() => usePlayer.getState().jumpToQueue(orderPos)}
                          onMoveUp={() => usePlayer.getState().moveInQueue(orderPos, -1)}
                          onMoveDown={() => usePlayer.getState().moveInQueue(orderPos, 1)}
                          onRemove={() => usePlayer.getState().removeFromQueue(orderPos)}
                        />
                      )
                    })
                  )}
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
                  {history.map((entry, i) => (
                    <QueueTrackItem
                      key={`${entry.track.id}-${entry.playedAt}-${i}`}
                      track={entry.track}
                      onClick={() => playTrack(entry.track)}
                    />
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

interface UpcomingTrackItemProps {
  track: Track
  chainLabel?: string
  canMoveUp: boolean
  canMoveDown: boolean
  onPlay: () => void
  onMoveUp: () => void
  onMoveDown: () => void
  onRemove: () => void
}

/** One upcoming queue row: tap to play now, plus move / remove controls. */
function UpcomingTrackItem({ track, chainLabel, canMoveUp, canMoveDown, onPlay, onMoveUp, onMoveDown, onRemove }: UpcomingTrackItemProps) {
  const t = useT()
  const action =
    'grid h-8 w-7 shrink-0 place-items-center rounded-sm text-dim transition-colors hover:text-fg disabled:opacity-25 disabled:hover:text-dim'
  return (
    <div className="group flex w-full items-center gap-1 px-3 py-1.5 transition-all duration-300 ease-out hover:bg-fg/[0.06]">
      <button
        type="button"
        onClick={onPlay}
        aria-label={t('queue.playNow', { title: track.title })}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-sm px-1 py-1 text-left"
      >
        <span className="relative h-9 w-9 shrink-0">
          <Artwork track={track} className="h-9 w-9" />
          <span className="pointer-events-none absolute inset-0 grid place-items-center rounded-sm bg-black/55 opacity-0 transition-opacity group-hover:opacity-100">
            <PlayIcon size={14} className="text-white" />
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-fg">{track.title}</span>
          <span className="block truncate text-xs text-dim">{track.artist}</span>
          {chainLabel && (
            <span className="block truncate text-[11px] text-accent/85">
              {t('queue.chainNext', { title: chainLabel })}
            </span>
          )}
        </span>
        {track.duration ? <span className="tnum shrink-0 text-xs text-dim">{formatTime(track.duration)}</span> : null}
      </button>
      <button
        type="button"
        onClick={onMoveUp}
        disabled={!canMoveUp}
        aria-label={t('queue.moveUp')}
        title={t('queue.moveUp')}
        className={action}
      >
        <ChevronUpIcon size={16} />
      </button>
      <button
        type="button"
        onClick={onMoveDown}
        disabled={!canMoveDown}
        aria-label={t('queue.moveDown')}
        title={t('queue.moveDown')}
        className={action}
      >
        <ChevronDownIcon size={16} />
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={t('queue.remove')}
        title={t('queue.remove')}
        className={action}
      >
        <CloseIcon size={15} />
      </button>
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
