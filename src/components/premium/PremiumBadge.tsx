import { useState } from 'react'
import { BADGE_META, type ActiveBadge, type BadgeId } from '@/lib/badges'
import { useT } from '@/lib/i18n'

/** One hand-drawn mark per badge: waveform, velvet ribbon, crate and aura orbit. */
function Glyph({ id }: { id: BadgeId }) {
  if (id === 'pulse') {
    return (
      <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M1.5 8h2l1.5-4 2 8 2-5.5 1.5 1.5h4" />
      </svg>
    )
  }
  if (id === 'velvet') {
    return (
      <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 13C4.5 10.8 3 8.8 3 6.6A2.6 2.6 0 0 1 8 5a2.6 2.6 0 0 1 5 1.6C13 8.8 11.5 10.8 8 13Z" />
        <path d="M5 8.5c1 .8 2 1.2 3 1.2s2-.4 3-1.2" />
      </svg>
    )
  }
  if (id === 'crate') {
    return (
      <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2.5" y="4.5" width="11" height="8" rx="1.2" />
        <path d="M2.5 8h11M6.2 4.5v8M9.8 4.5v8" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="1.7" fill="currentColor" stroke="none" />
      <path d="M2.2 8c1.4-2.6 3.3-4 5.8-4s4.4 1.4 5.8 4c-1.4 2.6-3.3 4-5.8 4S3.6 10.6 2.2 8Z" />
    </svg>
  )
}

/**
 * Compact circular Premium name badge. The neutral translucent disc blends with any surface, and
 * its fixed size keeps it clean beside a user name without horizontal overflow on narrow phones.
 * The badge name is still exposed through `aria-label` and `title`.
 */
export function PremiumBadge({ id, className = '' }: { id: BadgeId; className?: string }) {
  const t = useT()
  const meta = BADGE_META[id]
  const label = t(meta.labelKey)
  return (
    <span
      role="img"
      title={label}
      aria-label={label}
      data-badge={id}
      className={`premium-badge inline-grid h-5 w-5 shrink-0 place-items-center ${className}`}
    >
      <Glyph id={id} />
    </span>
  )
}

/**
 * Renders the current user's active badge: a built-in icon mark or the custom mini image at the
 * same fixed 20 px size. A broken custom image falls back to the default aura mark.
 */
export function ActiveBadgeMark({ badge, className = '' }: { badge: ActiveBadge; className?: string }) {
  const t = useT()
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  if (badge.kind === 'preset') return <PremiumBadge id={badge.id} className={className} />
  if (failedUrl === badge.url) return <PremiumBadge id="aura" className={className} />
  const label = t('premium.badge.custom')
  return (
    <img
      src={badge.url}
      alt={label}
      title={label}
      onError={() => setFailedUrl(badge.url)}
      className={`h-5 w-5 shrink-0 rounded-full bg-fg/[0.05] object-cover ring-1 ring-fg/15 ${className}`}
    />
  )
}
