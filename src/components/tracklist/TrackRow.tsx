import { memo } from 'react'
import { PlayIcon } from '@/components/icons'
import { LikeButton } from '@/components/player/LikeButton'
import { formatTime } from '@/lib/format'
import { useProgress } from '@/store/progress'
import type { Track } from '@/data/types'

interface TrackRowProps {
  track: Track
  index: number
  isCurrent: boolean
  /** true only for the current track while audio is playing */
  isPlaying: boolean
  onPlay: (index: number) => void
}

function Equalizer() {
  return (
    <span aria-label="Playing" className="flex h-3.5 items-end gap-[2px]">
      {[0, 0.3, 0.6].map((delay) => (
        <span
          key={delay}
          className="h-full w-[2px] origin-bottom animate-eq bg-accent motion-reduce:animate-none"
          style={{ animationDelay: `${delay}s` }}
        />
      ))}
    </span>
  )
}

function TrackDuration({ track, isCurrent }: { track: Track; isCurrent: boolean }) {
  // Non-current rows always select 0, so they never re-render on progress updates.
  const live = useProgress((s) => (isCurrent ? s.duration : 0))
  const seconds = isCurrent && live > 0 ? live : track.duration
  return <span className="tnum text-right font-mono text-xs text-dim">{seconds ? formatTime(seconds) : '–:––'}</span>
}

export const TrackRow = memo(function TrackRow({ track, index, isCurrent, isPlaying, onPlay }: TrackRowProps) {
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
        className={`group grid cursor-pointer grid-cols-[2rem_minmax(0,1fr)_auto_3rem] items-center gap-3 px-2 py-2.5 transition-colors duration-100 hover:bg-raised focus-visible:bg-raised ${
          isCurrent ? 'bg-accent/[0.06] shadow-[inset_2px_0_0_var(--color-accent)]' : ''
        }`}
      >
        <span className="relative grid h-5 place-items-center">
          {isPlaying ? (
            <Equalizer />
          ) : (
            <>
              <span
                className={`tnum font-mono text-xs group-hover:opacity-0 ${isCurrent ? 'text-accent' : 'text-dim'}`}
              >
                {index + 1}
              </span>
              <PlayIcon size={14} className="absolute text-fg opacity-0 group-hover:opacity-100" />
            </>
          )}
        </span>

        <span className="min-w-0">
          <span className={`block truncate text-sm ${isCurrent ? 'text-accent' : 'text-fg'}`}>{track.title}</span>
          <span className="block truncate text-xs text-dim">{track.artist}</span>
        </span>

        <LikeButton trackId={track.id} size="sm" revealOnHover />
        <TrackDuration track={track} isCurrent={isCurrent} />
      </div>
    </li>
  )
})