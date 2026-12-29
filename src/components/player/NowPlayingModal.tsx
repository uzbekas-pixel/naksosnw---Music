import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  ChevronDownIcon,
  ListIcon,
  LyricsIcon,
  NextIcon,
  NoteIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
} from '@/components/icons'
import { ArtistLink } from '@/components/artist/ArtistLink'
import { IconButton } from '../ui/IconButton'
import { useSwipe } from '@/hooks/useSwipe'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useArtworkPalette } from '@/hooks/useArtworkPalette'
import { useT } from '@/lib/i18n'
import { getTrackNote, subscribeTrackNotes } from '@/services/trackNotes'
import { resolveArtwork } from '@/services/defaultCovers'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'
import { Artwork } from './Artwork'
import { LikeButton } from './LikeButton'
/** Subtle saved-note line under the title/artist; fades in on track switch (motion-reduce safe). */
function CurrentNote({ track }: { track: NonNullable<ReturnType<typeof usePlayer.getState>['current']> }) {
  const [, setTick] = useState(0)
  useEffect(() => subscribeTrackNotes(() => setTick((value) => value + 1)), [])
  const note = getTrackNote(track)
  if (!note) return null
  return (
    <p
      key={track.id}
      className="animate-fade mt-1.5 flex min-w-0 items-start gap-1.5 text-xs leading-snug text-dim motion-reduce:animate-none"
    >
      <NoteIcon size={13} className="mt-0.5 shrink-0 text-accent/80" />
      <span className="min-w-0 break-words">
        {note.text}
        {note.tag && <span className="ml-1.5 text-accent/90">#{note.tag}</span>}
      </span>
    </p>
  )
}

// The lyrics panel (parser, sync engine, share card) loads on demand, so it stays out of the
// initial bundle and is only fetched when the user opens lyrics.
const LyricsView = lazy(() => import('./LyricsView').then((m) => ({ default: m.LyricsView })))

function LyricsFallback() {
  return <div className="h-full w-full" aria-hidden="true" />
}
import { MeshAura } from './MeshAura'
import { PlayerCoverTools, PlayerToolRow } from './PlayerTools'
import { LyricsOffsetControl } from './LyricsOffsetControl'
import { ProgressBar } from './ProgressBar'
import { SourceBanner } from './SourceBanner'
import { TransportControls } from './TransportControls'
import { TrackMenu } from '@/components/tracklist/TrackMenu'
import { AmbientVideoBackdrop } from '@/components/player/AmbientVideoBackdrop'
// Mobile-only Track Wave sections load on demand, keeping the main entry chunk under its limit.
const MobileMiniCarousel = lazy(() =>
  import('./MobileTrackWave').then((m) => ({ default: m.MobileMiniCarousel })),
)
const TrackWaveArtists = lazy(() =>
  import('./MobileTrackWave').then((m) => ({ default: m.TrackWaveArtists })),
)
const TrackWaveButton = lazy(() =>
  import('./MobileTrackWave').then((m) => ({ default: m.TrackWaveButton })),
)
const TrackWaveSimilar = lazy(() =>
  import('./MobileTrackWave').then((m) => ({ default: m.TrackWaveSimilar })),
)
import { useAmbientVideoEnabled } from '@/hooks/useAmbientVideoSetting'
import { useTrackVideoSupport } from '@/hooks/useTrackMediaSupport'
import { MobilePlaylistQuickAdd } from './MobilePlaylistQuickAdd'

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
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open && current !== null, dialogRef)
  // Lives in the UI store so the "L" shortcut and the sheet's own button share one source of truth.
  const lyricsOpen = useUi((s) => s.lyricsOpen)
  const toggleLyrics = useUi((s) => s.toggleLyrics)
  const [videoEnabled] = useAmbientVideoEnabled()
  // Track Wave (poster artist cards, similar tracks, inline tools) is mobile-only. The media query
  // unmounts it on desktop so it is never rendered and its online lookups never run there.
  const [mobileView, setMobileView] = useState(() =>
    typeof window === 'undefined' ? true : !window.matchMedia('(min-width: 768px)').matches,
  )
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)')
    const onChange = () => setMobileView(!mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  // Verified clip for the current track; when absent the mobile tool bar switches to its clean
  // alternate pill layout instead of showing an empty video slot. Desktop never runs this lookup.
  const hasVideo = useTrackVideoSupport(current, mobileView && videoEnabled)
  // Video mode is tied to the track it was started on, so a track switch or a clip-less track
  // never leaves a stale video background on screen.
  const [videoModeFor, setVideoModeFor] = useState<string | null>(null)
  const videoMode = Boolean(current && hasVideo && videoEnabled && videoModeFor === current.id)
  const toggleVideoMode = () => {
    if (!current || !hasVideo || !videoEnabled) return
    setVideoModeFor((active) => (active === current.id ? null : current.id))
  }
  // Mobile lyrics mode keeps only a slim bottom bar; extra tools unfold on demand. Reset the
  // expanded state during render whenever the track or lyrics mode changes, so no effect fires.
  const [lyricsControlsExpanded, setLyricsControlsExpanded] = useState(false)
  // Track id for which the artwork overlay was opened by tap/click (touch has no hover). It closes
  // lazily on a track change because the flag is compared against the current track id.
  const [coverToolsFor, setCoverToolsFor] = useState<string | null>(null)
  const coverToolsOpen = current !== null && coverToolsFor === current.id
  // Desktop cover tools open only on hover-capable, fine-pointer devices. A touch device never
  // opens the overlay, so tapping the mobile artwork stays clean.
  const openCoverTools = () => {
    if (!current || typeof window === 'undefined') return
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return
    const trackId = current.id
    setCoverToolsFor((open) => (open === trackId ? null : trackId))
  }
  const lyricsDockKey = `${current?.id ?? ''}:${lyricsOpen}`
  const [prevLyricsDockKey, setPrevLyricsDockKey] = useState(lyricsDockKey)
  if (prevLyricsDockKey !== lyricsDockKey) {
    setPrevLyricsDockKey(lyricsDockKey)
    setLyricsControlsExpanded(false)
  }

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

  // Cover art (track or its album), used to seed the mesh aura and tint the player surfaces. A
  // generated cover is re-rendered in the live accent so the aura keeps the right colour.
  const artworkSrc = resolveArtwork(
    current?.artwork ?? (current?.albumId ? albums[current.albumId]?.artwork : undefined),
    accent,
  )
  const artSeed = current ? `${current.albumId ?? current.title}|${current.artist}` : 'monolith'
  const palette = useArtworkPalette(artworkSrc, artSeed, accent)

  if (!current) return null

  return (
    <div
      ref={dialogRef}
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
        style={{ '--art-a': palette[0], '--art-b': palette[2] } as CSSProperties}
        className={`backdrop-glass absolute inset-x-0 top-0 flex h-[100dvh] w-full touch-pan-y flex-col overflow-x-hidden bg-base text-fg transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        {/* Dynamic mesh aura: dominant colors from the cover, breathing with the audio. */}
        <div className="pointer-events-none absolute inset-0 -z-10">
          <MeshAura src={artworkSrc} seed={artSeed} active={open && status === 'playing'} />
        </div>
        {/* Subtle artwork-colour wash behind the top controls and title; text stays on the base
            surface so contrast is unchanged. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-56 opacity-60"
          style={{ background: 'radial-gradient(120% 100% at 50% 0%, var(--art-a), transparent 72%)' }}
        />

        {/* Ambient music video: full-sheet background at the lowest layer, mounted only while the
            Lyrics View is open and the toggle is on. Every foreground layer sits at z-10+. */}
        {open && videoEnabled && (lyricsOpen || (mobileView && videoMode)) && (
          <AmbientVideoBackdrop key={current.id} track={current} />
        )}

        <div className="relative z-10 shrink-0 pt-[env(safe-area-inset-top)]">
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
          className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-6"
        >
          {/* Hero and tools are grouped and centred together, so on tall phones they sit in the
              middle of the sheet instead of stretching apart. The group scrolls when short. When
              lyrics are open on mobile it instead stretches to fill the sheet, so the lyrics panel
              takes the whole space between the source banner and the controls. */}
          <div
            className={`flex w-full flex-col ${
              lyricsOpen
                ? 'max-md:min-h-0 max-md:flex-1 md:my-auto md:shrink-0'
                : 'my-auto shrink-0'
            }`}
          >
            <div
              className={`mx-auto flex w-full flex-col gap-4 py-2 md:flex-row md:items-center md:py-10 ${
                lyricsOpen ? 'max-md:min-h-0 max-md:flex-1 max-md:gap-0 max-md:py-0' : ''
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
                  lyricsOpen ? 'max-md:min-h-0 max-md:flex-1' : 'shrink-0'
                } ${
                  lyricsOpen
                    ? 'md:w-[min(23rem,38vw)] md:shrink-0 md:justify-center'
                    : 'md:flex-1'
                }`}
              >
                <div
                  className={`flex min-w-0 shrink-0 flex-col gap-4 ${
                    lyricsOpen ? 'max-md:hidden' : ''
                  } ${lyricsOpen ? '' : 'md:flex-row md:items-center md:gap-14'}`}
                >
                  <div
                    onTouchStart={coverSwipe.onTouchStart}
                    onTouchEnd={coverSwipe.onTouchEnd}
                    onClick={openCoverTools}
                    style={{ boxShadow: `0 25px 60px -26px ${palette[0]}, 0 12px 30px -18px ${palette[2]}` }}
                    className={`group relative mx-auto aspect-square w-full max-w-[min(20rem,40dvh)] shrink-0 touch-pan-y rounded-sm md:mx-0 md:max-w-none ${
                      lyricsOpen ? 'md:w-full' : 'md:w-[min(24rem,40vw)]'
                    }`}
                  >
                    <div className="absolute inset-0">
                      <Artwork track={current} className="h-full w-full" />
                    </div>
                    {/* Desktop only: hovering the cover barely dims and softly blurs it, then reveals
                        the video toggle, timing-offset control and secondary audio tools — the
                        artwork stays recognisable underneath. `hidden md:flex` keeps the overlay
                        off mobile completely, so a tap on the mobile artwork never pops it up. */}
                    <div
                      onClick={(event) => {
                        event.stopPropagation()
                        if (event.target === event.currentTarget) setCoverToolsFor(null)
                      }}
                      className={`absolute inset-0 hidden items-center justify-center rounded-sm bg-black/35 backdrop-blur-sm transition-opacity duration-300 ease-out motion-reduce:transition-none md:flex ${
                        coverToolsOpen
                          ? 'pointer-events-auto opacity-100'
                          : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100'
                      }`}
                    >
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
                      lyricsOpen ? 'max-md:hidden' : ''
                    } ${lyricsOpen ? 'md:flex-none' : 'flex-1'}`}
                  >
                    <div className="flex shrink-0 items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="truncate text-2xl font-semibold text-fg">{current.title}</h2>
                        <ArtistLink artist={current.artist} />
                        <CurrentNote track={current} />
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {/* Desktop: only the lyrics toggle stays next to the title. The video toggle
                            and timing offset live in the artwork hover overlay. */}
                        <div className="hidden items-center gap-1 md:flex">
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

                    <div className="shrink-0">
                      <ProgressBar />
                    </div>

                    <div className="flex shrink-0 justify-center">
                      <TransportControls size="lg" />
                    </div>
                  </div>
                </div>

                {/* Mobile only: track wave, poster artist cards, similar tracks and inline tools.
                    Desktop keeps its own structure and tools in the cover hover overlay. The
                    sections stay mounted while lyrics are open and are only hidden with CSS, so
                    closing lyrics restores the exact previous view at once without a remount
                    spike, layout thrash or hanging transition. */}
                {/* 1. Top control bar: video action when the track has a clip, otherwise the clean
                    alternate pill bar. */}
                {mobileView && (
                  <div className={lyricsOpen ? 'hidden' : 'mt-4 shrink-0 md:hidden'}>
                    <PlayerToolRow
                      onOpenEq={onOpenEq}
                      onOpenQuality={onOpenQuality}
                      onOpenSleep={onOpenSleep}
                      onOpenSpeed={onOpenSpeed}
                      lyricsOpen={lyricsOpen}
                      onToggleLyrics={toggleLyrics}
                      hasVideo={hasVideo}
                      videoMode={videoMode}
                      onToggleVideo={toggleVideoMode}
                      section="primary"
                    />
                  </div>
                )}

                {/* 1b. Quick-add card for the active (or newest) user playlist. */}
                {mobileView && (
                  <div className={lyricsOpen ? 'hidden' : 'mt-3 min-w-0 shrink-0 md:hidden'}>
                    <MobilePlaylistQuickAdd />
                  </div>
                )}

                {/* 2. Track Wave banner button. */}
                {mobileView && (
                  <div className={lyricsOpen ? 'hidden' : 'mt-3 min-w-0 shrink-0 md:hidden'}>
                    <Suspense fallback={null}>
                      <TrackWaveButton />
                    </Suspense>
                  </div>
                )}

                {/* 3. Artist cards: a snap carousel with one large card per credited artist. */}
                {mobileView && (
                  <div className={lyricsOpen ? 'hidden' : 'mt-5 min-w-0 shrink-0 md:hidden'}>
                    <Suspense fallback={null}>
                      <TrackWaveArtists track={current} />
                    </Suspense>
                  </div>
                )}

                {/* Similar tracks (local + online rhythm/vibe matches) below the artists. */}
                {mobileView && (
                  <div className={lyricsOpen ? 'hidden' : 'mt-5 min-w-0 shrink-0 md:hidden'}>
                    <Suspense fallback={null}>
                      <TrackWaveSimilar track={current} />
                    </Suspense>
                  </div>
                )}

                {/* Mobile: the lyrics get their own bounded full-height panel instead of resizing
                    the cover container, so opening them never enlarges the artwork. The panel spans
                    the sheet width via negative margins, keeping the scroller padding stable.
                    Closing unmounts it in the same render: no exit animation state, no timer and
                    no heavy will-change layer, so the previous player view returns immediately. */}
                {lyricsOpen && (
                  <div className="relative -mx-6 min-h-0 flex-1 overflow-hidden md:hidden">
                    <div className="h-full w-full animate-lyrics-panel motion-reduce:animate-none">
                      <Suspense fallback={<LyricsFallback />}>
                        <LyricsView
                          key={current.id}
                          track={current}
                          onSurfaceTap={() => setLyricsControlsExpanded((v) => !v)}
                        />
                      </Suspense>
                    </div>
                  </div>
                )}

                {/* Mobile only: sound quality and sleep timer. */}
                {mobileView && (
                  <div className={lyricsOpen ? 'hidden' : 'mt-4 shrink-0 md:hidden'}>
                    <PlayerToolRow
                      onOpenEq={onOpenEq}
                      onOpenQuality={onOpenQuality}
                      onOpenSleep={onOpenSleep}
                      onOpenSpeed={onOpenSpeed}
                      lyricsOpen={lyricsOpen}
                      onToggleLyrics={toggleLyrics}
                      hasVideo={hasVideo}
                      videoMode={videoMode}
                      onToggleVideo={toggleVideoMode}
                      section="secondary"
                    />
                  </div>
                )}

                {/* Mobile only: horizontal mini-player carousel right after the two utility icons. */}
                {mobileView && (
                  <div
                    className={
                      lyricsOpen
                        ? 'hidden'
                        : 'mt-3 min-w-0 shrink-0 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:hidden'
                    }
                  >
                    <Suspense fallback={null}>
                      <MobileMiniCarousel />
                    </Suspense>
                  </div>
                )}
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
                    <Suspense fallback={<LyricsFallback />}>
                      <LyricsView key={current.id} track={current} />
                    </Suspense>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Mobile lyrics mode: a slim dock keeps title, seek, prev/play/next and exit within
            reach while leaving the lyric scroller most of the screen. Extra tools unfold in a
            smooth grid-row transition above the compact bar instead of stacking in the flow. */}
        {lyricsOpen && (
          <div className="relative z-10 shrink-0 px-3 pb-[max(0.65rem,env(safe-area-inset-bottom))] pt-1 md:hidden">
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
                      hasVideo={hasVideo}
                      videoMode={videoMode}
                      onToggleVideo={toggleVideoMode}
                    />
                    <LyricsOffsetControl className="px-2 pb-2" />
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
