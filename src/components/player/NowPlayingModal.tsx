import { useEffect, useRef, useState } from 'react'
import {
  ChevronDownIcon,
  ListIcon,
  LyricsIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
} from '@/components/icons'
import { ArtistLink } from '@/components/artist/ArtistLink'
import { IconButton } from '../ui/IconButton'
import { useSwipe } from '@/hooks/useSwipe'
import { useT } from '@/lib/i18n'
import { resolveArtwork } from '@/services/defaultCovers'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'
import { Artwork } from './Artwork'
import { LikeButton } from './LikeButton'
import { LyricsView } from './LyricsView'
import { MeshAura } from './MeshAura'
import { PlayerCoverTools, PlayerToolRow } from './PlayerTools'
import { ProgressBar } from './ProgressBar'
import { SourceBanner } from './SourceBanner'
import { TransportControls } from './TransportControls'
import { TrackMenu } from '@/components/tracklist/TrackMenu'

const LYRICS_PANEL_TRANSITION_MS = 220

function DockPlayButton() {
  const t = useT()
  const status = usePlayer((s) => s.status)
  const loading = usePlayer((s) => s.loading)
  const togglePlay = usePlayer((s) => s.togglePlay)
  const playing = status === 'playing'
  return (
    <button
      type="button"
      onClick={togglePlay}
      aria-label={loading ? t('player.buffering') : playing ? t('action.pause') : t('action.play')}
      aria-busy={loading || undefined}
      className="grid h-9 w-9 shrink-0 touch-manipulation place-items-center rounded-full bg-fg text-[var(--color-base)] shadow-[0_4px_14px_rgba(0,0,0,0.35)] transition-transform duration-100 hover:brightness-110 active:scale-95"
    >
      <span className={playing && loading ? 'animate-pulse' : ''}>
        {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
      </span>
    </button>
  )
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
  const status = usePlayer((s) => s.status)
  const albums = useLibrary((s) => s.albumsById)
  const accent = useSettings((s) => s.accent)
  const scrollRef = useRef<HTMLDivElement>(null)
  // Lives in the UI store so the "L" shortcut and the sheet's own button share one source of truth.
  const lyricsOpen = useUi((s) => s.lyricsOpen)
  const toggleLyrics = useUi((s) => s.toggleLyrics)
  // Mobile lyrics mode keeps only a slim bottom bar; extra tools unfold on demand. Reset the
  // expanded state during render whenever the track or lyrics mode changes, so no effect fires.
  const [lyricsControlsExpanded, setLyricsControlsExpanded] = useState(false)
  const lyricsDockKey = `${current?.id ?? ''}:${lyricsOpen}`
  const [prevLyricsDockKey, setPrevLyricsDockKey] = useState(lyricsDockKey)
  if (prevLyricsDockKey !== lyricsDockKey) {
    setPrevLyricsDockKey(lyricsDockKey)
    setLyricsControlsExpanded(false)
  }

  // Keep the mobile lyrics layout mounted while its close animation runs. The cover stays hidden
  // until the panel has finished leaving, so closing never resizes or enlarges the artwork.
  const [lyricsPanelMounted, setLyricsPanelMounted] = useState(lyricsOpen)
  const [lyricsClosing, setLyricsClosing] = useState(false)
  const [prevLyricsOpen, setPrevLyricsOpen] = useState(lyricsOpen)
  if (prevLyricsOpen !== lyricsOpen) {
    setPrevLyricsOpen(lyricsOpen)
    if (lyricsOpen) {
      setLyricsPanelMounted(true)
      setLyricsClosing(false)
    } else if (lyricsPanelMounted) {
      setLyricsClosing(true)
    }
  }
  useEffect(() => {
    if (!lyricsClosing) return
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timer = window.setTimeout(
      () => {
        setLyricsClosing(false)
        setLyricsPanelMounted(false)
      },
      reduceMotion ? 0 : LYRICS_PANEL_TRANSITION_MS,
    )
    return () => window.clearTimeout(timer)
  }, [lyricsClosing])

  // Gestures must not hijack button taps or a downward drag that is really scrolling the sheet.
  const canStartGesture = (target: EventTarget | null) =>
    (scrollRef.current?.scrollTop ?? 0) <= 0 &&
    !(
      target instanceof Element &&
      target.closest('button, a, input, textarea, [role="slider"], [role="menu"]')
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
      if (e.key !== 'Escape') return
      // Escape unwinds one layer at a time: the lyrics panel first, then the sheet itself.
      if (useUi.getState().lyricsOpen) useUi.getState().closeLyrics()
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!current) return null

  // Cover art (track or its album), used to seed the mesh aura's palette. A generated cover is
  // re-rendered in the live accent so the aura never keeps the colour it was stored with.
  const artworkSrc = resolveArtwork(
    current.artwork ?? (current.albumId ? albums[current.albumId]?.artwork : undefined),
    accent,
  )

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('nowPlaying.title')}
      inert={!open}
      className={`fixed inset-0 z-50 overflow-hidden ${open ? '' : 'pointer-events-none'}`}
    >
      {/* Bottom sheet: rises from the bottom edge and slides back down when closed. */}
      <div
        onTouchStart={sheetSwipe.onTouchStart}
        onTouchEnd={sheetSwipe.onTouchEnd}
        className={`backdrop-glass absolute inset-x-0 top-0 flex h-[100dvh] w-full touch-pan-y flex-col overflow-x-hidden bg-base text-fg transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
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
            <div className="flex min-w-0 flex-1 items-center justify-center px-2">
              <SourceBanner />
            </div>
            <IconButton label={t('queue.open')} onClick={onOpenQueue}>
              <ListIcon size={24} />
            </IconButton>
          </div>
        </div>

        <div
          ref={scrollRef}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-6"
        >
          {/* Hero and tools are grouped and centred together, so on tall phones they sit in the
              middle of the sheet instead of stretching apart. The group scrolls when short. When
              lyrics are open on mobile it instead stretches to fill the sheet, so the lyrics panel
              takes the whole space between the source banner and the controls. */}
          <div
            className={`flex w-full flex-col ${
              lyricsPanelMounted
                ? 'max-md:min-h-0 max-md:flex-1 md:my-auto md:shrink-0'
                : 'my-auto shrink-0'
            }`}
          >
            <div
              className={`mx-auto flex w-full flex-col gap-4 py-2 md:flex-row md:items-center md:py-10 ${
                lyricsPanelMounted ? 'max-md:min-h-0 max-md:flex-1 max-md:gap-0 max-md:py-0' : ''
              } ${
                lyricsOpen
                  ? 'md:max-w-7xl md:justify-center md:gap-10 xl:gap-12'
                  : 'md:max-w-4xl md:gap-14'
              }`}
            >
              {/* Player card. On mobile it stacks; on desktop the cover sits beside the info. Opening
                  lyrics turns the desktop column vertical so the panel can take the right half. The
                  secondary tools no longer sit below this column — on desktop they live in the cover's
                  hover overlay, so nothing is clipped at the bottom of the viewport. */}
              <div
                className={`flex min-w-0 flex-col ${
                  lyricsPanelMounted ? 'max-md:min-h-0 max-md:flex-1' : ''
                } ${
                  lyricsOpen
                    ? 'md:w-[min(23rem,38vw)] md:shrink-0 md:justify-center'
                    : 'md:flex-1'
                }`}
              >
                <div
                  className={`flex min-w-0 flex-col gap-4 ${
                    lyricsPanelMounted ? 'max-md:hidden' : ''
                  } ${lyricsOpen ? '' : 'md:flex-row md:items-center md:gap-14'}`}
                >
                  <div
                    onTouchStart={coverSwipe.onTouchStart}
                    onTouchEnd={coverSwipe.onTouchEnd}
                    className={`group relative mx-auto aspect-square w-full max-w-[min(20rem,40dvh)] shrink-0 touch-pan-y md:mx-0 md:max-w-none ${
                      lyricsOpen ? 'md:w-full' : 'md:w-[min(24rem,40vw)]'
                    }`}
                  >
                    <div className="absolute inset-0">
                      <Artwork track={current} className="h-full w-full" />
                    </div>
                    {/* Desktop: hovering the cover barely dims and softly blurs it, then reveals the
                        secondary audio tools — the artwork stays clearly recognisable underneath.
                        Focus within opens it too, so the tools stay reachable by keyboard. */}
                    <div className="absolute inset-0 hidden items-center justify-center rounded-sm bg-black/35 opacity-0 backdrop-blur-sm transition-opacity duration-300 ease-out group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none md:flex">
                      <PlayerCoverTools
                        onOpenEq={onOpenEq}
                        onOpenQuality={onOpenQuality}
                        onOpenSleep={onOpenSleep}
                        onOpenSpeed={onOpenSpeed}
                      />
                    </div>
                  </div>

                  <div
                    className={`flex min-w-0 flex-col gap-4 md:gap-5 ${
                      lyricsPanelMounted ? 'max-md:hidden' : ''
                    } ${lyricsOpen ? 'md:flex-none' : 'flex-1'}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="truncate text-2xl font-semibold text-fg">{current.title}</h2>
                        <ArtistLink artist={current.artist} />
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {/* Desktop: the lyrics toggle stays visible next to the title, so it never
                            depends on hovering the cover. Mobile keeps it in the bottom tool bar. */}
                        <div className="hidden md:block">
                          <IconButton
                            label={t('lyrics.toggle')}
                            active={lyricsOpen}
                            aria-pressed={lyricsOpen}
                            onClick={toggleLyrics}
                          >
                            <LyricsIcon size={20} />
                          </IconButton>
                        </div>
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

                {/* Mobile: the lyrics get their own bounded full-height panel instead of resizing
                    the cover container, so opening them never enlarges the artwork. The panel spans
                    the sheet width via negative margins, keeping the scroller padding stable. */}
                {lyricsPanelMounted && (
                  <div className="relative -mx-6 min-h-0 flex-1 overflow-hidden md:hidden">
                    <div
                      className={`h-full w-full [will-change:transform,opacity] motion-reduce:animate-none ${
                        lyricsClosing ? 'animate-lyrics-panel-out' : 'animate-lyrics-panel'
                      }`}
                    >
                      <LyricsView
                        key={current.id}
                        track={current}
                        onSurfaceTap={() => setLyricsControlsExpanded((v) => !v)}
                      />
                    </div>
                  </div>
                )}

                {/* Mobile only: the 2-row tool bar stays under the playback controls, with enough
                    padding to clear the home indicator. On desktop these tools move into the cover's
                    hover overlay, so the sheet no longer overflows a standard laptop screen. */}
                <div
                  className={
                    lyricsPanelMounted
                      ? 'hidden'
                      : 'mt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:hidden'
                  }
                >
                  <PlayerToolRow
                    onOpenEq={onOpenEq}
                    onOpenQuality={onOpenQuality}
                    onOpenSleep={onOpenSleep}
                    onOpenSpeed={onOpenSpeed}
                    lyricsOpen={lyricsOpen}
                    onToggleLyrics={toggleLyrics}
                  />
                </div>
              </div>

              {/* Desktop: the lyrics panel unfolds to the right of the player. It takes a fixed
                  height (the same box the left column centres within) so both sides share one vertical
                  axis instead of the panel drifting or sagging. Borderless and unfilled, so it reads
                  as part of the sheet. */}
              <div
                className={`hidden overflow-hidden transition-[max-width,opacity] duration-300 ease-out motion-reduce:transition-none md:flex md:min-w-0 md:flex-1 md:flex-col md:justify-center ${
                  lyricsOpen ? 'md:max-w-3xl md:opacity-100' : 'md:max-w-0 md:opacity-0'
                }`}
              >
                {lyricsOpen && (
                  <div className="flex h-[min(42rem,80vh)] w-full flex-col overflow-hidden">
                    <LyricsView key={current.id} track={current} />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Mobile lyrics mode: a slim dock keeps title, seek, prev/play/next and exit within
            reach while leaving the lyric scroller most of the screen. Extra tools unfold in a
            smooth grid-row transition above the compact bar instead of stacking in the flow. */}
        {lyricsPanelMounted && (
          <div
            inert={!lyricsOpen}
            className="shrink-0 px-3 pb-[max(0.65rem,env(safe-area-inset-bottom))] pt-1 md:hidden"
          >
            <div className="backdrop-glass overflow-hidden rounded-[1.5rem] border border-white/10 bg-base/85 shadow-[0_16px_44px_rgba(0,0,0,0.45)]">
              <div
                id="lyrics-mobile-extra-controls"
                className={`grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${
                  lyricsControlsExpanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                }`}
              >
                <div
                  className="min-h-0 overflow-hidden"
                  inert={!lyricsControlsExpanded}
                  aria-hidden={!lyricsControlsExpanded}
                >
                  <div className="border-b border-white/[0.06] px-1 pb-0.5 pt-1">
                    <PlayerToolRow
                      onOpenEq={onOpenEq}
                      onOpenQuality={onOpenQuality}
                      onOpenSleep={onOpenSleep}
                      onOpenSpeed={onOpenSpeed}
                      lyricsOpen={lyricsOpen}
                      onToggleLyrics={toggleLyrics}
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 px-3 pt-1.5">
                <Artwork track={current} className="h-9 w-9 shrink-0" />
                <div className="min-w-0 flex-1 pl-1">
                  <p className="truncate text-xs font-semibold leading-tight text-fg">
                    {current.title}
                  </p>
                  <p className="truncate text-[11px] leading-tight text-dim">{current.artist}</p>
                </div>
                <LikeButton trackId={current.id} size="sm" />
                <IconButton
                  size="sm"
                  label={t(
                    lyricsControlsExpanded ? 'lyrics.controls.hide' : 'lyrics.controls.show',
                  )}
                  aria-expanded={lyricsControlsExpanded}
                  aria-controls="lyrics-mobile-extra-controls"
                  active={lyricsControlsExpanded}
                  onClick={() => setLyricsControlsExpanded((v) => !v)}
                >
                  <ChevronDownIcon
                    size={18}
                    className={`transition-transform duration-200 motion-reduce:transition-none ${
                      lyricsControlsExpanded ? 'rotate-180' : ''
                    }`}
                  />
                </IconButton>
                <IconButton
                  size="sm"
                  label={t('lyrics.exit')}
                  active
                  aria-pressed={lyricsOpen}
                  onClick={toggleLyrics}
                >
                  <LyricsIcon size={18} />
                </IconButton>
              </div>

              <div className="flex items-center gap-2 px-3.5 pb-2 pt-0.5">
                <div className="min-w-0 flex-1">
                  <ProgressBar compact showTimes={false} />
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <IconButton
                    size="md"
                    label={t('action.previous')}
                    onClick={() => usePlayer.getState().prev()}
                  >
                    <PrevIcon size={20} />
                  </IconButton>
                  <DockPlayButton />
                  <IconButton
                    size="md"
                    label={t('action.next')}
                    onClick={() => usePlayer.getState().next()}
                  >
                    <NextIcon size={20} />
                  </IconButton>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
