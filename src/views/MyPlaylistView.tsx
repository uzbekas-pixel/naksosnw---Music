import { useCallback, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { BackIcon, CameraIcon, PencilIcon, ResetIcon, TrashIcon } from '@/components/icons-extra'
import { PlayIcon, ShuffleIcon } from '@/components/icons'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { PlaylistNameForm } from '@/components/playlists/PlaylistNameForm'
import { EmptyState, LibraryPending } from '@/components/tracklist/EmptyState'
import { TrackList } from '@/components/tracklist/TrackList'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { t as translate, tCount, useT } from '@/lib/i18n'
import { navigateBack } from '@/lib/nav'
import { useDurations } from '@/store/durations'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useUserPlaylists } from '@/store/userPlaylists'
import type { QueueContext, Track } from '@/data/types'

function formatTotal(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60))
  if (minutes < 60) return translate('duration.min', { n: minutes })
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? translate('duration.hrMin', { h, m }) : translate('duration.hr', { n: h })
}

export function MyPlaylistView() {
  const t = useT()
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const status = useLibrary((s) => s.status)
  const tracksById = useLibrary((s) => s.tracksById)
  const playlist = useUserPlaylists((s) => s.playlists.find((p) => p.id === id))
  const measured = useDurations((s) => s.bySrc)
  const [renaming, setRenaming] = useState(false)
  const coverInput = useRef<HTMLInputElement>(null)
  const handleRemoveTrack = useCallback(
    (trackId: string) => useUserPlaylists.getState().removeTrack(id, trackId),
    [id],
  )
  const handleMoveTrack = useCallback(
    (trackId: string, direction: -1 | 1) => useUserPlaylists.getState().moveTrack(id, trackId, direction),
    [id],
  )

  const tracks = useMemo(
    () => (playlist?.trackIds ?? []).map((tid) => tracksById[tid]).filter((t): t is Track => Boolean(t)),
    [playlist, tracksById],
  )
  const context = useMemo<QueueContext>(() => ({ type: 'playlist', id }), [id])
  const totalSeconds = useMemo(() => {
    let sum = 0
    for (const t of tracks) {
      const d = measured[t.src] ?? t.duration
      if (!d) return 0 // unknown length somewhere: don't show a wrong total
      sum += d
    }
    return sum
  }, [tracks, measured])

  // A playlist this device never saved (deleted, or a stale link) is "not found"; an unfinished
  // library load is not, and gets a spinner so neither state flashes for a frame.
  if (!playlist) {
    if (status !== 'ready') {
      return (
        <section className="pt-5">
          <LibraryPending status={status} />
        </section>
      )
    }
    return (
      <section className="pt-5">
        <EmptyState title={t('playlist.notFound')} />
        <Link to="/my-playlists" className="text-sm text-accent">{t('playlist.backToPlaylists')}</Link>
      </section>
    )
  }

  const play = () => {
    usePlayer.setState({ shuffle: false }) // "Play" means in order
    usePlayer.getState().playQueue(tracks, 0, context)
  }

  const onPickCover = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null
    e.target.value = '' // allow re-picking the same file
    if (!file) return
    const resized = await resizeCoverImage(file, 600)
    if (!resized) return
    try {
      useUserPlaylists.getState().setArtwork(id, await blobToDataUrl(resized))
    } catch (err) {
      console.error('[playlist] could not save cover', err)
    }
  }

  const meta = [tCount('count.track', tracks.length), totalSeconds > 0 ? formatTotal(totalSeconds) : null]
    .filter(Boolean)
    .join(' · ')

  // Prefer the origin recorded in `location.state` (Home, the Albums tab, another view…); otherwise
  // step back one history entry. Falls back to the playlists index only when there is nothing to
  // return to — a cold start or a directly-opened URL.
  const goBack = () => navigateBack(navigate, location, '/my-playlists')

  return (
    <section className="pt-5">
      <button
        type="button"
        onClick={goBack}
        className="inline-flex items-center gap-2 text-sm text-dim hover:text-fg"
      >
        <BackIcon size={16} />
        {t('action.back')}
      </button>

      <div className="mt-5 flex flex-col gap-6 sm:flex-row sm:items-end">
        <div className="relative h-44 w-44 shrink-0 sm:h-52 sm:w-52">
          <PlaylistCover trackIds={playlist.trackIds} name={playlist.name} artwork={playlist.artwork} className="h-full w-full" />
          <button
            type="button"
            aria-label={t('action.changeCover')}
            onClick={() => coverInput.current?.click()}
            className="absolute left-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white shadow-lg backdrop-blur-md transition-colors duration-200 ease-out hover:bg-black/75 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <CameraIcon size={16} />
          </button>
          {playlist.artwork && (
            <button
              type="button"
              aria-label={t('editor.resetCover')}
              onClick={() => useUserPlaylists.getState().setArtwork(playlist.id, undefined)}
              className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white shadow-lg backdrop-blur-md transition-colors duration-200 ease-out hover:bg-black/75 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <ResetIcon size={15} />
            </button>
          )}
          <input ref={coverInput} type="file" accept="image/*" className="hidden" onChange={onPickCover} />
        </div>
        <div className="min-w-0">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{t('playlist.typeLabel')}</p>
          {renaming ? (
            <div className="mt-2 max-w-sm">
              <PlaylistNameForm
                initial={playlist.name}
                submitLabel={t('action.save')}
                onSubmit={(name) => {
                  useUserPlaylists.getState().rename(playlist.id, name)
                  setRenaming(false)
                }}
                onCancel={() => setRenaming(false)}
              />
            </div>
          ) : (
            <h2 className="mt-1 break-words text-3xl font-semibold text-fg">{playlist.name}</h2>
          )}
          <p className="tnum mt-1 font-mono text-xs text-dim">{meta}</p>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={play}
              className="inline-flex h-10 items-center gap-2 rounded-sm bg-accent px-4 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <PlayIcon size={16} />
              {t('action.play')}
            </button>
            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={() => usePlayer.getState().shufflePlay(tracks, context)}
              className="hairline inline-flex h-10 items-center gap-2 rounded-sm px-4 text-sm text-fg transition-colors hover:bg-raised-2 disabled:opacity-40"
            >
              <ShuffleIcon size={16} />
              {t('action.shuffle')}
            </button>
            <button
              type="button"
              aria-label={t('playlist.rename')}
              title={t('playlist.renameShort')}
              onClick={() => setRenaming(true)}
              className="hairline grid h-10 w-10 place-items-center rounded-sm text-dim transition-colors hover:text-fg"
            >
              <PencilIcon size={16} />
            </button>
            <button
              type="button"
              aria-label={t('playlist.delete')}
              title={t('playlist.deleteShort')}
              onClick={() => {
                if (window.confirm(t('playlist.deleteConfirm', { name: playlist.name }))) {
                  useUserPlaylists.getState().remove(playlist.id)
                  navigate('/my-playlists', { replace: true })
                }
              }}
              className="hairline grid h-10 w-10 place-items-center rounded-sm text-dim transition-colors hover:text-fg"
            >
              <TrashIcon size={16} />
            </button>
          </div>
        </div>
      </div>

      <div className="mt-6">
        {/* The playlist itself is stored locally, but its tracks come from the library: until that
            resolves the list would simply look empty, so hold the spinner instead. */}
        {status !== 'ready' ? (
          <LibraryPending status={status} />
        ) : tracks.length === 0 ? (
          <EmptyState title={t('playlist.empty.title')} body={t('playlist.empty.body')} />
        ) : (
          <TrackList
            tracks={tracks}
            context={context}
            playlistId={playlist.id}
            onRemoveTrack={handleRemoveTrack}
            onMoveTrack={handleMoveTrack}
          />
        )}
      </div>
    </section>
  )
}