import { useDeferredValue, useMemo } from 'react'
import { EmptyState } from '@/components/tracklist/EmptyState'
import { SearchField } from '@/components/tracklist/SearchField'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { useFilteredTracks, useLibrary } from '@/store/library'
import type { QueueContext } from '@/data/types'
import { AddTracksButton } from '@/components/import/AddTracksButton'

export function LibraryView() {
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
    content = (
      <EmptyState title="Couldn’t load your library" body="Check that library.json exists and uses version 2." />
    )
  } else if (status !== 'ready') {
    content = <EmptyState title="Loading library…" />
  } else if (total === 0) {
    content = (
      <div>
        <EmptyState title="Your library is empty" body="Drop audio files anywhere, or import them from this device." />
        <div className="-mt-8 pb-16">
          <AddTracksButton variant="full" />
        </div>
      </div>
    )
  } else if (filtered.length === 0) {
    content = <EmptyState title="No matches" body={`Nothing found for “${trimmed}”.`} />
  } else {
    content = (
      <>
        <TrackListHeader
          label={trimmed ? `${filtered.length} of ${total}` : `${total} ${total === 1 ? 'track' : 'tracks'}`}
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