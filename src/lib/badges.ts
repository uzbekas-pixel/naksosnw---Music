import type { TKey } from '@/lib/i18n'

/** The four crafted Premium name badges a user can show beside their name. */
export type BadgeId = 'pulse' | 'velvet' | 'crate' | 'aura'

/** The badge mark shown beside the current user's name: a built-in icon or a custom mini image. */
export type ActiveBadge = { kind: 'preset'; id: BadgeId } | { kind: 'custom'; url: string }

export interface BadgeMeta {
  id: BadgeId
  labelKey: TKey
  /** Tailwind classes for the pill border and text colour. */
  border: string
  color: string
  /** Inline gradient wash, independent of the accent colour. */
  bg: string
}

export const BADGES: readonly BadgeMeta[] = [
  {
    id: 'pulse',
    labelKey: 'badge.pulse',
    border: 'border-amber-300/30',
    color: 'text-amber-100',
    bg: 'linear-gradient(90deg, rgba(251,191,36,0.22), rgba(244,63,94,0.18))',
  },
  {
    id: 'velvet',
    labelKey: 'badge.velvet',
    border: 'border-fuchsia-300/30',
    color: 'text-fuchsia-100',
    bg: 'linear-gradient(90deg, rgba(217,70,239,0.24), rgba(236,72,153,0.18))',
  },
  {
    id: 'crate',
    labelKey: 'badge.crate',
    border: 'border-emerald-300/30',
    color: 'text-emerald-100',
    bg: 'linear-gradient(90deg, rgba(52,211,153,0.22), rgba(163,230,53,0.16))',
  },
  {
    id: 'aura',
    labelKey: 'badge.aura',
    border: 'border-sky-300/30',
    color: 'text-sky-100',
    bg: 'linear-gradient(90deg, rgba(56,189,248,0.22), rgba(99,102,241,0.2))',
  },
]

export const BADGE_META: Record<BadgeId, BadgeMeta> = Object.fromEntries(
  BADGES.map((badge) => [badge.id, badge]),
) as Record<BadgeId, BadgeMeta>

/** True when a value is one of the built-in Premium badge ids. */
export function isBadgeId(value: unknown): value is BadgeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(BADGE_META, value)
}
