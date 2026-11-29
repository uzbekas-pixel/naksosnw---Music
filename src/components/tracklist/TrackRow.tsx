import { memo } from 'react'
import { PauseIcon, PlayIcon } from '@/components/icons'
import { TrashIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { formatTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { useTrackDuration } from '@/store/durations' // [5]
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'
import type { Track } from '@/data/types'
import { TrackMenu } from './TrackMenu' // [5]

interface TrackRowProps {
  track: Track
  index: number
  isCurrent: boolean
  onPlay: (index: number) => void
  playlistId?: string // [5]
  /** When set, a per-row remove button is shown (used inside user playlists). */
  onRemove?: (trackId: string) => void
}

function TrackDuration({ track, isCurrent }: { track: Track; isCurrent: boolean }) {
  const live = useProgress((s) => (isCurrent ? s.duration : 0))
  const known = useTrackDuration(track) // [5] library.json value, or measured/probed
  const seconds = isCurrent && live > 0 ? live : known
  return <span className="tnum text-right font-mono text-xs text-dim">{seconds ? formatTime(seconds) : '–:––'}</span>
}

export const TrackRow = memo(function TrackRow({ track, index, isCurrent, onPlay, playlistId, onRemove }: TrackRowProps) {
  const t = useT()
  // Only the active row reacts to play/pause so the rest stay memo-stable.
  const isPlaying = usePlayer((s) => isCurrent && s.status === 'playing')

  return (
    <li className="border-b border-line">
      <div
        role="button"
        tabIndex={0}
        aria-current={isCurrent || undefined}
        onClick={() => onPlay(index)}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            onPlay(index)
          }
        }}
        // [5] one extra 2rem column at the end for the ⋯ menu (and another when removable)
        className={`group grid cursor-pointer items-center gap-3 px-2 py-2.5 transition-all duration-300 ease-out hover:bg-raised focus-visible:bg-raised ${
          onRemove ? 'grid-cols-[2.5rem_minmax(0,1fr)_3rem_2rem_2rem]' : 'grid-cols-[2.5rem_minmax(0,1fr)_3rem_2rem]'
        } ${isCurrent ? 'bg-accent/[0.06] shadow-[inset_2px_0_0_var(--color-accent)]' : ''}`}
      >
        {/* Cover art doubles as the play/pause status indicator. */}
        <span className="relative h-10 w-10 shrink-0">
          <Artwork track={track} className="h-10 w-10" />
          <span
            className={`pointer-events-none absolute inset-0 grid place-items-center rounded-sm bg-black/55 transition-opacity duration-200 ${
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
          </span>
        </span>

        <span className="min-w-0">
          <span className={`block truncate text-sm ${isCurrent ? 'text-accent' : 'text-fg'}`}>{track.title}</span>
          <span className="block truncate text-xs text-dim">
            {track.artist}
            {track.local && (
              <span className="ml-2 font-mono text-[10px] uppercase tracking-wider text-dim/70">{t('badge.local')}</span>
            )}
          </span>
        </span>

        <TrackDuration track={track} isCurrent={isCurrent} />
        {onRemove && (
          <button
            type="button"
            aria-label={t('menu.removeFromPlaylist')}
            title={t('menu.removeFromPlaylist')}
            onClick={(e) => {
              e.stopPropagation() // don't trigger the row's play action
              onRemove(track.id)
            }}
            // Always visible and high-contrast so it reads as a button, not a faint glyph.
            className="grid h-8 w-8 shrink-0 place-items-center rounded-sm bg-white/[0.08] text-fg ring-1 ring-white/10 transition-colors hover:bg-red-500/20 hover:text-red-400 hover:ring-red-500/30"
          >
            <TrashIcon size={16} />
          </button>
        )}
        <TrackMenu track={track} playlistId={playlistId} />
      </div>
    </li>
  )
})
