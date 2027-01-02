import type { ActiveBadge } from '@/lib/badges'
import type { UserProfile } from '@/services/profiles'

/** A chat contact built from a public profile row. */
export interface ChatPartner {
  id: string
  name: string
  handle: string
  avatarUrl: string | null
  /** True while the profile's synced Premium expiry is still in the future. */
  premium: boolean
  /** Badge shown beside the contact's name while Premium is active. */
  badge: ActiveBadge | null
}

/** Convert a public profile row into the shape the chat UI renders. */
export function profileToChatPartner(profile: UserProfile): ChatPartner {
  const handle = profile.username?.trim() ?? ''
  const name = profile.displayName?.trim() || handle || 'User'
  return {
    id: profile.id,
    name,
    handle,
    avatarUrl: profile.avatarUrl,
    premium: profile.premiumUntil != null && profile.premiumUntil > Date.now(),
    badge: profile.badge ?? null,
  }
}
