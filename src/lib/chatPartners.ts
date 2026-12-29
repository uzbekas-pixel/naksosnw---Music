import type { BadgeId } from '@/lib/badges'

/** A chat contact. Only Premium members can appear in the people list. */
export interface ChatPartner {
  id: string
  name: string
  handle: string
  /** Premium status of the contact. */
  premium: boolean
  /** Badge shown beside the contact's name while Premium is active. */
  badge: BadgeId | null
}

/** True only for contacts whose Premium status is active. */
export function isPremiumPartner(partner: ChatPartner): boolean {
  return partner.premium === true
}

/**
 * Real Premium contacts. The old seeded demo directory was removed, so this starts empty and
 * the people list only shows contacts that pass `isPremiumPartner`.
 */
export const CHAT_PARTNERS: readonly ChatPartner[] = []
