import { useEffect, useRef, useState } from 'react'
import { ChevronDownIcon, ListIcon } from '@/components/icons'
import { IconButton } from '../ui/IconButton'
import { useSwipe } from '@/hooks/useSwipe'
import { t as translate, useT } from '@/lib/i18n'
import { SMART_PLAYLIST_TITLE, isSmartPlaylistId } from '@/lib/smartPlaylists'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import type { Album, Playlist, QueueContext } from '@/data/types'
import { Artwork } from './Artwork'
import { LikeButton } from './LikeButton'
import { LyricsView } from './LyricsView'
import { MeshAura } from './MeshAura'
import { PlayerToolRow } from './PlayerTools'
import { ProgressBar } from './ProgressBar'
import { TransportControls } from './TransportControls'
import { TrackMenu } from '@/components/tracklist/TrackMenu'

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
    case 'autoplay':
      return translate('nowPlaying.autoplay')
  }
}

export function NowPlayingModal({
  open,
  onClose,
  onOpenQueue,
  onOpenEq,
  onOpenQuality,
  onOpenSleep,
  onOpenSpeed,
}: {
  open: boolean
  onClose: () => void
  onOpenQueue: () => void
  onOpenEq: () => void
  onOpenQuality: () => void
  onOpenSleep: () => void
  onOpenSpeed: () => void
}) {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const context = usePlayer((s) => s.context)
  const status = usePlayer((s) => s.status)
  const albums = useLibrary((s) => s.albumsById)
  const playlists = useLibrary((s) => s.playlistsById)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [lyricsOpen, setLyricsOpen] = useState(false)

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
        className={`absolute inset-x-0 top-0 flex h-[100dvh] w-full touch-pan-y flex-col overflow-x-hidden bg-base transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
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

        <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-6">
          {/* Hero and tools are grouped and centred together, so on tall phones they sit in the
              middle of the sheet instead of stretching apart. The group scrolls when short. */}
          <div className="my-auto flex w-full shrink-0 flex-col">
            <div
              className={`mx-auto flex w-full flex-col gap-4 py-2 md:flex-row md:py-10 ${
                lyricsOpen ? 'md:max-w-5xl md:items-stretch md:gap-10' : 'md:max-w-4xl md:items-center md:gap-14'
              }`}
            >
              {/* Player column. On mobile it stacks; on desktop the cover sits beside the info. Opening
                  lyrics turns the desktop column vertical so the panel can take the right half. */}
              <div
                className={`flex min-w-0 flex-col gap-4 ${
                  lyricsOpen ? 'md:w-[min(24rem,40vw)] md:shrink-0' : 'md:flex-1 md:flex-row md:items-center md:gap-14'
                }`}
              >
                <div
                  onTouchStart={coverSwipe.onTouchStart}
                  onTouchEnd={coverSwipe.onTouchEnd}
                  className={`relative mx-auto aspect-square w-full max-w-[min(20rem,40dvh)] shrink-0 touch-pan-y md:mx-0 md:max-w-none ${
                    lyricsOpen ? 'md:w-full' : 'md:w-[min(24rem,40vw)]'
                  }`}
                >
                  <div
                    className={`absolute inset-0 transition-opacity duration-300 motion-reduce:transition-none ${
                      lyricsOpen ? 'max-md:pointer-events-none max-md:opacity-0' : 'opacity-100'
                    }`}
                  >
                    <Artwork track={current} className="h-full w-full" />
                  </div>
                  {/* Mobile: the lyrics take over the artwork's square, same rounded card shape. */}
                  {lyricsOpen && (
                    <div className="absolute inset-0 md:hidden">
                      <div className="hairline h-full w-full animate-fade overflow-hidden rounded-sm bg-raised">
                        <LyricsView key={current.id} track={current} />
                      </div>
                    </div>
                  )}
                </div>

                <div className={`flex min-w-0 flex-col gap-4 md:gap-5 ${lyricsOpen ? 'md:flex-none' : 'flex-1'}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="truncate text-2xl font-semibold text-fg">{current.title}</h2>
                      <p className="truncate text-dim">{current.artist}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <LikeButton trackId={current.id} size="lg" />
                      <TrackMenu track={current} triggerIcon="vertical" triggerSize="lg" />
                    </div>
                  </div>

                  <ProgressBar />

                  <div className="flex justify-center">
                    <TransportControls size="lg" />
                  </div>
                </div>
              </div>

              {/* Desktop: the lyrics panel unfolds to the right of the player. */}
              <div
                className={`hidden overflow-hidden transition-[max-width,opacity] duration-300 ease-out motion-reduce:transition-none md:flex md:min-w-0 md:flex-1 md:items-center ${
                  lyricsOpen ? 'md:max-w-[46rem] md:opacity-100' : 'md:max-w-0 md:opacity-0'
                }`}
              >
                {lyricsOpen && (
                  // Matches the player column's height but never grows taller than 70vh, so the panel
                  // stays proportionate on tall monitors; the list scrolls inside it.
                  <div className="hairline flex h-full max-h-[min(34rem,70vh)] w-full flex-col overflow-hidden rounded-sm bg-raised">
                    <LyricsView key={current.id} track={current} />
                  </div>
                )}
              </div>
            </div>

            {/* Audio tools sit just below the playback controls, with a steady gap and enough
                bottom padding to clear the home indicator on phones. */}
            <div className="mx-auto mt-8 w-full max-w-4xl pb-[max(1.5rem,env(safe-area-inset-bottom))] md:mt-10">
              <PlayerToolRow
                onOpenEq={onOpenEq}
                onOpenQuality={onOpenQuality}
                onOpenSleep={onOpenSleep}
                onOpenSpeed={onOpenSpeed}
                lyricsOpen={lyricsOpen}
                onToggleLyrics={() => setLyricsOpen((v) => !v)}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
