import { useState } from 'react'
import { UserIcon } from '@/components/icons-extra'

interface Props {
  /** Seed for the generated initial avatar (display name or email). */
  name: string
  /** Remote avatar (e.g. Google `avatar_url`); when set it wins over the generated swatch. */
  avatarUrl?: string | null
  /** Sizing + shape (e.g. "h-9 w-9 rounded-full text-sm"). */
  className?: string
  iconSize?: number
}

/** Gradient pairs for the generated initial avatar, picked deterministically from the seed. */
const GRADIENTS: readonly (readonly [string, string])[] = [
  ['#8B5CF6', '#22D3EE'],
  ['#F97316', '#EC4899'],
  ['#10B981', '#06B6D4'],
  ['#EF4444', '#F59E0B'],
  ['#2563EB', '#8B5CF6'],
  ['#84CC16', '#14B8A6'],
  ['#F43F5E', '#A855F7'],
  ['#0EA5E9', '#6366F1'],
]

/** Stable hash → gradient, so a given user always keeps the same swatch. */
function gradient(seed: string): string {
  const key = seed.trim().toLocaleLowerCase() || 'guest'
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  const [from, to] = GRADIENTS[hash % GRADIENTS.length]
  return `linear-gradient(135deg, ${from}, ${to})`
}

/** Renders the account avatar: remote image → generated gradient swatch with the initial. */
export function ProfileAvatar({ name, avatarUrl, className = '', iconSize = 20 }: Props) {
  // Remember which URL failed, so a new URL (for example after an admin uploads a new photo) is retried.
  const [failedUrl, setFailedUrl] = useState<string | null>(null)

  const rawUrl = avatarUrl?.trim() ?? ''
  // Accept only image-capable URLs; malformed or unsupported values fall back to the initials.
  const url = /^(https?:|data:image\/|blob:)/i.test(rawUrl) ? rawUrl : ''
  if (url && failedUrl !== url) {
    // `no-referrer` keeps Google-hosted avatars loading when the app sends a referrer.
    return (
      <img
        src={url}
        alt=""
        decoding="async"
        draggable={false}
        referrerPolicy="no-referrer"
        onError={() => setFailedUrl(url)}
        className={`object-cover ${className}`}
      />
    )
  }

  const initial = name.trim().charAt(0).toLocaleUpperCase()
  return (
    <span
      aria-hidden="true"
      className={`grid place-items-center font-semibold text-white ${className}`}
      style={{ backgroundImage: gradient(name) }}
    >
      {initial || <UserIcon size={iconSize} />}
    </span>
  )
}
