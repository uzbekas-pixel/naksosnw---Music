import { useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CloseIcon, SearchIcon } from '@/components/icons'
import { BackIcon } from '@/components/icons-extra'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { EmptyState, LibraryPending } from '@/components/tracklist/EmptyState'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import type { QueueContext } from '@/data/types'
import { tCount, useT } from '@/lib/i18n'
import { navigateBack } from '@/lib/nav'
import { filterTracks, useLibrary, useSavedTracks } from '@/store/library'

const SAVED_CONTEXT: QueueContext = { type: 'saved' }

// Kept across view remounts, so returning from a playlist/album does not clear the local filter.
let lastSavedFilter = ''

/**
 * The pinned "Saved Tracks" system playlist: tracks saved to the library from search, with a local
 * filter box so a growing collection stays easy to browse. Playback from here uses the `saved`
 * queue context, so the source pill reads "Playing from Saved Tracks".
 */
export function SavedTracksView() {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const status = useLibrary((s) => s.status)
  const index = useLibrary((s) => s.searchIndex)
  const saved = useSavedTracks()
  // A view-local filter, kept out of the global library query so the online search is untouched.
  const [query, setQueryState] = useState(lastSavedFilter)
  const setQuery = (next: string) => {
    lastSavedFilter = next
    setQueryState(next)
  }

  const filtered = useMemo(() => filterTracks(saved, index, query), [saved, index, query])
  const trimmed = query.trim()

  // Prefer the recorded origin (Home, the Albums tab…), else step back, else the playlists index.
  const goBack = () => navigateBack(navigate, location, '/albums')

  return (
    <section className="pt-5">
      <button
        type="button"
        onClick={goBack}
        className="inline-flex items-center gap-2 text-sm text-dim hover:text-fg"
      >
        <BackIcon size={16} />
        {t('action.back')}
      </button>

      <div className="mt-5 flex flex-col gap-6 sm:flex-row sm:items-end">
        <div className="h-44 w-44 shrink-0 sm:h-52 sm:w-52">
          <PlaylistCover trackIds={saved.map((track) => track.id)} name="saved" className="h-full w-full" />
        </div>
        <div className="min-w-0">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-accent">{t('saved.badge')}</p>
          <h2 className="mt-1 break-words text-3xl font-semibold text-fg">{t('saved.title')}</h2>
          <p className="mt-1 text-sm text-dim">{t('saved.hint')}</p>
        </div>
      </div>

      <div className="mt-6">
        {status !== 'ready' ? (
          <LibraryPending status={status} />
        ) : saved.length === 0 ? (
          <EmptyState
            icon={<SearchIcon size={20} />}
            title={t('saved.empty.title')}
            body={t('saved.empty.body')}
            action={
              <Link
                to="/"
                className="inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
              >
                {t('empty.explore')}
              </Link>
            }
          />
        ) : (
          <>
            {/* Mini filter: narrows the saved list as you type, without touching online search. */}
            <div className="relative max-w-md">
              <SearchIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
              <input
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setQuery('')
                }}
                placeholder={t('saved.filter')}
                aria-label={t('saved.filter')}
                // 16px on mobile prevents iOS from zooming the page on focus.
                className={`h-10 w-full rounded-sm border border-line bg-raised pl-9 text-[16px] text-fg placeholder:text-dim focus:border-line-strong md:text-sm ${
                  trimmed ? 'pr-10' : 'pr-3'
                }`}
              />
              {trimmed && (
                <button
                  type="button"
                  aria-label={t('search.clear')}
                  onClick={() => setQuery('')}
                  className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center text-dim hover:text-fg"
                >
                  <CloseIcon size={16} />
                </button>
              )}
            </div>

            {filtered.length === 0 ? (
              <EmptyState
                icon={<SearchIcon size={20} />}
                title={t('library.noMatches.title')}
                body={t('library.noMatches.body', { query: trimmed })}
              />
            ) : (
              <>
                <TrackListHeader
                  label={trimmed ? t('library.filtered', { shown: filtered.length, total: saved.length }) : tCount('count.track', saved.length)}
                  tracks={filtered}
                  context={SAVED_CONTEXT}
                />
                <TrackList tracks={filtered} context={SAVED_CONTEXT} />
              </>
            )}
          </>
        )}
      </div>
    </section>
  )
}
