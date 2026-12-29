import { Link } from 'react-router-dom'
import { HeartIcon } from '@/components/icons'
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
        <EmptyState
          icon={<HeartIcon size={20} />}
          title={t('liked.empty.title')}
          body={t('liked.empty.body')}
          action={
            <Link
              to="/"
              className="inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              {t('empty.explore')}
            </Link>
          }
        />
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