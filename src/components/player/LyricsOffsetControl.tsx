import { useEffect, useId, useState } from 'react'
import { ChevronDownIcon, ChevronUpIcon } from '@/components/icons'
import { useTrackLyricsSupport } from '@/hooks/useTrackMediaSupport'
import { useT } from '@/lib/i18n'
import { readTrackSyncOffset } from '@/services/lyrics'
import { useLyricsOffset } from '@/store/lyricsOffset'
import { usePlayer } from '@/store/player'

/** Signed offset readout for the sync control, e.g. `+0.5s`, `-0.5s`, `0.0s`. */
function formatUserOffset(seconds: number): string {
  if (!Number.isFinite(seconds) || Math.abs(seconds) < 0.05) return '0.0s'
  return `${seconds > 0 ? '+' : '-'}${Math.abs(seconds).toFixed(1)}s`
}

/**
 * Compact lyrics timing-offset control for the player controls area. The `±0.5s` pill toggles a
 * `-0.5s`, `0.0s`, `+0.5s` panel that unfolds with a smooth grid-row (liquid) transition: downward
 * under the pill on desktop, upward above it in the expanded mobile lyrics view. The panel stays
 * mounted (inert while closed), so opening never shifts the page or clips the buttons, and it
 * closes automatically when the track changes.
 */
export function LyricsOffsetControl({
  className = '',
  placement = 'down',
}: {
  className?: string
  /** Where the three-button panel unfolds: below the pill (desktop) or above it (mobile). */
  placement?: 'down' | 'up'
}) {
  const t = useT()
  const currentTrack = usePlayer((s) => s.current)
  const currentId = currentTrack?.id ?? null
  const supported = useTrackLyricsSupport(currentTrack)
  const offset = useLyricsOffset((s) =>
    currentId ? (s.trackId === currentId ? s.offset : readTrackSyncOffset(currentId)) : 0,
  )
  const load = useLyricsOffset((s) => s.load)
  const nudge = useLyricsOffset((s) => s.nudge)
  const reset = useLyricsOffset((s) => s.reset)
  const controlsId = useId()
  // The panel is open only for the track it was opened on, so a track change closes it for free.
  const [openFor, setOpenFor] = useState<string | null>(null)
  const open = currentId !== null && openFor === currentId
  const expandUp = placement === 'up'

  useEffect(() => {
    load(currentId)
  }, [currentId, load])

  if (!currentId || !supported) return null

  return (
    <div
      className={`flex flex-col items-center ${expandUp ? 'flex-col-reverse' : ''} ${className}`}
    >
      <button
        type="button"
        onClick={() => setOpenFor(open ? null : currentId)}
        aria-expanded={open}
        aria-controls={controlsId}
        aria-label={t(open ? 'lyrics.offsetHide' : 'lyrics.offsetShow')}
        title={t(open ? 'lyrics.offsetHide' : 'lyrics.offsetShow')}
        className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-white/15 bg-black/45 px-2.5 text-[11px] font-medium shadow-[0_8px_24px_rgba(0,0,0,0.35)] backdrop-blur-sm transition-colors hover:border-white/30 hover:bg-black/60 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none ${
          offset !== 0 ? 'text-accent' : 'text-white/85'
        }`}
      >
        <span className="tnum leading-none">±0.5s</span>
        {expandUp ? (
          <ChevronUpIcon
            size={13}
            className={`shrink-0 transition-transform duration-200 motion-reduce:transition-none ${
              open ? 'rotate-180' : ''
            }`}
          />
        ) : (
          <ChevronDownIcon
            size={13}
            className={`shrink-0 transition-transform duration-200 motion-reduce:transition-none ${
              open ? 'rotate-180' : ''
            }`}
          />
        )}
      </button>

      {/* The height is driven by grid rows (0fr → 1fr): the panel unfolds downward or upward
          from the pill with a soft liquid ease instead of sliding sideways as a floating bar. */}
      <div
        id={controlsId}
        aria-hidden={!open}
        inert={!open}
        className={`liquid-panel grid w-full justify-items-center overflow-hidden motion-reduce:transition-none ${
          expandUp ? 'mb-1.5' : 'mt-1.5'
        } ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
      >
        <div className="min-h-0 overflow-hidden">
          <div
            role="toolbar"
            aria-label={t('lyrics.offsetLabel')}
            className="flex max-w-full items-center gap-1 rounded-full border border-white/10 bg-black/55 p-1 text-xs text-white/90 shadow-[0_8px_24px_rgba(0,0,0,0.35)] backdrop-blur-md"
          >
            <button
              type="button"
              onClick={() => nudge(currentId, -0.5)}
              aria-label={t('lyrics.offsetEarlier')}
              title={t('lyrics.offsetEarlier')}
              className="h-8 min-w-9 shrink-0 rounded-full px-2.5 text-xs font-medium text-white/90 transition-colors hover:bg-white/10 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              -0.5s
            </button>
            <button
              type="button"
              onClick={() => reset(currentId)}
              aria-label={`${t('lyrics.offsetReset')} (${formatUserOffset(offset)})`}
              title={t('lyrics.offsetReset')}
              className={`h-8 min-w-[3.4rem] shrink-0 rounded-full px-2.5 text-xs font-semibold tnum transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
                offset !== 0 ? 'text-accent' : 'text-white/80'
              }`}
            >
              {formatUserOffset(offset)}
            </button>
            <button
              type="button"
              onClick={() => nudge(currentId, 0.5)}
              aria-label={t('lyrics.offsetLater')}
              title={t('lyrics.offsetLater')}
              className="h-8 min-w-9 shrink-0 rounded-full px-2.5 text-xs font-medium text-white/90 transition-colors hover:bg-white/10 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              +0.5s
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
