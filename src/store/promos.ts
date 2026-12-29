import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { TKey } from '@/lib/i18n'
import { currentScope } from '@/lib/accountScope'
import { usePremium } from '@/store/premium'

/** One promo code managed by an admin. Shared on this device by every account. */
export interface PromoCode {
  id: string
  /** Normalized uppercase code string. */
  code: string
  /** Premium days granted by one redemption. */
  days: number
  /** Maximum redemptions, or null for unlimited. */
  maxUses: number | null
  /** Expiry timestamp (epoch ms), or null for no expiry. */
  expiresAt: number | null
  usedCount: number
  disabled: boolean
  createdAt: number
  /** Account scopes (or `guest`) that already redeemed this code. */
  redeemedBy: string[]
}

export type PromoStatus = 'active' | 'disabled' | 'expired' | 'limit'

export function normalizePromoCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '')
}

/** Current lifecycle status of a promo code. */
export function promoStatus(promo: PromoCode, now: number): PromoStatus {
  if (promo.disabled) return 'disabled'
  if (promo.expiresAt != null && promo.expiresAt <= now) return 'expired'
  if (promo.maxUses != null && promo.usedCount >= promo.maxUses) return 'limit'
  return 'active'
}

export interface PromoCreateInput {
  code: string
  days: number
  maxUses: number | null
  expiresAt: number | null
}

type CreateResult =
  | { ok: true; promo: PromoCode }
  | { ok: false; error: TKey }

type RedeemResult =
  | { ok: true; days: number; expiresAt: number }
  | { ok: false; error: TKey }

interface PromoState {
  promos: PromoCode[]
  createPromo: (input: PromoCreateInput) => CreateResult
  toggleDisabled: (id: string) => void
  deletePromo: (id: string) => void
  redeemPromo: (rawCode: string) => RedeemResult
}

const STORAGE_KEY = 'monolith:promo-codes'
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,23}$/

export const usePromos = create<PromoState>()(
  persist(
    (set, get) => ({
      promos: [],
      createPromo: (input) => {
        const code = normalizePromoCode(input.code)
        if (!code) return { ok: false, error: 'admin.promo.error.codeRequired' }
        if (!CODE_PATTERN.test(code)) return { ok: false, error: 'admin.promo.error.codeFormat' }
        if (get().promos.some((promo) => promo.code === code)) {
          return { ok: false, error: 'admin.promo.error.codeExists' }
        }
        if (!Number.isInteger(input.days) || input.days < 1 || input.days > 3650) {
          return { ok: false, error: 'admin.promo.error.days' }
        }
        if (input.maxUses != null && (!Number.isInteger(input.maxUses) || input.maxUses < 1 || input.maxUses > 100000)) {
          return { ok: false, error: 'admin.promo.error.maxUses' }
        }
        const promo: PromoCode = {
          id: `promo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          code,
          days: input.days,
          maxUses: input.maxUses,
          expiresAt: input.expiresAt,
          usedCount: 0,
          disabled: false,
          createdAt: Date.now(),
          redeemedBy: [],
        }
        set((state) => ({ promos: [promo, ...state.promos] }))
        return { ok: true, promo }
      },
      toggleDisabled: (id) =>
        set((state) => ({
          promos: state.promos.map((promo) =>
            promo.id === id ? { ...promo, disabled: !promo.disabled } : promo,
          ),
        })),
      deletePromo: (id) =>
        set((state) => ({ promos: state.promos.filter((promo) => promo.id !== id) })),
      redeemPromo: (rawCode) => {
        const code = normalizePromoCode(rawCode)
        if (!code) return { ok: false, error: 'premium.redeem.error.missing' }
        const promo = get().promos.find((item) => item.code === code)
        if (!promo) return { ok: false, error: 'premium.redeem.error.notFound' }
        const now = Date.now()
        const status = promoStatus(promo, now)
        if (status === 'disabled') return { ok: false, error: 'premium.redeem.error.inactive' }
        if (status === 'expired') return { ok: false, error: 'premium.redeem.error.expired' }
        if (status === 'limit') return { ok: false, error: 'premium.redeem.error.limit' }
        const scope = currentScope()
        if (promo.redeemedBy.includes(scope)) return { ok: false, error: 'premium.redeem.error.used' }
        set((state) => ({
          promos: state.promos.map((item) =>
            item.id === promo.id
              ? { ...item, usedCount: item.usedCount + 1, redeemedBy: [...item.redeemedBy, scope] }
              : item,
          ),
        }))
        const expiresAt = usePremium.getState().grantPremium(promo.days)
        return { ok: true, days: promo.days, expiresAt }
      },
    }),
    { name: STORAGE_KEY, version: 1 },
  ),
)

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) void usePromos.persist.rehydrate()
  })
}
