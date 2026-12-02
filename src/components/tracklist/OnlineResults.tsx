import { memo } from 'react'
import { PauseIcon, PlayIcon } from '@/components/icons'
import { CheckIcon, PlusIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { formatTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { useLibrary } from '@/store/library'
import { maybeShowLyricHint } from '@/store/localTracks'
import { useOnlineTracks } from '@/store/onlineTracks'
import { usePlayer } from '@/store/player'
import { useOnlineSearch } from '@/store/search'
import type { Track } from '@/data/types'

interface RowProps {
  track: Track
  index: number
  /** The full result list, so a click plays it as one queue. */
  results: Track[]
  query: string
  /** Already in the library: the save action becomes a no-op "Saved" state. */
  added: boolean
}

const OnlineRow = memo(function OnlineRow({ track, index, results, query, added }: RowProps) {
  const t = useT()
  const isCurrent = usePlayer((s) => s.current?.id === track.id)
  const isPlaying = usePlayer((s) => isCurrent && s.status === 'playing')

  // Clicking streams the track straight from the provider; the list stays open so more can be
  // picked, and the mini player surfaces what is playing.
  const play = () => {
    const player = usePlayer.getState()
    if (player.current?.id === track.id) player.togglePlay()
    else player.playQueue(results, index, { type: 'search', query })
  }

  const label = isCurrent && isPlaying ? t('action.pause') : t('action.play')

  return (
    <li>
      <div
        className={`group grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-line px-2 py-2 transition-colors hover:bg-raised ${
          isCurrent ? 'bg-accent/[0.06] shadow-[inset_2px_0_0_var(--color-accent)]' : ''
        }`}
      >
        <button type="button" onClick={play} aria-label={label} title={label} className="relative h-10 w-10 shrink-0 rounded-sm">
          <Artwork track={track} className="h-10 w-10" />
          <span
            className={`absolute inset-0 grid place-items-center rounded-sm bg-black/45 transition-opacity duration-200 group-hover:opacity-100 ${
              isCurrent ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {isCurrent && isPlaying ? (
              <PauseIcon size={16} className="text-accent" />
            ) : (
              <PlayIcon size={16} className="text-white" />
            )}
          </span>
        </button>

        <button type="button" onClick={play} className="min-w-0 text-left">
          <span className={`block truncate text-sm ${isCurrent ? 'text-accent' : 'text-fg'}`}>{track.title}</span>
          <span className="flex items-center gap-2 text-xs text-dim">
            <span className="truncate">{track.artist}</span>
            {track.duration ? <span className="tnum shrink-0 font-mono text-[11px] text-dim/70">{formatTime(track.duration)}</span> : null}
          </span>
        </button>

        <button
          type="button"
          disabled={added}
          aria-label={added ? t('search.saved') : t('search.save')}
          title={added ? t('search.saved') : t('search.save')}
          onClick={() => {
            if (useOnlineTracks.getState().add([track]) > 0) maybeShowLyricHint()
          }}
          className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-sm px-2.5 text-xs font-medium transition-colors ${
            added ? 'cursor-default text-dim' : 'text-accent hover:bg-accent/10'
          }`}
        >
          {added ? <CheckIcon size={14} /> : <PlusIcon size={14} />}
          <span className="hidden sm:inline">{added ? t('search.saved') : t('search.save')}</span>
        </button>
      </div>
    </li>
  )
})

/**
 * Playable tracks found online for the current search text, shown above the local library
 * matches. Each row streams on click, and the trailing button saves it into the library.
 */
export function OnlineResults() {
  const t = useT()
  const status = useOnlineSearch((s) => s.status)
  const results = useOnlineSearch((s) => s.results)
  const query = useLibrary((s) => s.query)
  const tracksById = useLibrary((s) => s.tracksById)

  const trimmed = query.trim()
  if (!trimmed || status === 'idle') return null
  if (status === 'ready' && results.length === 0) return null

  return (
    <section className="mt-3" aria-label={t('search.online')}>
      <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-3">
        <h3 className="text-xs font-medium uppercase tracking-wider text-dim">{t('search.online')}</h3>
        {status === 'loading' && <span className="text-xs text-dim">{t('search.searching')}</span>}
      </div>
      {results.length > 0 && (
        <ul>
          {results.map((track, i) => (
            <OnlineRow
              key={track.id}
              track={track}
              index={i}
              results={results}
              query={trimmed}
              added={Boolean(tracksById[track.id])}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
