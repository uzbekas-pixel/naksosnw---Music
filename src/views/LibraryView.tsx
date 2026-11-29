import { useDeferredValue, useMemo } from 'react'
import { EmptyState } from '@/components/tracklist/EmptyState'
import { SearchField } from '@/components/tracklist/SearchField'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { useFilteredTracks, useLibrary } from '@/store/library'
import type { QueueContext } from '@/data/types'
import { AddTracksButton } from '@/components/import/AddTracksButton'
import { tCount, useT } from '@/lib/i18n'

export function LibraryView() {
  const t = useT()
  const status = useLibrary((s) => s.status)
  const query = useLibrary((s) => s.query)
  const total = useLibrary((s) => s.tracks.length)
  const filtered = useFilteredTracks()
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
        <div className="-mt-8 pb-16">
          <AddTracksButton variant="full" />
        </div>
      </div>
    )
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
    <section className="pt-5">
      <SearchField />
      {content}
    </section>
  )
}