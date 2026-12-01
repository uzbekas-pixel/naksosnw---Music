import type { ReactNode } from 'react'
import { ChevronDownIcon, LyricsIcon } from '@/components/icons'
import { CheckIcon, EqualizerIcon, GaugeIcon, MoonIcon, QualityIcon } from '@/components/icons-extra'
import { IconButton } from '@/components/ui/IconButton'
import { useT, type TKey } from '@/lib/i18n'
import { useSettings, type AudioQuality } from '@/store/settings'
import { useSleepTimer } from '@/store/sleepTimer'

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
  return (
    <div className={`fixed inset-0 z-[70] ${open ? '' : 'pointer-events-none'}`} inert={!open}>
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
  onClick,
}: {
  icon: ReactNode
  ariaLabel: string
  active?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      title={ariaLabel}
      className={`grid flex-1 place-items-center rounded-sm py-3 transition-colors ${
        active ? 'text-accent' : 'text-dim hover:text-fg'
      }`}
    >
      {icon}
    </button>
  )
}

/** Quick-access utilities pinned under the transport controls in the full-screen player. */
export function PlayerToolRow({
  onOpenEq,
  onOpenQuality,
  onOpenSleep,
  onOpenSpeed,
  lyricsOpen,
  onToggleLyrics,
}: {
  onOpenEq: () => void
  onOpenQuality: () => void
  onOpenSleep: () => void
  onOpenSpeed: () => void
  lyricsOpen: boolean
  onToggleLyrics: () => void
}) {
  const t = useT()
  const quality = useSettings((s) => s.quality)
  const eqPreset = useSettings((s) => s.eqPreset)
  const vibePreset = useSettings((s) => s.vibePreset)
  const sleepPreset = useSleepTimer((s) => s.preset)

  const qualityBadge = t(QUALITY_OPTIONS.find((o) => o.value === quality)?.badgeKey ?? 'quality.badge.high')

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-1 px-2 py-1">
      {/* Row 1 — the three primary tools. */}
      <div className="flex items-stretch gap-1">
        <ToolButton
          icon={<EqualizerIcon size={22} />}
          ariaLabel={t('eq.title')}
          active={eqPreset !== 'flat'}
          onClick={onOpenEq}
        />
        <ToolButton
          icon={<LyricsIcon size={22} />}
          ariaLabel={t('lyrics.toggle')}
          active={lyricsOpen}
          onClick={onToggleLyrics}
        />
        <ToolButton
          icon={<GaugeIcon size={22} />}
          ariaLabel={t('speed.open')}
          active={vibePreset !== 'normal'}
          onClick={onOpenSpeed}
        />
      </div>
      {/* Row 2 — two secondary tools, centred and the same width as the row above. */}
      <div className="mx-auto flex w-2/3 items-stretch gap-1">
        <ToolButton
          icon={<QualityIcon size={22} />}
          ariaLabel={`${t('quality.title')}: ${qualityBadge}`}
          onClick={onOpenQuality}
        />
        <ToolButton
          icon={<MoonIcon size={22} />}
          ariaLabel={t('sleep.open')}
          active={sleepPreset !== 'off'}
          onClick={onOpenSleep}
        />
      </div>
    </div>
  )
}
