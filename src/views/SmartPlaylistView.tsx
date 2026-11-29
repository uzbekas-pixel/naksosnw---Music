import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { BackIcon } from '@/components/icons-extra'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { EmptyState } from '@/components/tracklist/EmptyState'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { tCount, useT } from '@/lib/i18n'
import {
  SMART_PLAYLIST_EMPTY,
  SMART_PLAYLIST_HINT,
  SMART_PLAYLIST_TITLE,
  isSmartPlaylistId,
  useSmartPlaylist,
  type SmartPlaylistId,
} from '@/lib/smartPlaylists'
import { useLibrary } from '@/store/library'
import { useSettings } from '@/store/settings'
import type { QueueContext } from '@/data/types'

/** Detail page for an auto-generated playlist. Its contents come straight from habits + likes. */
export function SmartPlaylistView() {
  const t = useT()
  const { id = '' } = useParams<{ id: string }>()
  const status = useLibrary((s) => s.status)
  const valid = isSmartPlaylistId(id)
  const smartId: SmartPlaylistId = valid ? id : 'top'
  const tracks = useSmartPlaylist(smartId)
  const accent = useSettings((s) => s.accent)
  const context = useMemo<QueueContext>(() => ({ type: 'smart', id: smartId }), [smartId])

  if (!valid) {
    return (
      <section className="pt-5">
        <EmptyState title={t('playlist.notFound')} body={t('playlist.notFound.body')} />
        <Link to="/albums" className="text-sm text-accent">
          {t('smart.back')}
        </Link>
      </section>
    )
  }

  return (
    <section className="pt-5">
      <Link to="/albums" className="inline-flex items-center gap-2 text-sm text-dim hover:text-fg">
        <BackIcon size={16} />
        {t('section.playlists')}
      </Link>

      <div className="mt-5 flex flex-col gap-6 sm:flex-row sm:items-end">
        <div className="h-44 w-44 shrink-0 sm:h-52 sm:w-52">
          <PlaylistCover
            trackIds={tracks.map((track) => track.id)}
            name={`smart:${smartId}`}
            accent={accent}
            className="h-full w-full"
          />
        </div>
        <div className="min-w-0">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-accent">{t('smart.auto')}</p>
          <h2 className="mt-1 break-words text-3xl font-semibold text-fg">{t(SMART_PLAYLIST_TITLE[smartId])}</h2>
          <p className="mt-1 text-sm text-dim">{t(SMART_PLAYLIST_HINT[smartId])}</p>
        </div>
      </div>

      <div className="mt-6">
        {status !== 'ready' ? (
          <EmptyState title={t('library.loading')} />
        ) : tracks.length === 0 ? (
          <EmptyState title={t(SMART_PLAYLIST_TITLE[smartId])} body={t(SMART_PLAYLIST_EMPTY[smartId])} />
        ) : (
          <>
            <TrackListHeader label={tCount('count.track', tracks.length)} tracks={tracks} context={context} />
            <TrackList tracks={tracks} context={context} />
          </>
        )}
      </div>
    </section>
  )
}
