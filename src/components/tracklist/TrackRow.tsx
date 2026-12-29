import { memo, useEffect, useState } from 'react'
import { ChevronDownIcon, ChevronUpIcon, NoteIcon, PauseIcon, PlayIcon } from '@/components/icons'
import { DownloadIcon, LinkIcon } from '@/components/icons-extra'
import { getTrackNote, subscribeTrackNotes } from '@/services/trackNotes'
import { chainFrom, subscribeTrackChains } from '@/services/trackChains'
import { isTrackTrimmed, subscribeTrimSilence } from '@/services/trimSilence'
import { isTrackCached, subscribeOfflineCache } from '@/services/offlineCache'
import { Artwork } from '@/components/player/Artwork'
import { SwipeToDelete } from '@/components/ui/SwipeToDelete'
import { formatTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { useTrackDuration } from '@/store/durations' // [5]
import { useLocalTracks } from '@/store/localTracks'
import { useOnlineTracks } from '@/store/onlineTracks'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'
import { useStats } from '@/store/stats'
import type { Track } from '@/data/types'
import { TrackMenu } from './TrackMenu' // [5]

interface TrackRowProps {
  track: Track
  index: number
  isCurrent: boolean
  /** Primary row action: select the track and open the full-screen player. */
  onOpen: (index: number) => void
  /** Dedicated instant play/pause trigger (the cover-art overlay button). */
  onToggle: (index: number) => void
  playlistId?: string // [5]
  /** Set inside user playlists: the row's swipe action removes the track from that playlist. */
  onRemove?: (trackId: string) => void
  /** Set inside user playlists: shows move up / move down buttons for reordering. */
  onMoveTrack?: (trackId: string, direction: -1 | 1) => void
  canMoveUp?: boolean
  canMoveDown?: boolean
}

function TrackDuration({ track, isCurrent }: { track: Track; isCurrent: boolean }) {
  const live = useProgress((s) => (isCurrent ? s.duration : 0))
  const known = useTrackDuration(track) // [5] library.json value, or measured/probed
  const seconds = isCurrent && live > 0 ? live : known
  return <span className="tnum text-right font-mono text-xs text-dim">{seconds ? formatTime(seconds) : '–:––'}</span>
}

function useRowTick(subscribe: (listener: () => void) => () => void): void {
  const [, setTick] = useState(0)
  useEffect(() => subscribe(() => setTick((value) => value + 1)), [subscribe])
}

/**
 * Fixed-width indicator slot (zero layout jump): note > chain > trim > cached. Each badge is
 * compact and only that small slot re-renders when the feature state changes.
 */
function TrackIndicators({ track }: { track: Track }) {
  const t = useT()
  useRowTick(subscribeTrackNotes)
  useRowTick(subscribeTrackChains)
  useRowTick(subscribeTrimSilence)
  useRowTick(subscribeOfflineCache)
  const note = getTrackNote(track)
  const chain = chainFrom(track)
  const trimmed = isTrackTrimmed(track)
  const cached = isTrackCached(track)
  let icon: React.ReactNode = null
  let title = ''
  if (note) {
    icon = <NoteIcon size={12} />
    title = `${t('note.badge')}: ${note.text}`
  } else if (chain) {
    icon = <LinkIcon size={12} />
    title = t('chain.badge')
  } else if (trimmed) {
    icon = <span aria-hidden="true">✂</span>
    title = t('trim.badge')
  } else if (cached) {
    icon = <DownloadIcon size={12} />
    title = t('offline.badge')
  }
  return (
    <span title={title || undefined} aria-label={title || undefined} className="grid w-4 shrink-0 place-items-center text-dim/80">
      {icon}
    </span>
  )
}

/** Muted play count, revealed next to the duration on hover so the row stays uncluttered. */
function TrackPlays({ plays }: { plays: number }) {
  const t = useT()
  if (plays <= 0) return null
  return (
    <span
      title={t('stats.playCount', { n: plays })}
      className="tnum hidden font-mono text-[11px] text-dim/70 opacity-0 transition-opacity duration-200 group-hover:opacity-100 md:inline"
    >
      {plays}×
    </span>
  )
}

export const TrackRow = memo(function TrackRow({
  track,
  index,
  isCurrent,
  onOpen,
  onToggle,
  playlistId,
  onRemove,
  onMoveTrack,
  canMoveUp,
  canMoveDown,
}: TrackRowProps) {
  const t = useT()
  // Only the active row reacts to play/pause so the rest stay memo-stable.
  const isPlaying = usePlayer((s) => isCurrent && s.status === 'playing')
  // Primitive selector: the row only re-renders when its own count changes.
  const plays = useStats((s) => s.tracks[track.id]?.plays ?? 0)

  // Deleting is only offered where it is actually possible: a playlist row drops the entry, an
  // imported file deletes the local copy, a discovered track leaves the library. Everything else
  // just plays.
  const local = track.local === true
  const online = track.online === true
  // Search results also carry `online: true`; only a track saved in the library can be removed.
  const savedOnline = useOnlineTracks((s) => s.tracks.some((t) => t.id === track.id))
  let remove: ((id: string) => void) | undefined = onRemove
  if (!remove) {
    if (local) remove = (id) => void useLocalTracks.getState().remove(id)
    else if (online && savedOnline) remove = (id) => useOnlineTracks.getState().remove(id)
  }
  const label = onRemove ? t('menu.removeFromPlaylist') : online ? t('menu.removeOnline') : t('menu.deleteLocal')
  const confirm = local && !onRemove ? () => window.confirm(t('menu.deleteConfirm', { title: track.title })) : undefined

  const row = (
    <div
      role="button"
      tabIndex={0}
      aria-current={isCurrent || undefined}
      onClick={() => onOpen(index)}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onOpen(index)
        }
      }}
      // Last column holds the reorder buttons (user playlists only) and the ⋯ menu.
      className={`group grid cursor-pointer grid-cols-[2.5rem_minmax(0,1fr)_auto_auto] items-center gap-3 border-b border-line px-2 py-2.5 transition-all duration-300 ease-out hover:bg-raised focus-visible:bg-raised ${
        isCurrent ? 'bg-accent/[0.06] shadow-[inset_2px_0_0_var(--color-accent)]' : ''
      }`}
    >
      {/* Cover art doubles as the play/pause status indicator and an instant play/pause trigger. */}
      <span className="relative h-10 w-10 shrink-0">
        <Artwork track={track} className="h-10 w-10" />
        <button
          type="button"
          aria-label={isCurrent && isPlaying ? t('action.pause') : t('action.play')}
          onClick={(e) => {
            e.stopPropagation()
            onToggle(index)
          }}
          className={`absolute inset-0 grid place-items-center rounded-sm bg-black/55 transition-opacity duration-200 hover:bg-black/70 focus-visible:opacity-100 ${
            isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {isCurrent ? (
            isPlaying ? (
              <PauseIcon size={16} className="text-accent" />
            ) : (
              <PlayIcon size={16} className="text-accent" />
            )
          ) : (
            <PlayIcon size={16} className="text-white" />
          )}
        </button>
      </span>

      <span className="min-w-0">
        <span className={`block truncate text-sm ${isCurrent ? 'text-accent' : 'text-fg'}`}>{track.title}</span>
        <span className="block truncate text-xs text-dim">{track.artist}</span>
      </span>

      <span className="flex items-center justify-end gap-2.5">
        <TrackPlays plays={plays} />
        <TrackIndicators track={track} />
        <TrackDuration track={track} isCurrent={isCurrent} />
      </span>
      <span className="flex items-center gap-0.5">
        {onMoveTrack && (
          <>
            <button
              type="button"
              disabled={!canMoveUp}
              aria-label={t('playlist.moveUp')}
              title={t('playlist.moveUp')}
              onClick={(e) => {
                e.stopPropagation()
                onMoveTrack(track.id, -1)
              }}
              className="grid h-8 w-7 place-items-center rounded-sm text-dim transition-colors hover:text-fg disabled:opacity-25 disabled:hover:text-dim"
            >
              <ChevronUpIcon size={16} />
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              aria-label={t('playlist.moveDown')}
              title={t('playlist.moveDown')}
              onClick={(e) => {
                e.stopPropagation()
                onMoveTrack(track.id, 1)
              }}
              className="grid h-8 w-7 place-items-center rounded-sm text-dim transition-colors hover:text-fg disabled:opacity-25 disabled:hover:text-dim"
            >
              <ChevronDownIcon size={16} />
            </button>
          </>
        )}
        <TrackMenu track={track} playlistId={playlistId} />
      </span>
    </div>
  )

  if (!remove) return <li>{row}</li>

  return (
    <li>
      <SwipeToDelete label={label} confirm={confirm} onDelete={() => remove(track.id)}>
        {row}
      </SwipeToDelete>
    </li>
  )
})
