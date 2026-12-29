import { useRef, type ReactNode } from 'react'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { ChevronDownIcon, LyricsIcon } from '@/components/icons'
import { CheckIcon, EqualizerIcon, GaugeIcon, MoonIcon, QualityIcon, VideoIcon } from '@/components/icons-extra'
import { IconButton } from '@/components/ui/IconButton'
import { useT, type TKey } from '@/lib/i18n'
import { useSettings, type AudioQuality } from '@/store/settings'
import { useSleepTimer } from '@/store/sleepTimer'
import { LyricsOffsetControl } from './LyricsOffsetControl'

/** Minimal bottom sheet shared by the in-player tools (equalizer, quality, sleep). */
export function ToolSheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
}) {
  const t = useT()
  const sheetRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open, sheetRef)
  return (
    <div
      ref={sheetRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={`fixed inset-0 z-[70] overflow-hidden ${open ? '' : 'pointer-events-none'}`}
      inert={!open}
    >
      <div
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-300 ease-out motion-reduce:transition-none ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className={`pb-safe absolute inset-x-0 bottom-0 mx-auto flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-md border-t border-line bg-raised shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-medium uppercase tracking-wider text-fg">{title}</h2>
          <IconButton label={t('action.close')} size="sm" onClick={onClose}>
            <ChevronDownIcon size={20} />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  )
}

const QUALITY_OPTIONS: { value: AudioQuality; labelKey: TKey; badgeKey: TKey }[] = [
  { value: 'normal', labelKey: 'quality.normal', badgeKey: 'quality.badge.normal' },
  { value: 'high', labelKey: 'quality.high', badgeKey: 'quality.badge.high' },
  { value: 'lossless', labelKey: 'quality.lossless', badgeKey: 'quality.badge.lossless' },
]

/** Normal / High / Lossless picker, shown inside the quality sheet. */
export function QualityOptions({ onPick }: { onPick?: () => void }) {
  const t = useT()
  const quality = useSettings((s) => s.quality)
  const setQuality = useSettings((s) => s.setQuality)

  return (
    <div className="space-y-1">
      {QUALITY_OPTIONS.map((option) => {
        const active = option.value === quality
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => {
              setQuality(option.value)
              onPick?.()
            }}
            className={`flex w-full items-center justify-between rounded-sm px-3 py-2.5 text-left text-sm transition-colors ${
              active ? 'bg-raised-2 text-fg' : 'text-dim hover:bg-raised-2 hover:text-fg'
            }`}
          >
            <span>{t(option.labelKey)}</span>
            {active && <CheckIcon size={16} className="text-accent" />}
          </button>
        )
      })}
    </div>
  )
}

function ToolButton({
  icon,
  ariaLabel,
  active = false,
  pressed,
  disabled = false,
  onClick,
}: {
  icon: ReactNode
  ariaLabel: string
  active?: boolean
  /** Set for a two-state toggle so assistive tech announces the on/off state. */
  pressed?: boolean
  /** Dimmed and non-interactive on mobile (for example lyrics on short / Hub tracks). */
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      aria-disabled={disabled || undefined}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      title={ariaLabel}
      className={`grid min-h-11 min-w-0 flex-1 place-items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 motion-reduce:transition-none ${
        disabled
          ? 'pointer-events-none border-white/[0.05] bg-white/[0.02] text-dim opacity-40'
          : active
            ? 'border-accent/35 bg-accent/10 text-accent'
            : 'border-white/[0.08] bg-white/[0.03] text-dim hover:border-white/15 hover:bg-white/[0.06] hover:text-fg'
      }`}
    >
      {icon}
    </button>
  )
}

/** Shared state behind the quick-access tools: the active flags and the quality badge label. */
function useToolState() {
  const t = useT()
  const quality = useSettings((s) => s.quality)
  const eqPreset = useSettings((s) => s.eqPreset)
  const vibePreset = useSettings((s) => s.vibePreset)
  const sleepPreset = useSleepTimer((s) => s.preset)
  const qualityBadge = t(QUALITY_OPTIONS.find((o) => o.value === quality)?.badgeKey ?? 'quality.badge.high')
  return { t, eqPreset, vibePreset, sleepPreset, qualityBadge }
}

/** Quick-access utilities pinned under the transport controls in the full-screen player (mobile). */
export function PlayerToolRow({
  onOpenEq,
  onOpenQuality,
  onOpenSleep,
  onOpenSpeed,
  lyricsOpen,
  onToggleLyrics,
  hideLyrics = false,
  lyricsDisabled = false,
  hasVideo = false,
  videoMode = false,
  onToggleVideo,
  section = 'all',
}: {
  onOpenEq: () => void
  onOpenQuality: () => void
  onOpenSleep: () => void
  onOpenSpeed: () => void
  lyricsOpen: boolean
  onToggleLyrics: () => void
  /** Hub audio has no lyrics, so the lyrics pill is omitted and the row re-centres. */
  hideLyrics?: boolean
  /** Short / preview and Hub tracks keep the mobile lyrics pill visible but dimmed and disabled. */
  lyricsDisabled?: boolean
  /** True when the current track has a verified clip, so the video action is shown. */
  hasVideo?: boolean
  videoMode?: boolean
  onToggleVideo?: () => void
  /** Render both rows, only the top primary row, or only the bottom quality/sleep row. */
  section?: 'all' | 'primary' | 'secondary'
}) {
  const { t, eqPreset, vibePreset, sleepPreset, qualityBadge } = useToolState()
  const showPrimary = section !== 'secondary'
  const showSecondary = section !== 'primary'
  const showLyrics = !hideLyrics
  const withVideo = Boolean(hasVideo && onToggleVideo)
  // 4 pills fill the row; 3 use the standard centred width; 2 sit in a narrower centred group so
  // the remaining controls stay balanced with no empty gap where the lyrics pill was.
  const pillCount = 1 + (withVideo ? 1 : 0) + (showLyrics ? 1 : 0) + 1
  const rowClass =
    pillCount >= 4
      ? 'flex min-w-0 items-stretch gap-1.5'
      : pillCount === 3
        ? 'mx-auto flex w-[86%] max-w-[17rem] min-w-0 items-stretch gap-1.5'
        : 'mx-auto flex w-[58%] max-w-[11.5rem] min-w-0 items-stretch gap-1.5'

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-2 px-2 py-1">
      {/* Row 1 — each primary control has its own individual pill border; no shared outer frame.
          With a clip and lyrics the row spans the full width (4 pills); fewer pills use a
          narrower, centred layout so it never looks empty or unbalanced. */}
      {showPrimary && (
      <div className={rowClass}>
        <ToolButton
          icon={<EqualizerIcon size={22} />}
          ariaLabel={t('eq.title')}
          active={eqPreset !== 'flat'}
          pressed={eqPreset !== 'flat'}
          onClick={onOpenEq}
        />
        {withVideo && onToggleVideo && (
          <ToolButton
            icon={<VideoIcon size={22} />}
            ariaLabel={t('player.video')}
            active={videoMode}
            pressed={videoMode}
            onClick={onToggleVideo}
          />
        )}
        {showLyrics && (
          <ToolButton
            icon={<LyricsIcon size={22} />}
            ariaLabel={t('lyrics.toggle')}
            active={lyricsOpen && !lyricsDisabled}
            pressed={lyricsOpen && !lyricsDisabled}
            disabled={lyricsDisabled}
            onClick={onToggleLyrics}
          />
        )}
        <ToolButton
          icon={<GaugeIcon size={22} />}
          ariaLabel={t('speed.open')}
          active={vibePreset !== 'normal'}
          pressed={vibePreset !== 'normal'}
          onClick={onOpenSpeed}
        />
      </div>
      )}
      {/* Row 2 — sound quality and sleep timer, each with its own individual pill border. */}
      {showSecondary && (
      <div className="mx-auto flex w-2/3 items-stretch gap-1.5">
        <ToolButton
          icon={<QualityIcon size={22} />}
          ariaLabel={`${t('quality.title')}: ${qualityBadge}`}
          onClick={onOpenQuality}
        />
        <ToolButton
          icon={<MoonIcon size={22} />}
          ariaLabel={t('sleep.open')}
          active={sleepPreset !== 'off'}
          pressed={sleepPreset !== 'off'}
          onClick={onOpenSleep}
        />
      </div>
      )}
    </div>
  )
}

/**
 * Desktop artwork overlay tools: equalizer, speed, sound quality and sleep timer, plus the
 * `±0.5s` lyrics timing-offset control. Revealed by hovering/focusing the cover (or tapping it),
 * so the desktop sheet stays clear at the bottom. Mobile tools live in the inline tool rows.
 */
export function PlayerCoverTools({
  onOpenEq,
  onOpenQuality,
  onOpenSleep,
  onOpenSpeed,
  hideLyricsOffset = false,
}: {
  onOpenEq: () => void
  onOpenQuality: () => void
  onOpenSleep: () => void
  onOpenSpeed: () => void
  /** Hub audio has no synced lyrics, so the timing-offset control is skipped. */
  hideLyricsOffset?: boolean
}) {
  const { t, eqPreset, vibePreset, sleepPreset, qualityBadge } = useToolState()

  const tools = [
    { icon: <EqualizerIcon size={20} />, label: t('eq.title'), active: eqPreset !== 'flat', pressed: false, onClick: onOpenEq },
    { icon: <GaugeIcon size={20} />, label: t('speed.open'), active: vibePreset !== 'normal', pressed: false, onClick: onOpenSpeed },
    { icon: <QualityIcon size={20} />, label: `${t('quality.title')}: ${qualityBadge}`, active: false, pressed: false, onClick: onOpenQuality },
    { icon: <MoonIcon size={20} />, label: t('sleep.open'), active: sleepPreset !== 'off', pressed: false, onClick: onOpenSleep },
  ]

  return (
    <div className="flex max-w-full flex-col items-center gap-2">
      <div className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.07] p-1.5 shadow-[0_8px_32px_rgba(0,0,0,0.35)] backdrop-blur-sm">
        {tools.map((tool) => (
          <button
            key={tool.label}
            type="button"
            onClick={tool.onClick}
            aria-label={tool.label}
            aria-pressed={tool.pressed ? tool.active : undefined}
            title={tool.label}
            className={`grid h-11 w-11 place-items-center rounded-full border transition-all duration-200 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
              tool.active
                ? 'border-accent/50 bg-accent/20 text-accent shadow-[0_0_18px_color-mix(in_srgb,var(--color-accent)_35%,transparent)]'
                : 'border-white/10 bg-white/5 text-white/85 hover:border-white/25 hover:bg-white/15 hover:text-white hover:shadow-[0_0_18px_rgba(255,255,255,0.18)]'
            }`}
          >
            {tool.icon}
          </button>
        ))}
      </div>
      {!hideLyricsOffset && (
        <div className="flex h-[5.25rem] w-full items-start justify-center">
          <LyricsOffsetControl placement="down" />
        </div>
      )}
    </div>
  )
}
