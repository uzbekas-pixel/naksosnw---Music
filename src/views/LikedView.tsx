import { EmptyState } from '@/components/tracklist/EmptyState'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { useLikedTracks } from '@/store/likes'
import { useLibrary } from '@/store/library'
import type { QueueContext } from '@/data/types'

const LIKED_CONTEXT: QueueContext = { type: 'liked' }

export function LikedView() {
  const status = useLibrary((s) => s.status)
  const tracks = useLikedTracks()

  if (status !== 'ready') {
    return (
      <section className="pt-5">
        <EmptyState title="Loading library…" />
      </section>
    )
  }

  if (tracks.length === 0) {
    return (
      <section className="pt-5">
        <EmptyState title="No liked tracks yet" body="Tap the heart on any track to save it here." />
      </section>
    )
  }

  return (
    <section className="pt-2">
      <TrackListHeader label={`${tracks.length} liked`} tracks={tracks} context={LIKED_CONTEXT} />
      <TrackList tracks={tracks} context={LIKED_CONTEXT} />
    </section>
  )
}