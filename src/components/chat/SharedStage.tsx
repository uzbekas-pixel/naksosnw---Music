import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon } from '@/components/icons'
import { HeadphonesIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { useExitPresence } from '@/hooks/useExitPresence'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useSessionRecording } from '@/hooks/useSessionRecording'
import type { SharedSessionPartner } from '@/hooks/useSharedSession'
import { formatTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import {
  fetchLyrics,
  normalizeLyricsTiming,
  readCachedLyrics,
  readSubmittedLyrics,
  type Lyrics,
} from '@/services/lyrics'
import type { Track } from '@/data/types'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'

interface SharedStageProps {
  partnerName: string
  partner: SharedSessionPartner | null
  connected: boolean
  available: boolean
  onClose: () => void
  onPlayPause: () => void
  onSeek: (seconds: number) => void
  onNext: () => void
  onPrev: () => void
  onSync: () => void
}

function useStageLyrics(track: Track | null, duration: number) {
  const key = track ? `${track.id}|${track.title}|${track.artist}` : ''
  const cached = track
    ? (readCachedLyrics(track.id) ?? readSubmittedLyrics(track.title, track.artist)?.lyrics)
    : undefined
  const [lookup, setLookup] = useState<{ key: string; lyrics: Lyrics | null } | null>(null)

  useEffect(() => {
    if (!track || cached) return
    let alive = true
    fetchLyrics({
      trackName: track.title,
      artistName: track.artist,
      duration: duration || track.duration || 0,
      isShortPreview: track.isShortPreview,
    })
      .then((lyrics) => {
        if (alive) setLookup({ key, lyrics })
      })
      .catch(() => {
        if (alive) setLookup({ key, lyrics: null })
      })
    return () => {
      alive = false
    }
  }, [track, key, duration, cached])

  const lyrics = cached ?? (lookup?.key === key ? lookup.lyrics : null)
  const loading = Boolean(track) && !cached && lookup?.key !== key
  const normalized = useMemo(
    () =>
      lyrics
        ? normalizeLyricsTiming(lyrics, duration, { isShortPreview: track?.isShortPreview })
        : null,
    [lyrics, duration, track?.isShortPreview],
  )
  return { key, lines: normalized?.synced ?? [], plain: normalized?.plain ?? [], loading, ready: Boolean(lyrics) }
}

export function SharedStage({
  partnerName,
  partner,
  connected,
  available,
  onClose,
  onPlayPause,
  onSeek,
  onNext,
  onPrev,
  onSync,
}: SharedStageProps) {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const status = usePlayer((s) => s.status)
  const localTime = useProgress((s) => s.currentTime)
  const liveDuration = useProgress((s) => (s.durationReady ? s.duration : 0))
  const recording = useSessionRecording()
  const { closing, requestClose } = useExitPresence(onClose)
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(true, dialogRef)
  const [now, setNow] = useState(() => Date.now())
  const [seekDraft, setSeekDraft] = useState<number | null>(null)
  const seekDraftRef = useRef<number | null>(null)
  const lyricsViewportRef = useRef<HTMLDivElement>(null)
  const lyricsTrackRef = useRef<HTMLDivElement>(null)
  const lineRefs = useRef<Array<HTMLParagraphElement | null>>([])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])

  useEffect(() => {
    if (!partner?.playing) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [partner?.playing, partner?.receivedAt])

  const sameTrack = Boolean(current && partner?.track && partner.track.id === current.id)
  const mismatch = Boolean(current && partner?.track && partner.track.id !== current.id)
  const displayTrack = current ?? partner?.track ?? null
  const usingRemote = !current && Boolean(partner?.track)
  const playing = usingRemote ? Boolean(partner?.playing) : status === 'playing'
  const remotePosition = partner
    ? Math.max(
        0,
        partner.position + (partner.playing ? Math.max(0, (now - partner.receivedAt) / 1000) : 0),
      )
    : 0
  const duration = usingRemote
    ? (partner?.track?.duration ?? 0)
    : liveDuration || current?.duration || displayTrack?.duration || 0
  const rawPosition =
    usingRemote
      ? remotePosition
      : sameTrack && partner?.playing && status !== 'playing'
        ? remotePosition
        : localTime
  const position = duration > 0 ? Math.min(duration, Math.max(0, rawPosition)) : Math.max(0, rawPosition)

  const lyrics = useStageLyrics(displayTrack, duration || displayTrack?.duration || 0)
  const activeIndex = useMemo(() => {
    if (lyrics.lines.length === 0) return -1
    let index = -1
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (lyrics.lines[i].time <= position + 0.15) index = i
      else break
    }
    return index
  }, [lyrics.lines, position])

  // Center the active line with a GPU transform (no per-frame layout or jittery scroll jumps).
  // ResizeObserver keeps the centering exact after rotation, keyboard resize or font loading.
  useEffect(() => {
    const viewport = lyricsViewportRef.current
    const track = lyricsTrackRef.current
    if (!viewport || !track) return
    const center = () => {
      if (activeIndex < 0 || lyrics.lines.length === 0) {
        track.style.transform = 'translate3d(0, 0, 0)'
        return
      }
      const active = lineRefs.current[activeIndex]
      if (!active) return
      const max = Math.max(0, track.scrollHeight - viewport.clientHeight)
      const offset = active.offsetTop + active.offsetHeight / 2 - viewport.clientHeight / 2
      const clamped = Math.min(max, Math.max(0, offset))
      track.style.transform = `translate3d(0, -${clamped}px, 0)`
    }
    center()
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(center)
      observer.observe(viewport)
      observer.observe(track)
    }
    return () => observer?.disconnect()
  }, [activeIndex, lyrics.key, lyrics.lines.length])

  const rangeValue = seekDraft ?? position
  const startSeek = () => {
    seekDraftRef.current = position
    setSeekDraft(position)
  }
  const changeSeek = (value: number) => {
    seekDraftRef.current = value
    setSeekDraft(value)
  }
  const commitSeek = () => {
    const value = seekDraftRef.current
    if (value === null) return
    seekDraftRef.current = null
    setSeekDraft(null)
    onSeek(value)
  }

  const hasTrack = displayTrack !== null
  const capturing = recording.status === 'recording' || recording.status === 'saving'
  const recordingBusy =
    recording.status === 'requesting' || recording.status === 'recording' || recording.status === 'saving'
  const result = recording.result
  const filename = result
    ? `naksosnw-session-${new Date(result.createdAt)
        .toISOString()
        .slice(0, 19)
        .replace(/[:T]/g, '-')}.${result.mimeType.includes('mp4') ? 'mp4' : 'webm'}`
    : ''
  const resultAudioLabel = result
    ? result.audio === 'display'
      ? t('chat.recAudioDisplay')
      : result.audio === 'app'
        ? t('chat.recSessionAudio')
        : result.audio === 'mic'
          ? t('chat.recMic')
          : t('chat.recNoAudio')
    : ''
  const stageLabel = `${t('chat.stageLabel')} · ${partnerName || t('chat.stageTitle')}`
  const connectionLabel = available
    ? connected
      ? t('chat.stageConnected')
      : t('chat.stageConnecting')
    : t('chat.stageOffline')

  return createPortal(
    <div
      ref={dialogRef}
      className="stage-backdrop fixed inset-0 z-[120] flex items-center justify-center p-1.5 sm:p-4"
      data-recording={recording.status === 'recording' ? 'true' : undefined}
      data-closing={closing ? 'true' : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={stageLabel}
        className="stage-shell flex max-h-[calc(100dvh-0.75rem)] w-full min-w-0 max-w-[940px] flex-col overflow-hidden rounded-[22px] text-fg sm:max-h-[min(92dvh,860px)] sm:rounded-[26px]"
      >
        <header className="flex min-w-0 shrink-0 items-center gap-2.5 border-b border-line/70 px-3 py-2.5 sm:gap-3 sm:px-5 sm:py-3.5">
          <span className="stage-mark grid h-8 w-8 shrink-0 place-items-center rounded-xl text-accent sm:h-9 sm:w-9 sm:rounded-2xl" aria-hidden="true">
            <HeadphonesIcon size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold tracking-tight text-fg sm:text-sm">{stageLabel}</p>
            <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10px] text-dim sm:text-[11px]">
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  connected ? 'bg-emerald-400' : available ? 'bg-amber-400' : 'bg-dim/50'
                }`}
              />
              <span className="min-w-0 truncate">{connectionLabel}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={requestClose}
            disabled={closing}
            aria-label={t('chat.stageClose')}
            title={t('chat.stageClose')}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line/70 bg-fg/[0.03] text-dim transition-colors hover:bg-fg/[0.08] hover:text-fg motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 sm:h-9 sm:w-9"
          >
            <CloseIcon size={16} />
          </button>
        </header>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain p-2 sm:p-4 md:p-5">
          {!available && (
            <p className="mb-2 min-w-0 shrink-0 break-words rounded-xl border border-amber-400/25 bg-amber-400/10 px-2.5 py-1.5 text-[11px] leading-snug text-amber-200 sm:mb-3.5 sm:rounded-2xl sm:px-3.5 sm:py-2.5 sm:text-xs sm:leading-relaxed">
              {t('chat.stageOffline')}
            </p>
          )}

          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 sm:gap-3 md:grid md:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] md:items-start md:gap-4">
            <section className="min-w-0 shrink-0 space-y-2 sm:space-y-3 md:space-y-3.5" aria-label={t('chat.stageTitle')}>
              <div className="stage-card flex min-w-0 items-center gap-2.5 rounded-2xl p-2.5 sm:gap-3.5 sm:rounded-3xl sm:p-3.5">
                <div className="stage-art relative aspect-square h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-raised sm:h-[4.5rem] sm:w-[4.5rem] sm:rounded-2xl">
                  {displayTrack ? <Artwork track={displayTrack} className="h-full w-full" /> : null}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-accent/90 sm:text-[10px] sm:tracking-[0.18em]">
                    {t('chat.stageSharedNow')}
                  </p>
                  {displayTrack ? (
                    <>
                      <p className="mt-0.5 truncate text-sm font-semibold tracking-tight text-fg sm:mt-1 sm:text-[15px]">{displayTrack.title}</p>
                      <p className="truncate text-[11px] text-dim sm:text-xs">{displayTrack.artist}</p>
                      <p className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-full border border-line/70 bg-fg/[0.03] px-2 py-0.5 text-[10px] text-dim sm:mt-2 sm:px-2.5 sm:py-1 sm:text-[11px]">
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${playing ? 'bg-accent' : 'bg-dim/50'}`}
                        />
                        <span className="min-w-0 truncate">
                          {usingRemote
                            ? partner?.playing
                              ? t('chat.listenPartner', { name: partnerName })
                              : t('chat.stagePartnerPaused', { name: partnerName })
                            : mismatch
                              ? t('chat.stagePartnerDifferent', { name: partnerName })
                              : playing
                                ? t('chat.stagePlayingBoth')
                                : t('chat.stagePausedBoth')}
                        </span>
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-xs text-dim">{t('chat.stageNoTrack')}</p>
                  )}
                </div>
              </div>

              <div className="stage-card min-w-0 rounded-2xl p-2.5 sm:rounded-3xl sm:p-3.5">
                <div className="flex min-w-0 items-center justify-center gap-2 sm:gap-3.5">
                  <button
                    type="button"
                    onClick={onPrev}
                    disabled={!hasTrack}
                    aria-label={t('chat.stagePrev')}
                    title={t('chat.stagePrev')}
                    className="stage-icon-btn grid h-9 w-9 shrink-0 place-items-center rounded-full text-fg disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 sm:h-10 sm:w-10"
                  >
                    <PrevIcon size={17} />
                  </button>
                  <button
                    type="button"
                    onClick={onPlayPause}
                    disabled={!hasTrack && !partner?.track}
                    aria-label={playing ? t('chat.stagePauseBoth') : t('chat.stagePlayBoth')}
                    title={playing ? t('chat.stagePauseBoth') : t('chat.stagePlayBoth')}
                    className="stage-play-btn grid h-12 w-12 shrink-0 place-items-center rounded-[18px] bg-accent text-on-accent transition-transform duration-150 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-base sm:h-14 sm:w-14 sm:rounded-[20px]"
                  >
                    {playing ? <PauseIcon size={20} /> : <PlayIcon size={20} />}
                  </button>
                  <button
                    type="button"
                    onClick={onNext}
                    disabled={!hasTrack}
                    aria-label={t('chat.stageNext')}
                    title={t('chat.stageNext')}
                    className="stage-icon-btn grid h-9 w-9 shrink-0 place-items-center rounded-full text-fg disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 sm:h-10 sm:w-10"
                  >
                    <NextIcon size={17} />
                  </button>
                </div>

                <div className="mt-2.5 flex min-w-0 items-center gap-2 sm:mt-3.5 sm:gap-2.5">
                  <span className="tnum w-9 shrink-0 text-right text-[11px] text-dim">{formatTime(position)}</span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, duration)}
                    step={0.1}
                    value={Math.min(rangeValue, Math.max(1, duration))}
                    disabled={!hasTrack || duration <= 0}
                    aria-label={t('chat.stageSeek')}
                    onPointerDown={startSeek}
                    onTouchStart={startSeek}
                    onChange={(event) => changeSeek(Number(event.target.value))}
                    onPointerUp={commitSeek}
                    onTouchEnd={commitSeek}
                    onKeyUp={commitSeek}
                    onBlur={commitSeek}
                    className="stage-range h-1.5 min-w-0 flex-1 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                  />
                  <span className="tnum w-9 shrink-0 text-[11px] text-dim">{formatTime(duration)}</span>
                </div>

                {partner && (mismatch || (sameTrack && partner.playing && status !== 'playing')) && (
                  <button
                    type="button"
                    onClick={onSync}
                    className="mt-2.5 inline-flex h-8 w-full min-w-0 items-center justify-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-3 text-[11px] font-semibold text-accent transition-transform duration-150 active:scale-[0.99] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 sm:mt-3.5 sm:h-9 sm:text-xs"
                  >
                    {t('chat.stageSync')}
                  </button>
                )}
              </div>

              <div className="stage-card min-w-0 rounded-2xl p-2.5 sm:rounded-3xl sm:p-3.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {capturing ? (
                    <button
                      type="button"
                      onClick={recording.stop}
                      disabled={recording.status === 'saving'}
                      className="inline-flex h-8 min-w-0 items-center gap-1.5 rounded-full border border-red-400/35 bg-red-500/15 px-3 text-[11px] font-semibold text-red-200 transition-transform duration-150 active:scale-95 disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 sm:h-9 sm:px-3.5 sm:text-xs"
                    >
                      <span className="h-2 w-2 shrink-0 rounded-full bg-red-400" aria-hidden="true" />
                      {recording.status === 'saving' ? t('chat.recSaving') : t('chat.recStop')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void recording.start()}
                      disabled={recordingBusy}
                      className="inline-flex h-8 min-w-0 items-center gap-1.5 rounded-full bg-accent px-3 text-[11px] font-semibold text-on-accent shadow-[0_6px_18px_-8px_var(--color-accent)] transition-transform duration-150 active:scale-95 disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 sm:h-9 sm:px-3.5 sm:text-xs"
                    >
                      <span className="h-2 w-2 shrink-0 rounded-full bg-on-accent" aria-hidden="true" />
                      {recording.status === 'requesting' ? t('chat.recRequesting') : t('chat.recStart')}
                    </button>
                  )}
                  {recording.status === 'recording' && (
                    <span className="tnum inline-flex min-w-0 items-center gap-1.5 rounded-full border border-red-400/25 bg-red-500/10 px-2.5 py-0.5 text-[10px] font-medium text-red-200 sm:py-1 sm:text-[11px]">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-400 motion-safe:animate-pulse" aria-hidden="true" />
                      <span className="min-w-0 truncate">{t('chat.recRecording')}</span>
                      <span className="shrink-0">{formatTime(Math.floor(recording.elapsedMs / 1000))}</span>
                    </span>
                  )}
                </div>

                {!capturing && (
                  <>
                    <p className="mt-1.5 break-words text-[10px] leading-snug text-dim sm:mt-2.5 sm:text-[11px] sm:leading-relaxed">
                      {t('chat.recHint')}
                    </p>
                    <p className="stage-guide mt-1.5 hidden break-words rounded-lg px-2 py-1.5 text-[10px] leading-snug text-dim sm:block sm:rounded-xl sm:px-2.5 sm:py-2 sm:text-[11px] sm:leading-relaxed">
                      {t('chat.recFocusHint')}
                    </p>
                  </>
                )}

                {recording.status === 'requesting' && (
                  <p className="mt-1.5 break-words rounded-lg border border-accent/25 bg-accent/[0.07] px-2 py-1.5 text-[10px] leading-snug text-accent sm:mt-2 sm:rounded-xl sm:px-2.5 sm:py-2 sm:text-[11px] sm:leading-relaxed">
                    {t('chat.recRequestingHint')}
                  </p>
                )}

                {recording.error && (
                  <p className="mt-2.5 break-words rounded-xl border border-red-400/25 bg-red-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-red-200">
                    {t(recording.error)}
                  </p>
                )}

                {result && !capturing && (
                  <div className="mt-2.5 min-w-0 space-y-2 border-t border-line/60 pt-2.5 sm:mt-3.5 sm:space-y-2.5 sm:pt-3.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <p className="min-w-0 truncate text-xs font-semibold text-fg">
                        {t('chat.recReady')} · {formatTime(Math.floor(result.durationMs / 1000))}
                      </p>
                      {(result.width > 0 || result.height > 0) && (
                        <span className="tnum inline-flex shrink-0 items-center rounded-full border border-line/70 bg-fg/[0.03] px-2 py-0.5 text-[10px] text-dim">
                          {result.width} × {result.height}
                        </span>
                      )}
                      <span className="inline-flex shrink-0 items-center rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">
                        {resultAudioLabel}
                      </span>
                    </div>
                    <video
                      src={result.url}
                      controls
                      playsInline
                      className="aspect-video w-full min-w-0 max-w-full rounded-2xl bg-black object-contain ring-1 ring-line/70"
                    />
                    {result.audio === 'none' && (
                      <p className="break-words text-[11px] text-amber-200">{t('chat.recNoAudioHint')}</p>
                    )}
                    {result.audio === 'mic' && (
                      <p className="break-words text-[11px] text-amber-200">{t('chat.recMicFallback')}</p>
                    )}
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <a
                        href={result.url}
                        download={filename}
                        className="inline-flex h-8 min-w-0 items-center rounded-full bg-accent px-3.5 text-[11px] font-semibold text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                      >
                        {t('chat.recDownload')}
                      </a>
                      <button
                        type="button"
                        onClick={recording.discard}
                        className="inline-flex h-8 min-w-0 items-center rounded-full border border-line px-3.5 text-[11px] font-medium text-dim transition-colors hover:bg-fg/[0.06] hover:text-fg motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                      >
                        {t('chat.recDiscard')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>

            <section
              className="stage-card flex min-h-[150px] min-w-0 flex-1 flex-col overflow-hidden rounded-2xl p-2.5 sm:min-h-[180px] sm:rounded-3xl sm:p-3.5 md:h-[440px] md:max-h-[min(62dvh,560px)] md:min-h-[320px] md:flex-none"
              aria-label={t('chat.stageLyrics')}
            >
              <div className="flex min-w-0 shrink-0 items-center justify-between gap-2">
                <h3 className="truncate font-mono text-[9px] uppercase tracking-[0.16em] text-accent/90 sm:text-[10px] sm:tracking-[0.18em]">
                  {t('chat.stageLyrics')}
                </h3>
                {displayTrack && (
                  <span className="min-w-0 truncate text-[10px] text-dim sm:text-[11px]">{displayTrack.title}</span>
                )}
              </div>

              {lyrics.loading ? (
                <div className="flex min-h-0 flex-1 items-center justify-center">
                  <p className="py-4 text-center text-[11px] text-dim sm:py-6 sm:text-xs">{t('chat.stageLyricsLoading')}</p>
                </div>
              ) : lyrics.lines.length > 0 ? (
                <div
                  ref={lyricsViewportRef}
                  className="stage-lyrics-viewport relative mt-1.5 min-h-0 min-w-0 flex-1 overflow-hidden sm:mt-2"
                >
                  <div ref={lyricsTrackRef} className="stage-lyrics-track min-w-0 will-change-transform">
                    <div className="space-y-1 py-5 sm:space-y-1.5 sm:py-6">
                      {lyrics.lines.map((line, index) => {
                        const active = index === activeIndex
                        const distance = activeIndex < 0 ? 4 : Math.abs(index - activeIndex)
                        return (
                          <p
                            key={`${line.time}-${index}`}
                            ref={(node) => {
                              lineRefs.current[index] = node
                            }}
                            data-active={active ? 'true' : undefined}
                            aria-current={active ? 'true' : undefined}
                            className="stage-lyric-line relative min-w-0 break-words rounded-xl px-2.5 py-1.5 text-[14px] font-medium leading-snug [overflow-wrap:anywhere] sm:px-3 sm:py-2 sm:text-[15px] sm:leading-relaxed md:text-base"
                            style={{
                              opacity: active ? 1 : Math.max(0.68, 0.9 - Math.min(distance, 6) * 0.055),
                              transform: active ? 'translate3d(4px, 0, 0)' : 'translate3d(0, 0, 0)',
                            }}
                          >
                            {line.text || '…'}
                          </p>
                        )
                      })}
                    </div>
                  </div>
                </div>
              ) : lyrics.plain.length > 0 ? (
                <div className="stage-lyrics-viewport relative mt-1.5 min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain pr-1 sm:mt-2">
                  <div className="space-y-1.5 py-2 sm:space-y-2 sm:py-3">
                    {lyrics.plain.map((line, index) => (
                      <p key={index} className="min-w-0 break-words text-[13px] leading-relaxed text-fg/85 [overflow-wrap:anywhere] sm:text-sm">
                        {line}
                      </p>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 items-center justify-center">
                  <p className="max-w-full break-words px-2 py-4 text-center text-[11px] leading-relaxed text-dim sm:py-6 sm:text-xs">
                    {lyrics.ready || (!lyrics.loading && displayTrack)
                      ? t('chat.stageLyricsNone')
                      : t('chat.stageNoTrack')}
                  </p>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
