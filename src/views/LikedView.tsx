import { useState } from 'react'
import { Link } from 'react-router-dom'
import { HeartIcon } from '@/components/icons'
import { ArtistAvatar } from '@/components/artist/ArtistAvatar'
import { ArtistLikeButton } from '@/components/artist/ArtistLikeButton'
import { EmptyState, LibraryPending } from '@/components/tracklist/EmptyState'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { artistHref } from '@/lib/artists'
import { useT } from '@/lib/i18n'
import { useLikedArtists } from '@/store/artistLikes'
import { useLikedTracks } from '@/store/likes'
import { useLibrary } from '@/store/library'
import type { QueueContext } from '@/data/types'

const LIKED_CONTEXT: QueueContext = { type: 'liked' }
type LikedTab = 'tracks' | 'artists'

const ACTION_CLASS =
  'inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80'

/** Liked/favorites page with separate Tracks and Artists sections. */
export function LikedView() {
  const t = useT()
  const status = useLibrary((s) => s.status)
  const tracks = useLikedTracks()
  const artists = useLikedArtists()
  const [tab, setTab] = useState<LikedTab>('tracks')

  if (status !== 'ready') {
    return (
      <section className="pt-5">
        <LibraryPending status={status} />
      </section>
    )
  }

  const tabs: { id: LikedTab; label: string; count: number }[] = [
    { id: 'tracks', label: t('liked.tab.tracks'), count: tracks.length },
    { id: 'artists', label: t('liked.tab.artists'), count: artists.length },
  ]

  return (
    <section className="min-w-0 pt-2">
      <div
        role="tablist"
        aria-label={t('liked.tabs.label')}
        className="hairline mb-4 inline-flex max-w-full rounded-full bg-raised/55 p-1"
      >
        {tabs.map((item) => {
          const active = tab === item.id
          return (
            <button
              key={item.id}
              id={`liked-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`liked-panel-${item.id}`}
              onClick={() => setTab(item.id)}
              className={`inline-flex h-9 min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-4 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none ${
                active ? 'bg-accent text-on-accent' : 'text-dim hover:text-fg'
              }`}
            >
              <span className="truncate">{item.label}</span>
              <span
                className={`tnum rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                  active ? 'bg-black/15 text-on-accent' : 'bg-fg/[0.06] text-dim'
                }`}
              >
                {item.count}
              </span>
            </button>
          )
        })}
      </div>

      {tab === 'tracks' && (
        <div role="tabpanel" id="liked-panel-tracks" aria-labelledby="liked-tab-tracks" className="min-w-0">
          {tracks.length === 0 ? (
            <EmptyState
              icon={<HeartIcon size={20} />}
              title={t('liked.empty.title')}
              body={t('liked.empty.body')}
              action={
                <Link to="/" className={ACTION_CLASS}>
                  {t('empty.explore')}
                </Link>
              }
            />
          ) : (
            <>
              <TrackListHeader label={t('count.liked', { n: tracks.length })} tracks={tracks} context={LIKED_CONTEXT} />
              <TrackList tracks={tracks} context={LIKED_CONTEXT} />
            </>
          )}
        </div>
      )}

      {tab === 'artists' && (
        <div role="tabpanel" id="liked-panel-artists" aria-labelledby="liked-tab-artists" className="min-w-0">
          {artists.length === 0 ? (
            <EmptyState
              icon={<HeartIcon size={20} />}
              title={t('liked.empty.artists.title')}
              body={t('liked.empty.artists.body')}
              action={
                <Link to="/search" className={ACTION_CLASS}>
                  {t('empty.exploreArtists')}
                </Link>
              }
            />
          ) : (
            <ul className="grid min-w-0 gap-2 sm:grid-cols-2">
              {artists.map((artist) => (
                <li
                  key={artist.name}
                  className="hairline flex min-w-0 items-center gap-2 rounded-xl bg-raised/45 p-2.5 transition-colors hover:bg-raised-2/70"
                >
                  <Link
                    to={artistHref(artist.name)}
                    className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                  >
                    <ArtistAvatar name={artist.name} className="h-12 w-12 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-fg transition-colors group-hover:text-accent">
                        {artist.name}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-dim">{t('artist.label')}</span>
                    </span>
                  </Link>
                  <ArtistLikeButton name={artist.name} compact tone="surface" size={14} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
