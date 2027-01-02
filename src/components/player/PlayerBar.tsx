import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { ListIcon, LyricsIcon } from '@/components/icons'
import { EqualizerPanel } from '@/components/settings/EqualizerPanel'
import { SpeedPanel } from '@/components/settings/SpeedPanel'
import { IconButton } from '@/components/ui/IconButton'
import { useSwipe } from '@/hooks/useSwipe'
import { useT } from '@/lib/i18n'
import {
  classifyAudioOutput,
  cleanOutputLabel,
  isBluetoothOutput,
  isExternalAudioOutput,
  type AudioOutputKind,
} from '@/services/audioOutput'
import { getAudioBalance, subscribeAudioBalance } from '@/services/audioBalance'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'
import { useUi } from '@/store/ui'
import type { Track } from '@/data/types'
import { Artwork } from './Artwork'
import { LikeButton } from './LikeButton'
import { NowPlayingModal } from './NowPlayingModal'
import { QualityOptions, ToolSheet } from './PlayerTools'
import { QueueSheet } from './QueueSheet'
import { SleepTimerBadge, SleepTimerOptions } from './SleepTimer'
import { PlayPauseButton, TransportControls } from './TransportControls'
import { VolumeControl } from './VolumeControl'

/**
 * In-card playback progress: a soft, lighter translucent fill that grows left to right across the
 * whole mini-player card background (inside its rounded, overflow-hidden container), so the old
 * thin top edge line is no longer needed.
 */
function CardProgressFill() {
  const currentTime = useProgress((s) => s.currentTime)
  const duration = useProgress((s) => s.duration)
  const progress = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden rounded-2xl"
    >
      <div
        className="h-full w-full origin-left bg-fg/[0.08] transition-transform duration-300 ease-linear motion-reduce:transition-none"
        style={{ transform: `scaleX(${progress})` }}
      />
    </div>
  )
}

interface AudioOutputInfo {
  name: string
  kind: AudioOutputKind
  bluetooth: boolean
}

function sameOutput(a: AudioOutputInfo | null, b: AudioOutputInfo | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.name === b.name && a.kind === b.kind && a.bluetooth === b.bluetooth
}

/** Choose the best recognized output from a fresh device list (never trusts a cached id). */
function pickAudioOutput(devices: MediaDeviceInfo[]): AudioOutputInfo | null {
  let best: AudioOutputInfo | null = null
  for (const item of devices) {
    if (item.kind !== 'audiooutput') continue
    const label = item.label.trim()
    if (!label || !isExternalAudioOutput(label)) continue
    const kind = classifyAudioOutput(label)
    const bluetooth = isBluetoothOutput(label)
    // Only a specific headphone/earphone or Bluetooth device is recognized; an unknown or
    // built-in output must keep the indicator hidden instead of showing a generic icon.
    if (kind === 'unknown' && !bluetooth) continue
    const name = cleanOutputLabel(label) || label
    if (!name) continue
    const candidate: AudioOutputInfo = { name, kind, bluetooth }
    // Prefer a named headphone/earphone over a generic Bluetooth device.
    if (!best || (best.kind === 'unknown' && kind !== 'unknown')) best = candidate
  }
  return best
}

/** Reads the current audio output label and stereo balance without ever prompting for permission. */
function useAudioOutputMeta() {
  const [output, setOutput] = useState<AudioOutputInfo | null>(null)
  const [balance, setBalance] = useState(() => getAudioBalance())
  const playing = usePlayer((s) => s.status === 'playing')
  const currentId = usePlayer((s) => s.current?.id ?? null)
  const refreshRef = useRef<() => void>(() => {})

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return
    let alive = true
    let seq = 0
    const timers: number[] = []
    const refresh = async () => {
      const token = ++seq
      try {
        const devices = await navigator.mediaDevices.enumerateDevices()
        if (!alive || token !== seq) return
        const next = pickAudioOutput(devices)
        // A removed / unplugged output clears the row; identical output keeps the same state object.
        setOutput((prev) => (sameOutput(prev, next) ? prev : next))
      } catch {
        // Transient enumeration failure: keep the last known output instead of flickering it away.
      }
    }
    const schedule = () => {
      void refresh()
      // Re-plugging a wired jack can settle a moment after `devicechange`; re-query a few times so
      // the fresh label/device appears instead of a stale cached result.
      timers.push(window.setTimeout(() => void refresh(), 250))
      timers.push(window.setTimeout(() => void refresh(), 900))
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') schedule()
    }
    refreshRef.current = () => void refresh()
    void refresh()
    navigator.mediaDevices.addEventListener?.('devicechange', schedule)
    window.addEventListener('focus', schedule)
    window.addEventListener('pageshow', schedule)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      alive = false
      for (const timer of timers) window.clearTimeout(timer)
      refreshRef.current = () => {}
      navigator.mediaDevices.removeEventListener?.('devicechange', schedule)
      window.removeEventListener('focus', schedule)
      window.removeEventListener('pageshow', schedule)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  // Re-query on play/track changes too: browsers may only expose a settled output label after the
  // user gesture that starts audio, and a wired headset re-plugged mid-session must show again.
  useEffect(() => {
    refreshRef.current()
  }, [playing, currentId])

  useEffect(() => subscribeAudioBalance(() => setBalance(getAudioBalance())), [])

  const sides = balance.monoEnabled
    ? { left: true, right: true }
    : balance.balance < -0.05
      ? { left: true, right: false }
      : balance.balance > 0.05
        ? { left: false, right: true }
        : { left: true, right: true }
  return { output, sides }
}

function BluetoothGlyph({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="m7 7 10 10-5 4V3l5 4L7 17" />
    </svg>
  )
}

/** Clear over-ear/on-ear headphones silhouette, readable at 14 px. */
function HeadphonesGlyph({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
      <rect x="2.5" y="13" width="5" height="8" rx="2.2" fill="currentColor" stroke="none" />
      <rect x="16.5" y="13" width="5" height="8" rx="2.2" fill="currentColor" stroke="none" />
    </svg>
  )
}

/** Clear pair of in-ear/TWS earbuds silhouette, readable at 14 px. */
function EarphonesGlyph({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <circle cx="7" cy="7.5" r="4.2" />
      <rect x="5.3" y="10.5" width="3.4" height="10.5" rx="1.7" />
      <circle cx="17" cy="7.5" r="4.2" />
      <rect x="15.3" y="10.5" width="3.4" height="10.5" rx="1.7" />
    </svg>
  )
}

const TrackText = memo(function TrackText({ track }: { track: Track }) {
  const t = useT()
  const { output, sides } = useAudioOutputMeta()
  const earbudLabel = sides.left && sides.right
    ? t('player.output.both')
    : sides.left
      ? t('player.output.left')
      : t('player.output.right')
  const kindLabel =
    output?.kind === 'earphones'
      ? t('player.output.earbuds')
      : output?.kind === 'headphones'
        ? t('player.output.headphones')
        : t('player.output.bluetooth')
  const showOutput = Boolean(output && (output.kind !== 'unknown' || output.bluetooth) && output.name)
  const outputTitle = output?.kind === 'unknown' ? kindLabel : `${kindLabel}: ${earbudLabel}`
  return (
    <span className="flex min-w-0 flex-1 flex-col justify-center">
      <span className="block truncate text-sm text-fg">{track.title}</span>
      <span className="block truncate text-xs text-dim">{track.artist}</span>
      {showOutput && output && (
        <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[9px] leading-none text-dim">
          {output.bluetooth && output.kind !== 'unknown' && (
            <BluetoothGlyph className="audio-bt-glyph h-3 w-3 shrink-0" />
          )}
          <span className="min-w-0 truncate" title={output.name}>{output.name}</span>
          <span aria-hidden="true" className="shrink-0 text-dim/50">·</span>
          <span className="flex shrink-0 items-center text-fg/80" title={outputTitle}>
            {output.kind === 'earphones' ? (
              <EarphonesGlyph className="h-3.5 w-3.5" />
            ) : output.kind === 'headphones' ? (
              <HeadphonesGlyph className="h-3.5 w-3.5" />
            ) : (
              <BluetoothGlyph className="h-3.5 w-3.5" />
            )}
          </span>
          <span className="sr-only">{outputTitle}</span>
        </span>
      )}
    </span>
  )
})

/**
 * The persistent Smart Bar. It keeps playback controls, progress, favorite, quick seek, queue and
 * lyrics/error recovery within reach on every screen size, while staying one compact glass row.
 */
export function PlayerBar({ hidden = false }: { hidden?: boolean }) {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const context = usePlayer((s) => s.context)
  const status = usePlayer((s) => s.status)
  const loading = usePlayer((s) => s.loading)
  const error = usePlayer((s) => s.error)
  const open = useUi((s) => s.nowPlayingOpen)
  const openNowPlaying = useUi((s) => s.openNowPlaying)
  // Listening history lives in the ui store so the profile modal can open it too.
  const queueOpen = useUi((s) => s.queueOpen)
  const lyricsOpen = useUi((s) => s.lyricsOpen)
  // Mobile: a full-screen direct chat tucks the bar away without stopping playback; it slides back
  // when the thread closes. Desktop keeps the dock visible.
  const chatThreadOpen = useUi((s) => s.chatThreadOpen)
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches,
  )
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(max-width: 767px)')
    const onChange = () => setIsMobile(media.matches)
    media.addEventListener?.('change', onChange)
    return () => media.removeEventListener?.('change', onChange)
  }, [])
  const tucked = chatThreadOpen && isMobile
  const concealed = hidden || tucked
  const [eqOpen, setEqOpen] = useState(false)
  const [speedOpen, setSpeedOpen] = useState(false)
  const [qualityOpen, setQualityOpen] = useState(false)
  const [sleepOpen, setSleepOpen] = useState(false)
  const close = useCallback(() => {
    useUi.getState().closeNowPlaying()
    useUi.getState().closeQueue()
    setEqOpen(false)
    setSpeedOpen(false)
    setQualityOpen(false)
    setSleepOpen(false)
  }, [])

  const openLyrics = useCallback(() => {
    useUi.getState().openNowPlaying()
    useUi.getState().openLyrics()
  }, [])

  // Mobile: swipe the mini-bar to change tracks without expanding the full player.
  const swipe = useSwipe({
    onSwipe: (direction) => {
      const player = usePlayer.getState()
      if (direction === 'left') player.next()
      else player.prev()
    },
  })

  if (!current) return null

  const isError = status === 'error'

  return (
    <>
      <div
        role="region"
        aria-label={t('player.region')}
        aria-busy={loading || undefined}
        aria-hidden={concealed || undefined}
        inert={concealed}
        className={`player-bar backdrop-glass bg-raised fixed inset-x-2 bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom)+0.5rem)] z-30 overflow-hidden rounded-2xl border border-line/80 shadow-[var(--shadow-player)] transition-[transform,left,bottom,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none md:bottom-3 md:left-[calc(var(--sidebar-width)+0.75rem)] md:right-3 ${
          concealed ? 'pointer-events-none translate-y-[calc(100%+1rem)] opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        {/* Soft in-card progress fill, above the card surface and below all controls. */}
        <CardProgressFill />

        {/* Error / retry state: keeps a stalled or dead stream actionable instead of just skipping. */}
        {isError && (
          <div
            role="alert"
            className="relative z-10 flex items-center justify-center gap-2 border-b border-line bg-red-500/10 px-3 py-1.5 text-xs text-fg"
          >
            <span className="min-w-0 truncate">{t(error ?? 'player.error.generic')}</span>
            <button
              type="button"
              onClick={() => usePlayer.getState().play()}
              className="shrink-0 rounded-sm border border-accent/50 bg-accent/15 px-2 py-0.5 font-medium text-accent transition-colors hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              {t('player.retry')}
            </button>
          </div>
        )}

        {/* Mobile: mini-bar. Tap to expand, swipe left/right to skip. */}
        <div
          className="relative z-10 touch-pan-y md:hidden"
          onTouchStart={swipe.onTouchStart}
          onTouchEnd={swipe.onTouchEnd}
        >
          <div className="flex items-center gap-1.5 px-3.5 py-2.5">
            <button
              type="button"
              onClick={() => {
                if (swipe.takeSwipe()) return // a swipe already changed the track
                openNowPlaying()
              }}
              aria-label={t('player.openNowPlaying')}
              className="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <Artwork track={current} className="h-11 w-11 shrink-0" />
              <TrackText track={current} />
            </button>
            <LikeButton trackId={current.id} />
            <PlayPauseButton />
          </div>
        </div>

        {/* Desktop: info | scrubber + transport + quick seek | volume + lyrics + queue. */}
        <div className="player-dock relative z-10 hidden grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-6 px-6 py-1.5 md:grid">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={openNowPlaying}
              aria-label={t('player.openNowPlaying')}
              className="player-track flex min-w-0 items-center gap-3 rounded-md p-1.5 -m-1.5 text-left transition-colors duration-150 hover:bg-fg/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
            >
              <Artwork
                track={current}
                className="h-10 w-10 shrink-0 rounded-md shadow-[0_6px_18px_-8px_rgba(0,0,0,0.9)] ring-1 ring-fg/10"
              />
              <TrackText track={current} />
            </button>
            <LikeButton trackId={current.id} size="sm" />
          </div>
          <div className="flex items-center justify-center">
            <TransportControls size="sm" showSeek />
          </div>
          <div className="flex items-center justify-end gap-1">
            <SleepTimerBadge />
            <VolumeControl />
            <span aria-hidden="true" className="mx-1.5 h-5 w-px shrink-0 bg-fg/10" />
            {/* Hub audio (cartoons, audiobooks, podcasts) has no lyrics, so the button is omitted. */}
            {context?.type !== 'hub' && (
              <IconButton
                size="sm"
                label={t('lyrics.toggle')}
                active={lyricsOpen}
                aria-pressed={lyricsOpen}
                onClick={openLyrics}
              >
                <LyricsIcon size={18} />
              </IconButton>
            )}
            <IconButton
              size="sm"
              label={t('queue.open')}
              active={queueOpen}
              aria-pressed={queueOpen}
              onClick={() => useUi.getState().openQueue()}
            >
              <ListIcon size={18} />
            </IconButton>
          </div>
        </div>

        {/* Screen-reader live status for buffering changes without visual noise. */}
        <span className="sr-only" role="status" aria-live="polite">
          {loading ? t('player.buffering') : ''}
        </span>
      </div>

      <NowPlayingModal
        open={open}
        onClose={close}
        onOpenQueue={() => useUi.getState().openQueue()}
        onOpenEq={() => setEqOpen(true)}
        onOpenQuality={() => setQualityOpen(true)}
        onOpenSleep={() => setSleepOpen(true)}
        onOpenSpeed={() => setSpeedOpen(true)}
      />
      <ToolSheet open={eqOpen} onClose={() => setEqOpen(false)} title={t('eq.title')}>
        <EqualizerPanel />
      </ToolSheet>
      <ToolSheet open={speedOpen} onClose={() => setSpeedOpen(false)} title={t('speed.title')}>
        <SpeedPanel />
      </ToolSheet>
      <ToolSheet open={qualityOpen} onClose={() => setQualityOpen(false)} title={t('quality.title')}>
        <QualityOptions onPick={() => setQualityOpen(false)} />
      </ToolSheet>
      <ToolSheet open={sleepOpen} onClose={() => setSleepOpen(false)} title={t('sleep.title')}>
        <SleepTimerOptions onPick={() => setSleepOpen(false)} />
      </ToolSheet>
      <QueueSheet open={queueOpen} onClose={() => useUi.getState().closeQueue()} />
    </>
  )
}
