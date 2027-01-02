import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  ChevronDownIcon,
  CollapseIcon,
  ExpandIcon,
  ListIcon,
  LyricsIcon,
  NoteIcon,
  PauseIcon,
  PlayIcon,
} from '@/components/icons'
import { ArtistLink } from '@/components/artist/ArtistLink'
import { IconButton } from '../ui/IconButton'
import { useSwipe } from '@/hooks/useSwipe'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useArtworkPalette } from '@/hooks/useArtworkPalette'
import { useT } from '@/lib/i18n'
import { getTrackNote, subscribeTrackNotes } from '@/services/trackNotes'
import { resolveArtwork } from '@/services/defaultCovers'
import { isShortTrack } from '@/services/shortTracks'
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
import { VideoIcon } from '@/components/icons-extra'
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
  const hubAudio = usePlayer((s) => s.context?.type === 'hub')
  // Short / 30-second preview tracks and Hub audio have no usable lyrics: mobile shows a dimmed,
  // disabled lyrics pill while desktop hides the lyrics control entirely.
  const shortOrPreview = current !== null && isShortTrack(current)
  const lyricsUnavailable = hubAudio || shortOrPreview
  const status = usePlayer((s) => s.status)
  const albums = useLibrary((s) => s.albumsById)
  const accent = useSettings((s) => s.accent)
  const scrollRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open && current !== null, dialogRef)
  // Lives in the UI store so the "L" shortcut and the sheet's own button share one source of truth.
  // Hub audio (cartoons, audiobooks, podcasts) has no lyrics: it is treated as closed so no lyrics
  // icon, panel, dock or extra gap appears while a Hub track is current.
  const lyricsOpenState = useUi((s) => s.lyricsOpen)
  const lyricsOpen = lyricsOpenState && !lyricsUnavailable
  const toggleLyrics = useUi((s) => s.toggleLyrics)
  const [videoEnabled, setVideoEnabled] = useAmbientVideoEnabled()
  // Track Wave (poster artist cards, similar tracks, inline tools) is mobile-only. The media query
  // unmounts it on desktop so it is never rendered and its online lookups never run there.
  const [mobileView, setMobileView] = useState(() =>
    typeof window === 'undefined' ? true : !window.matchMedia('(min-width: 768px)').matches,
  )
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)')
    const onChange = () => setMobileView(!mq.matches)
    // Sync once on mount, then react to both media-query changes and plain window resizes so the
    // layout can never keep a stale mobile/desktop flag after the viewport changes.
    onChange()
    mq.addEventListener('change', onChange)
    window.addEventListener('resize', onChange)
    window.addEventListener('orientationchange', onChange)
    return () => {
      mq.removeEventListener('change', onChange)
      window.removeEventListener('resize', onChange)
      window.removeEventListener('orientationchange', onChange)
    }
  }, [])
  // Verified clip for the current track, independent of the saved ambient-video preference: the
  // video button appears only when a real clip exists, and clicking it can turn the preference on.
  const hasVideo = useTrackVideoSupport(current, true)
  // Video mode is tied to the track it was started on, so a track switch or a clip-less track
  // never leaves a stale video background on screen.
  const [videoModeFor, setVideoModeFor] = useState<string | null>(null)
  const videoTrackId = current?.id ?? ''
  const [prevVideoState, setPrevVideoState] = useState({ trackId: videoTrackId, hasVideo })
  if (prevVideoState.trackId !== videoTrackId || prevVideoState.hasVideo !== hasVideo) {
    setPrevVideoState({ trackId: videoTrackId, hasVideo })
    if (videoModeFor !== null) setVideoModeFor(null)
  }
  const videoMode = Boolean(current && hasVideo && videoEnabled && videoModeFor === current.id)
  const [videoNotice, setVideoNotice] = useState(false)
  const [prevVideoNoticeTrack, setPrevVideoNoticeTrack] = useState(videoTrackId)
  if (prevVideoNoticeTrack !== videoTrackId) {
    setPrevVideoNoticeTrack(videoTrackId)
    setVideoNotice(false)
  }
  const handleVideoUnavailable = (trackId: string) => {
    setVideoModeFor((active) => (active === trackId ? null : active))
    setVideoNotice(true)
  }
  const toggleVideoMode = () => {
    if (!current || !hasVideo) return
    if (videoModeFor === current.id) {
      setVideoModeFor(null)
      setVideoNotice(false)
      return
    }
    if (!videoEnabled) setVideoEnabled(true)
    setVideoNotice(false)
    setVideoModeFor(current.id)
  }
  // Mobile lyrics mode keeps compact lyrics in the artwork slot; this opens the larger
  // full-screen reading view. Reset during render whenever the track, lyrics mode or sheet changes.
  const [lyricsExpanded, setLyricsExpanded] = useState(false)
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
  const lyricsViewKey = `${current?.id ?? ''}:${lyricsOpen}:${open}`
  const [prevLyricsViewKey, setPrevLyricsViewKey] = useState(lyricsViewKey)
  if (prevLyricsViewKey !== lyricsViewKey) {
    setPrevLyricsViewKey(lyricsViewKey)
    setLyricsExpanded(false)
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

  // Swipe the expanded lyrics bottom track card left/right to change tracks. Buttons on the card
  // (like, play) keep their taps; the gesture ignores gestures that start on them.
  const cardSwipe = useSwipe({
    axis: 'horizontal',
    threshold: 48,
    canStart: (target) =>
      !(target instanceof Element && target.closest('button, a, input, textarea, [role="slider"]')),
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
      // Escape unwinds one layer at a time: expanded lyrics, then the lyrics panel, then the sheet.
      if (mobileView && lyricsExpanded) { setLyricsExpanded(false); return }
      if (useUi.getState().lyricsOpen) useUi.getState().closeLyrics()
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, mobileView, lyricsExpanded])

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
        className={`backdrop-glass app-dvh absolute inset-x-0 top-0 flex w-full touch-pan-y flex-col overflow-x-hidden bg-base text-fg transition-[transform,opacity] duration-[340ms] ease-[cubic-bezier(0.32,0.72,0,1)] will-change-transform motion-reduce:transition-none ${
          open ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0'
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
        {open && videoEnabled && videoMode && !(lyricsOpen && mobileView && lyricsExpanded) && (
          <AmbientVideoBackdrop
            key={current.id}
            track={current}
            onUnavailable={handleVideoUnavailable}
          />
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
          {videoNotice && open && (
            <div
              role="status"
              className="mx-auto mb-1 w-full max-w-[calc(100%-2rem)] min-w-0 shrink-0 break-words rounded-full border border-amber-400/25 bg-amber-400/10 px-3 py-1.5 text-center text-[11px] leading-snug text-amber-200 sm:max-w-md"
            >
              {t('player.videoUnavailable')}
            </div>
          )}
        </div>

        <div
          ref={scrollRef}
          className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-6"
        >
          {/* Hero and tools are grouped and centred together, so on tall phones they sit in the
              middle of the sheet instead of stretching apart. The group scrolls when short. When
              lyrics are open on mobile it instead stretches to fill the sheet, so the lyrics panel
              takes the whole space between the source banner and the controls. */}
          <div className="my-auto flex w-full shrink-0 flex-col">
            <div
              className={`mx-auto flex w-full flex-col gap-4 py-2 md:flex-row md:items-center md:py-10 ${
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
                className={`flex min-w-0 shrink-0 flex-col ${
                  lyricsOpen
                    ? 'md:w-[min(23rem,38vw)] md:shrink-0 md:justify-center'
                    : 'md:flex-1'
                }`}
              >
                <div
                  className={`flex min-w-0 shrink-0 flex-col gap-4 ${
                    lyricsOpen ? '' : 'md:flex-row md:items-center md:gap-14'
                  }`}
                >
                  <div
                    onTouchStart={lyricsOpen ? undefined : coverSwipe.onTouchStart}
                    onTouchEnd={lyricsOpen ? undefined : coverSwipe.onTouchEnd}
                    onClick={openCoverTools}
                    style={{ boxShadow: `0 25px 60px -26px ${palette[0]}, 0 12px 30px -18px ${palette[2]}` }}
                    className={`group relative mx-auto aspect-square w-full max-w-[min(20rem,40dvh)] shrink-0 touch-pan-y rounded-sm md:mx-0 md:max-w-none ${
                      lyricsOpen ? 'md:w-full' : 'md:w-[min(24rem,40vw)]'
                    }`}
                  >
                    {lyricsOpen && mobileView ? (
                      <>
                        {/* Mobile-only compact lyrics. `md:hidden` keeps the desktop artwork slot on
                            the cover even if the viewport changes faster than the media-query state. */}
                        <div
                          onTouchStart={(event) => event.stopPropagation()}
                          onTouchEnd={(event) => event.stopPropagation()}
                          className="absolute inset-0 cursor-pointer overflow-hidden md:hidden"
                        >
                          <Suspense fallback={<LyricsFallback />}>
                            <LyricsView
                              key={`compact-${current.id}`}
                              track={current}
                              appearance="compact"
                              onSurfaceTap={() => setLyricsExpanded(true)}
                            />
                          </Suspense>
                          {hasVideo && (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation()
                                toggleVideoMode()
                              }}
                              aria-label={t('player.video')}
                              aria-pressed={videoMode}
                              title={t('player.video')}
                              className={`absolute left-2 top-2 z-20 grid h-9 w-9 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none ${
                                videoMode ? 'bg-accent/15 text-accent' : 'text-fg/80 hover:bg-fg/5 hover:text-accent'
                              }`}
                            >
                              <VideoIcon size={17} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              setLyricsExpanded(true)
                            }}
                            aria-label={t('lyrics.expand')}
                            title={t('lyrics.expand')}
                            className="absolute right-2 top-2 z-20 grid h-9 w-9 place-items-center rounded-full text-fg/80 transition-colors hover:bg-fg/5 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
                          >
                            <ExpandIcon size={17} />
                          </button>
                        </div>
                        <div className="absolute inset-0 hidden md:block">
                          <Artwork track={current} className="h-full w-full" />
                        </div>
                      </>
                    ) : (
                      <div className="absolute inset-0">
                        <Artwork track={current} className="h-full w-full" />
                      </div>
                    )}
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
                        hideLyricsOffset={lyricsUnavailable}
                        hasVideo={hasVideo}
                        videoMode={videoMode}
                        onToggleVideo={toggleVideoMode}
                      />
                    </div>
                  </div>

                  <div
                    className={`flex min-w-0 flex-col gap-4 md:gap-5 ${
                      lyricsOpen ? 'md:flex-none' : 'flex-1'
                    }`}
                  >
                    <div className="flex shrink-0 items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="truncate text-2xl font-semibold text-fg">{current.title}</h2>
                        <ArtistLink artist={current.artist} />
                        <CurrentNote track={current} />
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {/* Desktop: only the lyrics toggle stays next to the title. The video toggle
                            and timing offset live in the artwork hover overlay. Short/preview and
                            Hub tracks have no lyrics, so the toggle is hidden and Like / menu stay
                            flush right. */}
                        {!lyricsUnavailable && (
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
                        )}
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
                    Desktop keeps its own structure and tools in the cover hover overlay. These
                    sections stay visible in lyrics mode too: lyrics only replace the cover
                    artwork above, so the controls below are never hidden or replaced. */}
                {/* 1. Top control bar: video action when the track has a clip, otherwise the clean
                    alternate pill bar. */}
                {mobileView && (
                  <div className="mt-4 shrink-0 md:hidden">
                    <PlayerToolRow
                      onOpenEq={onOpenEq}
                      onOpenQuality={onOpenQuality}
                      onOpenSleep={onOpenSleep}
                      onOpenSpeed={onOpenSpeed}
                      lyricsOpen={lyricsOpen}
                      onToggleLyrics={toggleLyrics}
                      lyricsDisabled={lyricsUnavailable}
                      section="primary"
                    />
                  </div>
                )}

                {/* 1b. Quick-add card for the active (or newest) user playlist. */}
                {mobileView && (
                  <div className="mt-3 min-w-0 shrink-0 md:hidden">
                    <MobilePlaylistQuickAdd />
                  </div>
                )}

                {/* 2. Track Wave banner button. */}
                {mobileView && (
                  <div className="mt-3 min-w-0 shrink-0 md:hidden">
                    <Suspense fallback={null}>
                      <TrackWaveButton />
                    </Suspense>
                  </div>
                )}

                {/* 3. Artist cards: a snap carousel with one large card per credited artist. */}
                {mobileView && (
                  <div className="mt-5 min-w-0 shrink-0 md:hidden">
                    <Suspense fallback={null}>
                      <TrackWaveArtists track={current} />
                    </Suspense>
                  </div>
                )}

                {/* Similar tracks (local + online rhythm/vibe matches) below the artists. */}
                {mobileView && (
                  <div className="mt-5 min-w-0 shrink-0 md:hidden">
                    <Suspense fallback={null}>
                      <TrackWaveSimilar track={current} />
                    </Suspense>
                  </div>
                )}

                {/* Mobile lyrics mode replaces only the cover artwork above (compact lyrics with
                    the expand button); the full-screen view is rendered as an overlay below. */}

                {/* Mobile only: sound quality and sleep timer. */}
                {mobileView && (
                  <div className="mt-4 shrink-0 md:hidden">
                    <PlayerToolRow
                      onOpenEq={onOpenEq}
                      onOpenQuality={onOpenQuality}
                      onOpenSleep={onOpenSleep}
                      onOpenSpeed={onOpenSpeed}
                      lyricsOpen={lyricsOpen}
                      onToggleLyrics={toggleLyrics}
                      lyricsDisabled={lyricsUnavailable}
                      section="secondary"
                    />
                  </div>
                )}

                {/* Mobile only: horizontal mini-player carousel right after the two utility icons. */}
                {mobileView && (
                  <div className="mt-3 min-w-0 shrink-0 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:hidden">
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

      </div>

      {/* Mobile full-screen lyrics: a solid, opaque layer above the player sheet. Opened from the
          compact lyrics slot; the ±0.5s sync control docks above the single-row mini-player. */}
      {lyricsOpen && lyricsExpanded && mobileView && (
        <div
          role="region"
          aria-label={t('lyrics.title')}
          onTouchStart={(event) => event.stopPropagation()}
          onTouchEnd={(event) => event.stopPropagation()}
          className="lyrics-sheet-enter fixed inset-0 z-40 flex flex-col overflow-hidden bg-base text-fg md:hidden"
        >
          {videoEnabled && videoMode && (
            <AmbientVideoBackdrop
              key={`expanded-${current.id}`}
              track={current}
              onUnavailable={handleVideoUnavailable}
            />
          )}
          {/* Persistent top header, identical to the compact player header: dismiss chevron,
              context pill and queue button all stay intact while lyrics are expanded. */}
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

          <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="relative min-h-0 flex-1 overflow-hidden">
              <Suspense fallback={<LyricsFallback />}>
                <LyricsView
                  key={`expanded-${current.id}`}
                  track={current}
                  appearance="large"
                />
              </Suspense>
              {/* Controls float over the lyrics surface; no full-width layout rows or backing bars.
                  Video sits opposite the collapse control on the left edge. */}
              {hasVideo && (
                <button
                  type="button"
                  onClick={toggleVideoMode}
                  aria-label={t('player.video')}
                  aria-pressed={videoMode}
                  title={t('player.video')}
                  className={`absolute left-3 top-1 z-20 grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none ${
                    videoMode ? 'bg-accent/15 text-accent' : 'text-fg/80 hover:bg-fg/5 hover:text-fg'
                  }`}
                >
                  <VideoIcon size={18} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setLyricsExpanded(false)}
                aria-label={t('lyrics.collapse')}
                title={t('lyrics.collapse')}
                className="absolute right-3 top-1 z-20 grid h-9 w-9 shrink-0 place-items-center rounded-full text-fg/80 transition-colors hover:bg-fg/5 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
              >
                <CollapseIcon size={18} />
              </button>
              <div className="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center px-3">
                <LyricsOffsetControl placement="up" className="pointer-events-auto" />
              </div>
            </div>
          </div>

          <div className="relative z-10 shrink-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div
              onTouchStart={cardSwipe.onTouchStart}
              onTouchEnd={cardSwipe.onTouchEnd}
              className="lyrics-dock-card flex touch-pan-y items-center gap-3 rounded-xl border border-line bg-raised/70 p-2.5 shadow-[var(--shadow-float)] backdrop-blur-xl"
            >
              <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg">
                <Artwork track={current} className="h-full w-full" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-fg">{current.title}</p>
                <p className="truncate text-xs text-dim">{current.artist}</p>
              </div>
              <LikeButton trackId={current.id} size="md" />
              <DockPlayButton />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
