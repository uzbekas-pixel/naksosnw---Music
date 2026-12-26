import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { ChevronDownIcon, SearchIcon } from '@/components/icons'
import { SearchDiscovery } from '@/components/search/SearchDiscovery'
import { EmptyState, LoadingState } from '@/components/tracklist/EmptyState'
import { OnlineResults } from '@/components/tracklist/OnlineResults'
import { SearchField } from '@/components/tracklist/SearchField'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { IconButton } from '@/components/ui/IconButton'
import type { QueueContext } from '@/data/types'
import { useT } from '@/lib/i18n'
import { getSeasonalSelection } from '@/lib/seasonal'
import { useFilteredTracks, useLibrary } from '@/store/library'
import { useOnlineSearch } from '@/store/search'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'

/**
 * The search screen (a bottom sheet pinned to the bottom edge). The search input stays pinned at
 * the top: while the box is empty the sheet shows the discovery surface (Popular / History tabs),
 * and as soon as the user types it switches to online + local live results. Seasonal light snow is
 * mounted globally in AppShell, so it drifts across every screen including this sheet.
 */
export function LibraryDrawer() {
  const t = useT()
  const language = useSettings((s) => s.language)
  const open = useUi((s) => s.libraryOpen)
  const close = useUi((s) => s.closeLibrary)
  const status = useLibrary((s) => s.status)
  const query = useLibrary((s) => s.query)
  const total = useLibrary((s) => s.tracks.length)
  const filtered = useFilteredTracks()
  // While the online lookup is in flight a "No matches" state would be premature, so it is held
  // back and a spinner stands in until the request settles with the full result set.
  const searching = useOnlineSearch((s) => s.status === 'loading')
  // Online rows are rendered by `OnlineResults` above; the empty state must count them too.
  const onlineCount = useOnlineSearch((s) => s.results.length)
  // The input updates instantly; row rendering may trail by a frame on huge libraries.
  const visible = useDeferredValue(filtered)

  // A single mount-time date drives the seasonal card and the snow overlay; the helper compares
  // only month and day, so it stays valid for any year without stored dates.
  const [referenceDate] = useState(() => new Date())
  const seasonal = useMemo(() => getSeasonalSelection(referenceDate, language), [referenceDate, language])

  // Transient notice for discovery actions (for example when a seasonal mix yields no tracks).
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 3500)
    return () => window.clearTimeout(timer)
  }, [notice])

  const trimmed = query.trim()
  const context = useMemo<QueueContext>(
    () => (trimmed ? { type: 'search', query: trimmed } : { type: 'library' }),
    [trimmed],
  )

  let content
  if (!trimmed) {
    // No query yet: discovery surface with Popular and History tabs.
    content = <SearchDiscovery seasonal={seasonal} onMessage={setNotice} />
  } else if (status === 'error') {
    content = <EmptyState title={t('library.error.title')} body={t('library.error.body')} />
  } else if (status !== 'ready') {
    content = <EmptyState title={t('library.loading')} />
  } else if (filtered.length > 0) {
    content = (
      <>
        <TrackListHeader
          label={t('library.filtered', { shown: filtered.length, total })}
          tracks={filtered}
          context={context}
        />
        <TrackList tracks={visible} context={context} />
      </>
    )
  } else if (onlineCount > 0) {
    // Only online matches exist: they are already listed above, so show no empty state.
    content = null
  } else if (searching) {
    // Nothing matched yet and the online query is still running: show progress, not "No matches".
    content = <LoadingState label={t('search.searching')} />
  } else {
    content = <EmptyState title={t('library.noMatches.title')} body={t('library.noMatches.body', { query: trimmed })} />
  }

  return (
    // z-[45]: above the mini-bar (z-30) and toast (z-40) but below the full-screen player (z-50),
    // so opening the player from a row never leaves this drawer covering it.
    <div className={`fixed inset-0 z-[45] overflow-hidden ${open ? '' : 'pointer-events-none'}`} inert={!open}>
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
        aria-label={t('search.title')}
        className={`backdrop-glass absolute inset-x-0 bottom-0 mx-auto flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-md border-t border-line bg-base text-fg shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="relative z-10 flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-medium uppercase tracking-wider text-fg">
            <SearchIcon size={16} className="shrink-0 text-accent" />
            {t('search.title')}
          </h2>
          <IconButton label={t('action.close')} size="sm" onClick={close}>
            <ChevronDownIcon size={20} />
          </IconButton>
        </div>

        {/* Pinned search bar: stays at the top while results scroll underneath. */}
        <div className="relative z-10 shrink-0 border-b border-line px-4 py-3">
          <SearchField />
        </div>

        <div className="relative z-10 min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <OnlineResults />
          {content}
        </div>

        {notice && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 rounded-lg border border-line bg-raised/95 px-3 py-2 text-center text-xs text-fg shadow-lg backdrop-blur-sm"
          >
            {notice}
          </div>
        )}
      </div>
    </div>
  )
}
