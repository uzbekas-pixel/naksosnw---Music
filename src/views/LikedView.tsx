import { EmptyState, LibraryPending } from '@/components/tracklist/EmptyState'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { useLikedTracks } from '@/store/likes'
import { useLibrary } from '@/store/library'
import type { QueueContext } from '@/data/types'
import { useT } from '@/lib/i18n'

const LIKED_CONTEXT: QueueContext = { type: 'liked' }

export function LikedView() {
  const t = useT()
  const status = useLibrary((s) => s.status)
  const tracks = useLikedTracks()

  if (status !== 'ready') {
    return (
      <section className="pt-5">
        <LibraryPending status={status} />
      </section>
    )
  }

  if (tracks.length === 0) {
    return (
      <section className="pt-5">
        <EmptyState title={t('liked.empty.title')} body={t('liked.empty.body')} />
      </section>
    )
  }

  return (
    <section className="pt-2">
      <TrackListHeader label={t('count.liked', { n: tracks.length })} tracks={tracks} context={LIKED_CONTEXT} />
      <TrackList tracks={tracks} context={LIKED_CONTEXT} />
    </section>
  )
}