import { useEffect, useRef, type ChangeEvent } from 'react'
import { ChevronDownIcon, ListIcon } from '@/components/icons'
import { CameraIcon } from '@/components/icons-extra'
import { IconButton } from '../ui/IconButton'
import { useSwipe } from '@/hooks/useSwipe'
import { t as translate, useT } from '@/lib/i18n'
import { SMART_PLAYLIST_TITLE, isSmartPlaylistId } from '@/lib/smartPlaylists'
import { useLibrary } from '@/store/library'
import { useLocalTracks } from '@/store/localTracks'
import { usePlayer } from '@/store/player'
import type { Album, Playlist, QueueContext } from '@/data/types'
import { Artwork } from './Artwork'
import { LikeButton } from './LikeButton'
import { MeshAura } from './MeshAura'
import { PlayerToolRow } from './PlayerTools'
import { ProgressBar } from './ProgressBar'
import { TransportControls } from './TransportControls'

function contextLabel(
  ctx: QueueContext | null,
  albums: Record<string, Album>,
  playlists: Record<string, Playlist>,
): string {
  if (!ctx) return translate('nowPlaying.none')
  switch (ctx.type) {
    case 'library':
      return translate('nowPlaying.library')
    case 'liked':
      return translate('nowPlaying.liked')
    case 'search':
      return translate('nowPlaying.search', { query: ctx.query })
    case 'album':
      return translate('nowPlaying.album', { name: albums[ctx.id]?.title ?? translate('common.album') })
    case 'playlist':
      return translate('nowPlaying.playlist', { name: playlists[ctx.id]?.name ?? translate('common.playlist') })
    case 'smart':
      return translate('nowPlaying.smart', {
        name: isSmartPlaylistId(ctx.id) ? translate(SMART_PLAYLIST_TITLE[ctx.id]) : translate('common.playlist'),
      })
  }
}

export function NowPlayingModal({
  open,
  onClose,
  onOpenQueue,
  onOpenEq,
  onOpenQuality,
  onOpenSleep,
}: {
  open: boolean
  onClose: () => void
  onOpenQueue: () => void
  onOpenEq: () => void
  onOpenQuality: () => void
  onOpenSleep: () => void
}) {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const context = usePlayer((s) => s.context)
  const status = usePlayer((s) => s.status)
  const albums = useLibrary((s) => s.albumsById)
  const playlists = useLibrary((s) => s.playlistsById)
  const coverInput = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  // Gestures must not hijack button taps or a downward drag that is really scrolling the sheet.
  const canStartGesture = (target: EventTarget | null) =>
    (scrollRef.current?.scrollTop ?? 0) <= 0 &&
    !(
      target instanceof Element &&
      target.closest('button, a, input, [role="slider"], [role="menu"]')
    )

  // Swipe down anywhere on the sheet to minimize back to the mini-bar.
  const sheetSwipe = useSwipe({
    axis: 'vertical',
    threshold: 60,
    canStart: canStartGesture,
    onSwipe: (direction) => {
      if (direction === 'down') onClose()
    },
  })

  // Swipe the cover left/right to change tracks.
  const coverSwipe = useSwipe({
    canStart: canStartGesture,
    onSwipe: (direction) => {
      const player = usePlayer.getState()
      if (direction === 'left') player.next()
      else player.prev()
    },
  })

  const onPickCover = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null
    e.target.value = '' // allow re-picking the same file
    if (file && current) void useLocalTracks.getState().updateTrackMetadata(current.id, { coverBlob: file })
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!current) return null

  // Cover art (track or its album), used to seed the mesh aura's palette.
  const artworkSrc = current.artwork ?? (current.albumId ? albums[current.albumId]?.artwork : undefined)

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('nowPlaying.title')}
      inert={!open}
      className={`fixed inset-0 z-50 ${open ? '' : 'pointer-events-none'}`}
    >
      {/* Bottom sheet: rises from the bottom edge and slides back down when closed. */}
      <div
        onTouchStart={sheetSwipe.onTouchStart}
        onTouchEnd={sheetSwipe.onTouchEnd}
        className={`absolute inset-y-0 right-0 flex w-full touch-pan-y flex-col overflow-x-hidden bg-base transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        {/* Dynamic mesh aura: dominant colors from the cover, breathing with the audio. */}
        <div className="pointer-events-none absolute inset-0 -z-10">
          <MeshAura src={artworkSrc} active={open && status === 'playing'} />
        </div>

        <div className="shrink-0 pt-[env(safe-area-inset-top)]">
          <div className="flex h-14 items-center justify-between px-4">
            <IconButton label={t('action.close')} onClick={onClose}>
              <ChevronDownIcon size={24} />
            </IconButton>
            <p className="min-w-0 flex-1 truncate px-2 text-center font-mono text-[11px] uppercase tracking-[0.18em] text-dim">
              {contextLabel(context, albums, playlists)}
            </p>
            <IconButton label={t('queue.open')} onClick={onOpenQueue}>
              <ListIcon size={24} />
            </IconButton>
          </div>
        </div>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6">
          {/* Hero: fills the viewport on phones so the tools start just below the fold. */}
          <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col gap-8 py-4 md:min-h-0 md:flex-row md:items-center md:gap-14 md:py-10">
            <div
              onTouchStart={coverSwipe.onTouchStart}
              onTouchEnd={coverSwipe.onTouchEnd}
              className="relative mx-auto aspect-square w-full max-w-sm shrink-0 touch-pan-y md:mx-0 md:w-[min(24rem,40vw)]"
            >
              <div className="absolute inset-0">
                <Artwork track={current} className="h-full w-full" />
                <button
                  type="button"
                  aria-label={t('action.changeCover')}
                  onClick={() => coverInput.current?.click()}
                  className="absolute left-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-black/55 text-fg shadow-lg backdrop-blur-md transition-colors duration-200 ease-out hover:bg-black/75 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <CameraIcon size={16} />
                </button>
                <input ref={coverInput} type="file" accept="image/*" className="hidden" onChange={onPickCover} />
              </div>
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-6">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-2xl font-semibold text-fg">{current.title}</h2>
                  <p className="truncate text-dim">{current.artist}</p>
                </div>
                <LikeButton trackId={current.id} size="lg" />
              </div>

              <ProgressBar />

              <div className="flex justify-center">
                <TransportControls size="lg" />
              </div>
            </div>
          </div>

          {/* Audio tools: tucked below the fold, revealed by scrolling the sheet. */}
          <div className="mx-auto w-full max-w-4xl pb-[max(1rem,env(safe-area-inset-bottom))]">
            <PlayerToolRow onOpenEq={onOpenEq} onOpenQuality={onOpenQuality} onOpenSleep={onOpenSleep} />
          </div>
        </div>
      </div>
    </div>
  )
}
