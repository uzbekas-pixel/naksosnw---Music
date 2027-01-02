import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { CloseIcon, PauseIcon, PlayIcon, VolumeIcon, VolumeMuteIcon } from '@/components/icons'
import { formatTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { usePlayer } from '@/store/player'
import { createClipPlayer, type ClipPlayer, type ClipPlayerState } from '@/services/videoPlayer'
import type { MusicVideo } from '@/services/musicVideos'

function VideoThumb({ video }: { video: MusicVideo }) {
  const [step, setStep] = useState<0 | 1 | 2>(0)
  if (step === 2) {
    return <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-br from-raised-2 to-raised" />
  }
  return (
    <img
      src={step === 0 ? video.thumbnail : video.thumbnailFallback}
      alt=""
      draggable={false}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setStep((current) => (current === 0 ? 1 : 2))}
      className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
    />
  )
}

function VideoCard({ video, onOpen }: { video: MusicVideo; onOpen: (video: MusicVideo) => void }) {
  return (
    <li className="w-[78vw] max-w-[19rem] shrink-0 snap-start sm:w-[19rem]">
      <button
        type="button"
        onClick={() => onOpen(video)}
        aria-label={`${video.title} — ${video.artist}`}
        title={`${video.title} — ${video.artist}`}
        className="group relative block aspect-video w-full overflow-hidden rounded-2xl border border-line/60 bg-raised text-left shadow-[0_12px_30px_-22px_rgba(0,0,0,0.9)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
      >
        <VideoThumb video={video} />
        {/* Dark bottom scrim so the overlaid white title and artist stay readable. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-black/85 via-black/35 to-transparent"
        />
        {video.duration > 0 && (
          <span className="tnum absolute right-2.5 top-2.5 rounded-md bg-black/65 px-1.5 py-0.5 font-mono text-[10px] text-white/90">
            {formatTime(video.duration)}
          </span>
        )}
        <span
          aria-hidden="true"
          className="absolute left-1/2 top-1/2 grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white ring-1 ring-white/25 transition-colors group-hover:bg-accent group-hover:text-on-accent motion-reduce:transition-none"
        >
          <PlayIcon size={18} />
        </span>
        <span className="absolute inset-x-0 bottom-0 block p-3">
          <span className="block truncate text-sm font-semibold text-white">{video.title}</span>
          <span className="mt-0.5 block truncate text-[11px] text-white/75">{video.artist}</span>
        </span>
      </button>
    </li>
  )
}

function FullscreenIcon({ exit }: { exit: boolean }) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {exit ? (
        <>
          <path d="M9 3v6H3" />
          <path d="M3 9l6-6" />
          <path d="M15 21v-6h6" />
          <path d="M21 15l-6 6" />
        </>
      ) : (
        <>
          <path d="M3 9V3h6" />
          <path d="M21 9V3h-6" />
          <path d="M3 15v6h6" />
          <path d="M21 15v6h-6" />
        </>
      )}
    </svg>
  )
}

/**
 * Custom in-app clip player. A chromeless YouTube IFrame player is driven by our own monolith
 * controls; a transparent z-10 layer captures every tap so the native YouTube chrome, logo and
 * "more videos" shelf never appear. Opening pauses the main audio first; closing destroys the
 * player instance and every timer/listener so sound stops immediately and nothing leaks.
 */
function VideoModal({ video, onClose }: { video: MusicVideo | null; onClose: () => void }) {
  const t = useT()
  const videoId = video?.videoId ?? null
  const hostRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const playerRef = useRef<ClipPlayer | null>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [muted, setMuted] = useState(false)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [ended, setEnded] = useState(false)
  const [activeAt, setActiveAt] = useState(0)
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(Boolean(video), dialogRef)

  const showControls = useCallback(() => {
    setControlsVisible(true)
    setActiveAt(Date.now())
  }, [])

  // Single-source audio guarantee: pause the main player before the modal mounts and lock scroll.
  useEffect(() => {
    if (!video) return
    usePlayer.getState().pause()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [video])

  useEffect(() => {
    if (!video) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.fullscreenElement) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [video, onClose])

  useEffect(() => {
    if (!video || !videoId) return
    const host = hostRef.current
    if (!host) return
    usePlayer.getState().pause()
    setReady(false)
    setFailed(false)
    setPlaying(false)
    setTime(0)
    setDuration(video.duration || 0)
    setMuted(false)
    setEnded(false)
    setControlsVisible(true)
    showControls()
    let cancelled = false
    let controller: ClipPlayer | null = null
    void createClipPlayer(host, videoId, {
      onReady: (initialDuration) => {
        if (cancelled) return
        setReady(true)
        if (initialDuration > 0) setDuration(initialDuration)
      },
      onStateChange: (state: ClipPlayerState) => {
        if (cancelled) return
        if (state === 'playing') {
          setPlaying(true)
          setEnded(false)
          showControls()
        } else if (state === 'ended') {
          setPlaying(false)
          setEnded(true)
          setControlsVisible(true)
        } else if (state === 'paused') {
          setPlaying(false)
          setControlsVisible(true)
        } else if (state === 'buffering') {
          setPlaying(false)
        }
      },
      onError: () => {
        if (!cancelled) setFailed(true)
      },
    })
      .then((instance) => {
        if (cancelled) {
          instance?.destroy()
          return
        }
        if (!instance) {
          setFailed(true)
          return
        }
        controller = instance
        playerRef.current = instance
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      playerRef.current = null
      controller?.destroy()
      controller = null
      try {
        host.replaceChildren()
      } catch {
        /* ignore */
      }
    }
  }, [video, videoId, showControls])

  // Smooth progress sampling while the clip is ready.
  useEffect(() => {
    if (!ready || !video) return
    const timer = window.setInterval(() => {
      const player = playerRef.current
      if (!player) return
      const nextTime = player.getTime()
      setTime((prev) => (Math.abs(prev - nextTime) > 0.15 ? nextTime : prev))
      const nextDuration = player.getDuration()
      if (nextDuration > 0) setDuration((prev) => (Math.abs(prev - nextDuration) > 0.5 ? nextDuration : prev))
    }, 250)
    return () => window.clearInterval(timer)
  }, [ready, video])

  // Gently hide the controls after ~2.7 s while playing; reveal on interaction or pause.
  useEffect(() => {
    if (!playing || !controlsVisible) return
    const timer = window.setTimeout(() => setControlsVisible(false), 2700)
    return () => window.clearTimeout(timer)
  }, [playing, controlsVisible, activeAt])

  useEffect(() => {
    const box = containerRef.current
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      if (document.fullscreenElement && document.fullscreenElement === box) {
        void document.exitFullscreen().catch(() => undefined)
      }
    }
  }, [])

  if (!video) return null

  const togglePlay = () => {
    showControls()
    const player = playerRef.current
    if (!player) return
    if (playing) {
      player.pause()
      setPlaying(false)
    } else {
      if (ended) {
        player.seek(0)
        setTime(0)
        setEnded(false)
      }
      player.play()
      setPlaying(true)
    }
  }

  const toggleFullscreen = () => {
    showControls()
    const box = containerRef.current
    if (!box) return
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined)
    } else if (typeof box.requestFullscreen === 'function') {
      void box.requestFullscreen().catch(() => undefined)
    }
  }

  const toggleMute = () => {
    showControls()
    const player = playerRef.current
    if (!player) return
    const next = !muted
    player.setMuted(next)
    setMuted(next)
  }

  return createPortal(
    <div
      ref={dialogRef}
      className="fixed inset-0 z-[80] flex items-center justify-center p-2 sm:p-6"
    >
      <div className="absolute inset-0 bg-black/85" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${video.title} — ${video.artist}`}
        className={`relative z-10 flex w-full max-w-4xl flex-col bg-black outline-none ${isFullscreen ? '' : 'overflow-hidden rounded-2xl'}`}
      >
        <div
          ref={containerRef}
          onPointerMove={showControls}
          className={`relative overflow-hidden bg-black outline-none ${isFullscreen ? 'h-screen w-screen rounded-none' : 'aspect-video w-full rounded-2xl'}`}
        >
          {/* Chromeless YouTube player; oversized and centered so its edge chrome (title, logo,
              "more videos" badge, corner controls, side text) is pushed well outside the visible
              frame. Pointer events are disabled so only our layers react. */}
          <div
            ref={hostRef}
            className="pointer-events-none absolute inset-0 h-full w-full origin-center scale-[1.26] [&>div]:h-full [&>div]:w-full [&_iframe]:pointer-events-none [&_iframe]:m-0 [&_iframe]:h-full [&_iframe]:w-full [&_iframe]:border-0 [&_iframe]:shadow-none [&_iframe]:outline-none"
          />

          {/* Transparent z-10 capture layer: a tap toggles play/pause and reveals our controls. */}
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? t('video.pause') : t('video.play')}
            className="absolute inset-0 z-10 h-full w-full cursor-pointer bg-transparent focus:outline-none"
          />

          {/* Top/bottom scrims sit under our controls and keep text crisp while visible. */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 top-0 z-20 h-24 bg-gradient-to-b from-black via-black/95 to-transparent transition-opacity duration-200 motion-reduce:transition-none ${
              controlsVisible ? 'opacity-100' : 'opacity-0'
            }`}
          />
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 bottom-0 z-20 h-28 bg-gradient-to-t from-black via-black/95 to-transparent transition-opacity duration-200 motion-reduce:transition-none ${
              controlsVisible ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* End screen cover: hides YouTube's suggested-video wall after the clip ends. */}
          {ended && ready && (
            <div className="absolute inset-0 z-[25] grid place-items-center bg-black/90">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={t('video.replay')}
                title={t('video.replay')}
                className="flex flex-col items-center gap-2 rounded-2xl px-5 py-3 text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              >
                <span className="grid h-14 w-14 place-items-center rounded-full bg-white/10 ring-1 ring-white/25">
                  <PlayIcon size={24} />
                </span>
                <span className="max-w-[16rem] truncate text-xs font-medium text-white/85">{t('video.replay')}</span>
              </button>
            </div>
          )}

          {/* Single monolith header above the top scrim: title, artist, close. Extra top/right
              padding keeps the first line of text away from the rounded frame edge. */}
          <div
            className={`absolute inset-x-0 top-0 z-30 flex items-center gap-2 px-3 pb-3 pt-3.5 transition-opacity duration-200 motion-reduce:transition-none ${
              controlsVisible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold leading-5 text-white">{video.title}</p>
              <p className="truncate text-xs leading-4 text-white/75">{video.artist}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('action.close')}
              title={t('action.close')}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-black/45 text-white transition-colors hover:bg-black/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              <CloseIcon size={18} />
            </button>
          </div>

          {/* Center state indicator: subtle scale/opacity, reduced-motion safe. */}
          {!failed && !ended && (
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute left-1/2 top-1/2 z-20 grid h-16 w-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white ring-1 ring-white/20 backdrop-blur-sm transition-all duration-200 ease-out motion-reduce:transition-none ${
                controlsVisible || !playing ? 'scale-100 opacity-100' : 'scale-90 opacity-0'
              }`}
            >
              {!ready ? (
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none" />
              ) : playing ? (
                <PauseIcon size={24} />
              ) : (
                <PlayIcon size={24} />
              )}
            </span>
          )}

          {failed && (
            <div className="absolute inset-0 z-20 grid place-items-center p-4 text-center text-sm text-white/80">
              {t('player.streamUnavailable')}
            </div>
          )}

          {/* Bottom custom controls: seek bar, time, play/pause, mute, fullscreen. */}
          <div
            className={`absolute inset-x-0 bottom-0 z-30 px-3 pb-3 pt-8 transition-opacity duration-200 motion-reduce:transition-none ${
              controlsVisible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 1}
              step={0.1}
              value={Math.min(time, duration > 0 ? duration : time)}
              disabled={duration <= 0 || !ready}
              aria-label={t('video.seek')}
              onChange={(event) => {
                const next = Number(event.target.value)
                setTime(next)
                playerRef.current?.seek(next)
                showControls()
              }}
              className="block w-full accent-white disabled:opacity-40"
            />
            <div className="mt-1.5 flex items-center gap-1.5 text-white">
              <button
                type="button"
                onClick={togglePlay}
                disabled={!ready}
                aria-label={playing ? t('video.pause') : t('video.play')}
                title={playing ? t('video.pause') : t('video.play')}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-40"
              >
                {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
              </button>
              <span className="tnum min-w-0 flex-1 truncate font-mono text-[11px] text-white/85">
                {formatTime(time)} / {formatTime(duration)}
              </span>
              <button
                type="button"
                onClick={toggleMute}
                disabled={!ready}
                aria-label={muted ? t('video.unmute') : t('video.mute')}
                aria-pressed={muted}
                title={muted ? t('video.unmute') : t('video.mute')}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-40"
              >
                {muted ? <VolumeMuteIcon size={18} /> : <VolumeIcon size={18} />}
              </button>
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? t('video.exitFullscreen') : t('video.fullscreen')}
                title={isFullscreen ? t('video.exitFullscreen') : t('video.fullscreen')}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              >
                <FullscreenIcon exit={isFullscreen} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Horizontal, snap-scrolling 16:9 clips row with an owned custom modal player. */
export function MusicVideoRow({ videos, className = '' }: { videos: MusicVideo[]; className?: string }) {
  const [selected, setSelected] = useState<MusicVideo | null>(null)
  if (videos.length === 0) return null

  const open = (video: MusicVideo) => {
    // Pause the main audio engine before the video modal mounts, so two sources never play together.
    usePlayer.getState().pause()
    setSelected(video)
  }

  return (
    <>
      <ul
        data-no-swipe
        className={`flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 ${className}`}
      >
        {videos.map((video) => (
          <VideoCard key={video.videoId} video={video} onOpen={open} />
        ))}
      </ul>
      <VideoModal video={selected} onClose={() => setSelected(null)} />
    </>
  )
}
