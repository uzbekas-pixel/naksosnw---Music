import { useEffect, useState } from 'react'
import { useT } from '@/lib/i18n'
import { usePremium } from '@/store/premium'

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/**
 * Live Premium remaining-time readout in days, hours, minutes and seconds. The one-second clock
 * lives inside this component, so each tick re-renders only this small readout. The units share one
 * dark-glass bar with thin vertical dividers instead of separate boxes. The live seconds cell gets
 * a soft accent tint. Each value is keyed by its number, so a change replays the short slide/fade
 * tick animation, and tabular digits keep the layout steady. When the clock reaches zero it calls
 * `reconcile`, which turns Premium off through the normal gating logic.
 */
export function PremiumCountdown({ expiresAt }: { expiresAt: number }) {
  const t = useT()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const tick = () => {
      const current = Date.now()
      setNow(current)
      if (expiresAt <= current) usePremium.getState().reconcile()
    }
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [expiresAt])

  const remaining = Math.max(0, expiresAt - now)
  const days = Math.floor(remaining / DAY_MS)
  const hours = Math.floor((remaining % DAY_MS) / HOUR_MS)
  const minutes = Math.floor((remaining % HOUR_MS) / MINUTE_MS)
  const seconds = Math.floor((remaining % MINUTE_MS) / 1000)

  const units = [
    { key: 'days', value: days, label: t('premium.countdown.days'), live: false },
    { key: 'hours', value: hours, label: t('premium.countdown.hours'), live: false },
    { key: 'minutes', value: minutes, label: t('premium.countdown.minutes'), live: false },
    { key: 'seconds', value: seconds, label: t('premium.countdown.seconds'), live: true },
  ]

  return (
    <div
      role="timer"
      aria-label={t('premium.countdown.title')}
      className="relative mt-2.5 min-w-0 overflow-hidden rounded-2xl border border-white/[0.06] bg-white/[0.025]"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 w-1/4 bg-[radial-gradient(circle_at_50%_50%,rgba(168,85,247,0.16),transparent_72%)]"
      />
      <div className="relative grid min-w-0 grid-cols-4 divide-x divide-white/[0.06]">
        {units.map((unit) => (
          <div
            key={unit.key}
            className={`min-w-0 px-1 py-2 text-center sm:px-2 sm:py-2.5 ${
              unit.live ? 'bg-accent/[0.06]' : ''
            }`}
          >
            <span className="block h-6 overflow-hidden leading-6 sm:h-7 sm:leading-7">
              <span
                key={unit.value}
                className={`animate-countdown tnum tabular-nums block text-base font-semibold motion-reduce:animate-none sm:text-2xl ${
                  unit.live ? 'text-accent' : 'text-fg'
                }`}
              >
                {String(unit.value).padStart(2, '0')}
              </span>
            </span>
            <span
              className={`mt-0.5 block truncate font-mono text-[9px] uppercase tracking-[0.06em] sm:text-[10px] sm:tracking-[0.12em] ${
                unit.live ? 'text-accent/75' : 'text-dim'
              }`}
            >
              {unit.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
