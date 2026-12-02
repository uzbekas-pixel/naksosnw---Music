import { useDeferredValue, useMemo, useState } from 'react'
import { ChevronDownIcon } from '@/components/icons'
import { AddTracksButton } from '@/components/import/AddTracksButton'
import { ImportLinkForm } from '@/components/import/ImportLinkForm'
import { EmptyState, LoadingState } from '@/components/tracklist/EmptyState'
import { OnlineResults } from '@/components/tracklist/OnlineResults'
import { SearchField } from '@/components/tracklist/SearchField'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { IconButton } from '@/components/ui/IconButton'
import type { QueueContext } from '@/data/types'
import { tCount, useT } from '@/lib/i18n'
import { useFilteredTracks, useLibrary } from '@/store/library'
import { useOnlineSearch } from '@/store/search'
import { useUi } from '@/store/ui'

/**
 * The full track list lives here (a bottom drawer) instead of on the home screen, so the main view
 * can stay focused on the vibe player. Mounted once by the shell and toggled from anywhere.
 */
export function LibraryDrawer() {
  const t = useT()
  const open = useUi((s) => s.libraryOpen)
  const close = useUi((s) => s.closeLibrary)
  const [linkOpen, setLinkOpen] = useState(false)
  const status = useLibrary((s) => s.status)
  const query = useLibrary((s) => s.query)
  const total = useLibrary((s) => s.tracks.length)
  const filtered = useFilteredTracks()
  // While the online lookup is in flight a "No matches" state would be premature, so it is held
  // back and a spinner stands in until the request settles with the full result set.
  const searching = useOnlineSearch((s) => s.status === 'loading')
  // The input updates instantly; row rendering may trail by a frame on huge libraries.
  const visible = useDeferredValue(filtered)

  const trimmed = query.trim()
  const context = useMemo<QueueContext>(
    () => (trimmed ? { type: 'search', query: trimmed } : { type: 'library' }),
    [trimmed],
  )

  let content
  if (status === 'error') {
    content = <EmptyState title={t('library.error.title')} body={t('library.error.body')} />
  } else if (status !== 'ready') {
    content = <EmptyState title={t('library.loading')} />
  } else if (total === 0) {
    content = (
      <div>
        <EmptyState title={t('library.empty.title')} body={t('library.empty.body')} />
        <div className="-mt-8 pb-8">
          <AddTracksButton variant="full" />
        </div>
      </div>
    )
  } else if (filtered.length === 0 && searching) {
    // Nothing local matched yet, but the online query is still running: show progress, not "No matches".
    content = <LoadingState label={t('search.searching')} />
  } else if (filtered.length === 0) {
    content = <EmptyState title={t('library.noMatches.title')} body={t('library.noMatches.body', { query: trimmed })} />
  } else {
    content = (
      <>
        <TrackListHeader
          label={trimmed ? t('library.filtered', { shown: filtered.length, total }) : tCount('count.track', total)}
          tracks={filtered}
          context={context}
        />
        <TrackList tracks={visible} context={context} />
      </>
    )
  }

  return (
    // z-[45]: above the mini-bar (z-30) and toast (z-40) but below the full-screen player (z-50),
    // so opening the player from a row never leaves this drawer covering it.
    <div className={`fixed inset-0 z-[45] ${open ? '' : 'pointer-events-none'}`} inert={!open}>
      {/* Backdrop fades with the sheet. */}
      <div
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-300 ease-out motion-reduce:transition-none ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={close}
        aria-hidden="true"
      />

      {/* Bottom sheet: rises from the bottom edge and slides back down when closed. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('home.library')}
        className={`absolute inset-x-0 bottom-0 mx-auto flex max-h-[88dvh] w-full max-w-2xl flex-col rounded-t-md border-t border-line bg-base shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="text-sm font-medium uppercase tracking-wider text-fg">{t('home.library')}</h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-expanded={linkOpen}
              onClick={() => setLinkOpen((v) => !v)}
              className="h-8 rounded-sm px-2 text-xs font-medium text-accent transition-colors hover:bg-raised"
            >
              {t('import.link')}
            </button>
            <IconButton label={t('action.close')} size="sm" onClick={close}>
              <ChevronDownIcon size={20} />
            </IconButton>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="pt-4">
            <SearchField />
          </div>
          <OnlineResults />
          {linkOpen && (
            <div className="pt-3">
              <ImportLinkForm onClose={() => setLinkOpen(false)} />
            </div>
          )}
          {content}
        </div>
      </div>
    </div>
  )
}
