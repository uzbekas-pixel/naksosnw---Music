import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange, scopedKey } from '@/lib/accountScope'
import type { ActiveBadge, BadgeId } from '@/lib/badges'
import { syncProfileBadge, syncProfilePremium } from '@/services/profiles'
import { useAuth } from '@/store/auth'

const DAY_MS = 24 * 60 * 60 * 1000

interface PremiumState {
  /** Premium access is active only while a redeemed promo code still has time left. */
  active: boolean
  /** End of promo-granted Premium access (epoch ms), or null when inactive. */
  expiresAt: number | null
  /** Chosen built-in name badge; only shown while Premium is active. */
  badge: BadgeId | null
  /** Chosen custom mini image badge (data URL); takes priority over the built-in badge. */
  customBadge: string | null
  /** Extend Premium by `days`, stacking on any remaining time. Returns the new expiry. */
  grantPremium: (days: number) => number
  /** Turn Premium off when its promo-granted time has run out. */
  reconcile: () => void
  /** End active Premium on purpose (confirmed by the user). */
  cancelPremium: () => void
  setBadge: (badge: BadgeId | null) => void
  setCustomBadge: (customBadge: string | null) => void
}

const STORAGE_KEY = 'monolith:premium'

export const usePremium = create<PremiumState>()(
  persist(
    (set, get) => ({
      active: false,
      expiresAt: null,
      badge: null,
      customBadge: null,
      grantPremium: (days) => {
        const now = Date.now()
        const current = get().expiresAt
        const base = current != null && current > now ? current : now
        const expiresAt = base + Math.max(0, days) * DAY_MS
        set({ active: true, expiresAt })
        return expiresAt
      },
      reconcile: () => {
        const { active, expiresAt } = get()
        // Active Premium must always come from a redeemed promo code with time left.
        if (active && (expiresAt == null || expiresAt <= Date.now())) {
          set({ active: false, expiresAt: null })
        }
      },
      cancelPremium: () => set({ active: false, expiresAt: null }),
      // Picking a built-in badge (or none) clears the custom image.
      setBadge: (badge) => set({ badge, customBadge: null }),
      setCustomBadge: (customBadge) => set({ customBadge }),
    }),
    {
      name: STORAGE_KEY,
      storage: createScopedStorage(() => localStorage),
      version: 3,
      migrate: (persisted) => {
        const old = persisted as Partial<PremiumState> | undefined
        const expiresAt = old?.expiresAt ?? null
        // Access must come from a promo code with time left; old demo switches stay off.
        const active = Boolean(old?.active) && expiresAt != null && expiresAt > Date.now()
        return { ...old, active, expiresAt: active ? expiresAt : null } as PremiumState
      },
    },
  ),
)

// Mirror the signed-in account's Premium expiry into its public profile row so the Premium-only
// chat directory can find it. Called when Premium changes and when the signed-in account changes.
let lastPremiumSync = ''
function syncPremiumToProfile(): void {
  const userId = useAuth.getState().userId
  if (!userId) return
  const { active, expiresAt } = usePremium.getState()
  const until = active && expiresAt != null && expiresAt > Date.now() ? expiresAt : null
  const key = `${userId}:${until ?? ''}`
  if (key === lastPremiumSync) return
  lastPremiumSync = key
  void syncProfilePremium(userId, until)
}

// Mirror the active badge selection (preset or custom image) into the public profile row so other
// users see it in chat, presence and profile views. Cleared when Premium is inactive.
let lastBadgeSync = ''
function syncBadgeToProfile(): void {
  const userId = useAuth.getState().userId
  if (!userId) return
  const { active, expiresAt, badge, customBadge } = usePremium.getState()
  const live = active && expiresAt != null && expiresAt > Date.now()
  const next = live ? { badgeId: badge, customBadge } : { badgeId: null, customBadge: null }
  const key = `${userId}:${next.badgeId ?? ''}:${next.customBadge ?? ''}`
  if (key === lastBadgeSync) return
  lastBadgeSync = key
  void syncProfileBadge(userId, next)
}

// Turn Premium off everywhere as soon as its promo-granted time runs out.
usePremium.persist.onFinishHydration(() => {
  usePremium.getState().reconcile()
  syncPremiumToProfile()
  syncBadgeToProfile()
})
usePremium.getState().reconcile()
usePremium.subscribe((state, prev) => {
  if (state.active !== prev.active || state.expiresAt !== prev.expiresAt) {
    lastPremiumSync = ''
    syncPremiumToProfile()
  }
  if (
    state.active !== prev.active ||
    state.expiresAt !== prev.expiresAt ||
    state.badge !== prev.badge ||
    state.customBadge !== prev.customBadge
  ) {
    lastBadgeSync = ''
    syncBadgeToProfile()
  }
})
useAuth.subscribe((state, prev) => {
  if (state.userId !== prev.userId) {
    lastPremiumSync = ''
    lastBadgeSync = ''
    syncPremiumToProfile()
    syncBadgeToProfile()
  }
})

// Each account keeps its own Premium state and badge choice.
onScopeChange(() => {
  usePremium.setState({ active: false, expiresAt: null, badge: null, customBadge: null })
  void usePremium.persist.rehydrate()
})

if (typeof window !== 'undefined') {
  window.setInterval(() => {
    usePremium.getState().reconcile()
    syncPremiumToProfile()
    syncBadgeToProfile()
  }, 60000)
  window.addEventListener('storage', (e) => {
    if (e.key === scopedKey(STORAGE_KEY)) void usePremium.persist.rehydrate()
  })
}

/** The badge to show beside the current user's name, or null when Premium is off. */
export function useActiveBadge(): ActiveBadge | null {
  const active = usePremium((s) => s.active)
  const badge = usePremium((s) => s.badge)
  const customBadge = usePremium((s) => s.customBadge)
  if (!active) return null
  if (customBadge) return { kind: 'custom', url: customBadge }
  return badge ? { kind: 'preset', id: badge } : null
}
