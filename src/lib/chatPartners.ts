import type { BadgeId } from '@/lib/badges'

/** A chat contact. Premium members can message other Premium contacts only. */
export interface ChatPartner {
  id: string
  name: string
  handle: string
  /** Premium status of the contact. */
  premium: boolean
  /** Badge shown beside the contact's name while Premium is active. */
  badge: BadgeId | null
}

/** Local contacts: two Premium members and one free account, so gating is easy to test. */
export const CHAT_PARTNERS: readonly ChatPartner[] = [
  { id: 'aria', name: 'Aria Vale', handle: 'ariavale', premium: true, badge: 'aura' },
  { id: 'nova', name: 'Nova Lane', handle: 'novalane', premium: true, badge: 'pulse' },
  { id: 'mira', name: 'Mira Sol', handle: 'mirasol', premium: false, badge: null },
]
