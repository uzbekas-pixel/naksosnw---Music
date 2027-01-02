import { useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { BackIcon, DownloadIcon } from '@/components/icons-extra'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { EmptyState, LibraryPending } from '@/components/tracklist/EmptyState'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import type { QueueContext } from '@/data/types'
import { tCount, useT } from '@/lib/i18n'
import { navigateBack } from '@/lib/nav'
import { useImportedTracks, useLibrary } from '@/store/library'

const IMPORTED_CONTEXT: QueueContext = { type: 'imported' }

/** Dedicated playlist for audio files imported on this device. */
export function ImportedView() {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const status = useLibrary((s) => s.status)
  const imported = useImportedTracks()
  const trackIds = useMemo(() => imported.map((track) => track.id), [imported])

  const goBack = () => navigateBack(navigate, location, '/albums')

  return (
    <section className="pt-5 pb-4">
      <button
        type="button"
        onClick={goBack}
        className="inline-flex items-center gap-2 rounded-md text-sm text-dim transition-colors duration-150 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none"
      >
        <BackIcon size={16} />
        {t('action.back')}
      </button>

      <div className="mt-5 flex flex-col gap-6 sm:flex-row sm:items-end">
        <div className="h-44 w-44 shrink-0 sm:h-52 sm:w-52">
          <PlaylistCover trackIds={trackIds} name="imported" className="h-full w-full" />
        </div>
        <div className="min-w-0">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-accent">{t('section.playlists')}</p>
          <h2 className="mt-1 break-words text-3xl font-semibold text-fg">{t('imported.title')}</h2>
          <p className="mt-1 text-sm text-dim">{t('imported.hint')}</p>
        </div>
      </div>

      <div className="mt-6">
        {status !== 'ready' && imported.length === 0 ? (
          <LibraryPending status={status} />
        ) : imported.length === 0 ? (
          <EmptyState
            icon={<DownloadIcon size={20} />}
            title={t('imported.empty.title')}
            body={t('imported.empty.body')}
            action={
              <button
                type="button"
                onClick={() => navigate('/search', { state: { highlightImport: true } })}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-accent px-5 text-sm font-medium text-on-accent transition-transform duration-150 hover:brightness-110 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
              >
                <DownloadIcon size={15} />
                {t('imported.empty.action')}
              </button>
            }
          />
        ) : (
          <>
            <TrackListHeader
              label={tCount('count.track', imported.length)}
              tracks={imported}
              context={IMPORTED_CONTEXT}
            />
            <TrackList tracks={imported} context={IMPORTED_CONTEXT} />
          </>
        )}
      </div>
    </section>
  )
}
