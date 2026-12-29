import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { TKey } from '@/lib/i18n'
import { currentScope } from '@/lib/accountScope'
import { supabase, isCloudEnabled } from '@/lib/supabase'
import { useAuth } from '@/store/auth'
import { usePremium } from '@/store/premium'

/** One promo code managed by an admin. Shared across devices when cloud is on. */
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
  redeemPromo: (rawCode: string) => Promise<RedeemResult>
  /** Pull the shared codes from Supabase (no-op when cloud is off). */
  pullPromos: () => Promise<void>
}

const STORAGE_KEY = 'monolith:promo-codes'
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,23}$/

/** Map a Supabase row to a PromoCode. */
function rowToPromo(row: Record<string, unknown>): PromoCode {
  return {
    id: String(row.id),
    code: String(row.code),
    days: Number(row.days),
    maxUses: row.max_uses == null ? null : Number(row.max_uses),
    expiresAt: row.expires_at == null ? null : Number(row.expires_at),
    usedCount: Number(row.used_count ?? 0),
    disabled: Boolean(row.disabled),
    createdAt: Number(row.created_at),
    redeemedBy: Array.isArray(row.redeemed_by) ? (row.redeemed_by as string[]) : [],
  }
}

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
        // Push to the shared store when cloud is configured (best-effort; errors are logged).
        if (isCloudEnabled && supabase) {
          void supabase
            .from('promo_codes')
            .insert({
              id: promo.id,
              code: promo.code,
              days: promo.days,
              max_uses: promo.maxUses,
              expires_at: promo.expiresAt,
              used_count: promo.usedCount,
              disabled: promo.disabled,
              created_at: promo.createdAt,
              redeemed_by: promo.redeemedBy,
            })
            .then(({ error }) => {
              if (error) console.warn('[promos] cloud create failed', error.message)
            })
        }
        return { ok: true, promo }
      },
      toggleDisabled: (id) => {
        let nextDisabled: boolean | null = null
        set((state) => ({
          promos: state.promos.map((promo) => {
            if (promo.id !== id) return promo
            nextDisabled = !promo.disabled
            return { ...promo, disabled: nextDisabled }
          }),
        }))
        if (isCloudEnabled && supabase && nextDisabled != null) {
          void supabase
            .from('promo_codes')
            .update({ disabled: nextDisabled })
            .eq('id', id)
            .then(({ error }) => {
              if (error) console.warn('[promos] cloud toggle failed', error.message)
            })
        }
      },
      deletePromo: (id) => {
        set((state) => ({ promos: state.promos.filter((promo) => promo.id !== id) }))
        if (isCloudEnabled && supabase) {
          void supabase
            .from('promo_codes')
            .delete()
            .eq('id', id)
            .then(({ error }) => {
              if (error) console.warn('[promos] cloud delete failed', error.message)
            })
        }
      },
      redeemPromo: async (rawCode) => {
        const code = normalizePromoCode(rawCode)
        if (!code) return { ok: false, error: 'premium.redeem.error.missing' }

        // Shared path: validate and redeem through Supabase so it works across devices.
        if (isCloudEnabled && supabase) {
          try {
            // Make sure we have the latest codes before deciding "not found".
            await get().pullPromos()
            const { data, error } = await supabase.rpc('redeem_promo_code', {
              p_code: code,
              p_scope: currentScope(),
            })
            if (error) throw error
            const row = Array.isArray(data) ? data[0] : data
            if (row && row.ok === true) {
              const days = Number(row.days)
              await get().pullPromos()
              const expiresAt = usePremium.getState().grantPremium(days)
              return { ok: true, days, expiresAt }
            }
            const err = String(row?.error ?? 'notFound')
            // A definitive cloud answer (not a missing table / network error) is authoritative.
            if (err !== 'notFound') {
              const key =
                err === 'inactive'
                  ? 'premium.redeem.error.inactive'
                  : err === 'expired'
                    ? 'premium.redeem.error.expired'
                    : err === 'limit'
                      ? 'premium.redeem.error.limit'
                      : err === 'used'
                        ? 'premium.redeem.error.used'
                        : 'premium.redeem.error.notFound'
              return { ok: false, error: key as TKey }
            }
            // notFound in cloud: fall through to local fallback in case the code is device-local.
          } catch (err) {
            console.warn('[promos] cloud redeem unavailable; using local fallback', err)
          }
        }

        // Local fallback (no cloud configured).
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
      pullPromos: async () => {
        if (!isCloudEnabled || !supabase) return
        const { data, error } = await supabase.from('promo_codes').select('*')
        if (error) {
          console.warn('[promos] cloud pull failed', error.message)
          return
        }
        const promos = (data ?? []).map((row) => rowToPromo(row as Record<string, unknown>))
        set({ promos })
      },
    }),
    { name: STORAGE_KEY, version: 1 },
  ),
)

let promosSyncStarted = false

/** Pull shared promo codes on start, sign-in/sign-out and when the app returns to the foreground. */
export function startPromosSync(): void {
  if (promosSyncStarted || !isCloudEnabled) return
  promosSyncStarted = true
  void usePromos.getState().pullPromos()
  useAuth.subscribe((state, prev) => {
    if (state.userId !== prev.userId) void usePromos.getState().pullPromos()
  })
  const onResume = () => {
    if (document.visibilityState === 'visible') void usePromos.getState().pullPromos()
  }
  document.addEventListener('visibilitychange', onResume)
  window.addEventListener('focus', onResume)
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) void usePromos.persist.rehydrate()
  })
}