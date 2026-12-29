import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { BADGES, type BadgeId } from '@/lib/badges'
import { ActiveBadgeMark, PremiumBadge } from '@/components/premium/PremiumBadge'
import { PremiumCountdown } from '@/components/premium/PremiumCountdown'
import { ChatIcon, ImageIcon, SparkleIcon } from '@/components/icons-extra'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { useT, type TKey } from '@/lib/i18n'
import { useAuth } from '@/store/auth'
import { useActiveBadge, usePremium } from '@/store/premium'
import { normalizePromoCode, usePromos } from '@/store/promos'

/** Accepted custom mini badge types and the raw file size limit before resizing. */
const CUSTOM_BADGE_TYPES = ['image/png', 'image/jpeg', 'image/webp']
const CUSTOM_BADGE_MAX_BYTES = 5 * 1024 * 1024

const FEATURES = [
  { icon: <SparkleIcon size={16} />, title: 'premium.feature.badges.title', desc: 'premium.feature.badges.desc' },
  { icon: <ChatIcon size={16} />, title: 'premium.feature.chat.title', desc: 'premium.feature.chat.desc' },
  { icon: <SparkleIcon size={16} />, title: 'premium.feature.tracks.title', desc: 'premium.feature.tracks.desc' },
  { icon: <SparkleIcon size={16} />, title: 'premium.feature.voice.title', desc: 'premium.feature.voice.desc' },
] as const

/**
 * Dedicated Premium page: a refined dark hero with the Premium status, promo-code redemption,
 * four feature cards and the badge picker. Badge access unlocks only after a valid promo code is
 * redeemed and stays locked again when Premium expires. All strings are localized.
 */
export function PremiumView() {
  const t = useT()
  const name = useAuth((s) => s.name)
  const email = useAuth((s) => s.email)
  const active = usePremium((s) => s.active)
  const badge = usePremium((s) => s.badge)
  const customBadge = usePremium((s) => s.customBadge)
  const activeBadge = useActiveBadge()
  const expiresAt = usePremium((s) => s.expiresAt)
  const reconcile = usePremium((s) => s.reconcile)
  const setBadge = usePremium((s) => s.setBadge)
  const setCustomBadge = usePremium((s) => s.setCustomBadge)
  const redeemPromo = usePromos((s) => s.redeemPromo)
  const customInputRef = useRef<HTMLInputElement>(null)
  const [badgeError, setBadgeError] = useState<TKey | null>(null)
  const [promoCode, setPromoCode] = useState('')
  const [promoError, setPromoError] = useState<TKey | null>(null)
  const [promoSuccess, setPromoSuccess] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [cancelNotice, setCancelNotice] = useState('')
  const successTimer = useRef<number | null>(null)

  // Turn off promo-granted Premium when its time runs out, checked on mount and each minute.
  useEffect(() => {
    const initial = window.setTimeout(() => reconcile(), 0)
    const timer = window.setInterval(() => reconcile(), 60000)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(timer)
    }
  }, [reconcile])

  useEffect(() => {
    return () => {
      if (successTimer.current != null) window.clearTimeout(successTimer.current)
    }
  }, [])

  const onRedeem = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setPromoError(null)
    setPromoSuccess('')
    setCancelNotice('')
    const before = usePremium.getState()
    const wasActive = before.active && before.expiresAt != null && before.expiresAt > Date.now()
    const result = await redeemPromo(normalizePromoCode(promoCode))
    if (!result.ok) {
      // `redeemPromo` is typed as a discriminated union; assert the failure shape so the
      // editor and compiler agree even when narrowing is not applied.
      setPromoError((result as { error?: TKey }).error ?? null)
      return
    }
    setPromoCode('')
    setConfirmCancel(false)
    const date = new Date(result.expiresAt).toLocaleString([], {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
    setPromoSuccess(
      t(wasActive ? 'premium.redeem.successExtended' : 'premium.redeem.success', {
        days: result.days,
        date,
      }),
    )
    if (successTimer.current != null) window.clearTimeout(successTimer.current)
    successTimer.current = window.setTimeout(() => setPromoSuccess(''), 8000)
  }

  const onCancelPremium = () => {
    usePremium.getState().cancelPremium()
    setConfirmCancel(false)
    setPromoError(null)
    setPromoSuccess('')
    setCancelNotice(t('premium.cancelled'))
  }

  const displayName = name?.trim() || email?.split('@')[0] || t('auth.account')
  const pickBadge = (next: BadgeId | null) => {
    if (!active) return
    setBadge(next)
  }

  // Validate the picked mini image, then shrink it to a small square data URL for the badge slot.
  const onPickCustomBadge = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !active) return
    if (!CUSTOM_BADGE_TYPES.includes(file.type) || file.size > CUSTOM_BADGE_MAX_BYTES) {
      setBadgeError('premium.badge.customError')
      return
    }
    setBadgeError(null)
    try {
      const resized = await resizeCoverImage(file, 96, 0.9)
      const dataUrl = resized ? await blobToDataUrl(resized) : null
      if (!dataUrl) {
        setBadgeError('premium.badge.customError')
        return
      }
      setCustomBadge(dataUrl)
    } catch {
      setBadgeError('premium.badge.customError')
    }
  }

  return (
    <section className="relative mx-auto max-w-2xl overflow-x-hidden pb-10 pt-5" aria-label={t('premium.title')}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-16 h-72 overflow-hidden">
        <div className="absolute left-1/2 top-0 h-64 w-[36rem] max-w-[160%] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(168,85,247,0.22),rgba(56,189,248,0.1)_50%,transparent_78%)] blur-2xl" />
      </div>

      <div className="relative animate-fade space-y-5">
        {/* Hero card: title and the current Premium status. */}
        <div className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-white/[0.02] p-5 backdrop-blur-md sm:p-6">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-70"
            style={{
              backgroundImage:
                'radial-gradient(circle at 88% 0%, rgba(168,85,247,0.22), transparent 52%), radial-gradient(circle at 0% 100%, rgba(56,189,248,0.14), transparent 55%)',
            }}
          />
          <div className="relative">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-dim">
              <SparkleIcon size={12} className="text-accent" />
              {t('premium.heroTag')}
            </span>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-fg">Premium</h1>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-dim">{t('premium.subtitle')}</p>

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <span
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium ${
                  active
                    ? 'border-accent/40 bg-accent/15 text-accent'
                    : 'border-white/10 bg-white/[0.04] text-dim'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-accent' : 'bg-dim/60'}`}
                />
                {active ? t('premium.statusActive') : t('premium.statusFree')}
              </span>
            </div>
            {cancelNotice && (
              <p role="status" className="mt-3 break-words text-xs leading-relaxed text-dim">
                {cancelNotice}
              </p>
            )}
            {active && expiresAt != null && (
              <div className="mt-4 min-w-0 rounded-2xl border border-white/[0.07] bg-base/35 p-3 backdrop-blur-md sm:p-4">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 font-mono text-[10px] uppercase tracking-[0.16em] text-dim">
                    {t('premium.countdown.title')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setConfirmCancel(true)}
                    aria-expanded={confirmCancel}
                    className="inline-flex h-8 shrink-0 items-center rounded-full border border-red-400/25 bg-red-500/10 px-3 text-[11px] font-medium text-red-200 transition-colors hover:bg-red-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60 motion-reduce:transition-none"
                  >
                    {t('premium.cancel')}
                  </button>
                </div>
                <PremiumCountdown expiresAt={expiresAt} />
                <p className="mt-2 break-words text-[11px] leading-relaxed text-dim">
                  {t('premium.until', {
                    date: new Date(expiresAt).toLocaleString([], {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    }),
                  })}
                </p>
                {confirmCancel && (
                  <div
                    role="alertdialog"
                    aria-label={t('premium.cancel')}
                    className="animate-fade mt-3 min-w-0 rounded-xl border border-red-400/30 bg-red-500/10 p-3 motion-reduce:animate-none"
                  >
                    <p className="break-words text-xs leading-relaxed text-fg">{t('premium.cancelConfirm')}</p>
                    <div className="mt-3 flex min-w-0 flex-col gap-2 sm:flex-row sm:justify-end">
                      <button
                        type="button"
                        onClick={() => setConfirmCancel(false)}
                        className="inline-flex h-9 min-w-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] px-4 text-xs font-medium text-fg transition-colors hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
                      >
                        {t('premium.cancelKeep')}
                      </button>
                      <button
                        type="button"
                        onClick={onCancelPremium}
                        className="inline-flex h-9 min-w-0 items-center justify-center rounded-full bg-red-500 px-4 text-xs font-medium text-white transition-transform duration-100 hover:brightness-110 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300/70 motion-reduce:transition-none"
                      >
                        {t('premium.cancelYes')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Redeem a promo code: adds days on top of any active Premium time. */}
        <div className="rounded-3xl border border-white/[0.06] bg-white/[0.02] p-4 backdrop-blur-md sm:p-5">
          <h2 className="text-sm font-semibold text-fg">{t('premium.redeem.title')}</h2>
          <p className="mt-1 text-xs leading-relaxed text-dim">{t('premium.redeem.subtitle')}</p>
          <form onSubmit={onRedeem} className="mt-4 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center">
            <input
              value={promoCode}
              onChange={(e) => {
                setPromoCode(e.target.value.toUpperCase().replace(/\s+/g, ''))
                if (promoError) setPromoError(null)
              }}
              maxLength={24}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              placeholder={t('premium.redeem.placeholder')}
              aria-label={t('premium.redeem.placeholder')}
              className="min-h-12 w-full min-w-0 flex-1 rounded-xl border border-white/10 bg-base/50 px-4 py-3 font-mono text-base uppercase tracking-wide text-fg placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none sm:min-h-11 sm:text-sm"
            />
            <button
              type="submit"
              className="inline-flex min-h-12 w-full shrink-0 items-center justify-center rounded-xl bg-accent px-5 text-sm font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 sm:min-h-11 sm:w-auto"
            >
              {t('premium.redeem.button')}
            </button>
          </form>
          {promoError && (
            <p role="alert" className="mt-2 break-words text-xs leading-relaxed text-red-400">
              {t(promoError)}
            </p>
          )}
          {promoSuccess && (
            <p
              role="status"
              className="mt-2 break-words rounded-xl border border-accent/30 bg-accent/10 px-3 py-2 text-xs font-medium leading-relaxed text-accent"
            >
              {promoSuccess}
            </p>
          )}
        </div>

        {/* Feature highlights. */}
        <div className="grid gap-3 sm:grid-cols-2">
          {FEATURES.map((feature) => (
            <div
              key={feature.title}
              className="flex min-w-0 gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4 backdrop-blur-md"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
                {feature.icon}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-fg">{t(feature.title)}</p>
                <p className="mt-1 text-xs leading-relaxed text-dim">{t(feature.desc)}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Badge picker + live name preview. */}
        <div className="rounded-3xl border border-white/[0.06] bg-white/[0.02] p-4 backdrop-blur-md sm:p-5">
          <h2 className="text-sm font-semibold text-fg">{t('premium.badge.title')}</h2>
          <p className="mt-1 text-xs leading-relaxed text-dim">{t('premium.badge.subtitle')}</p>

          <div className="mt-4 flex min-w-0 items-center gap-2 rounded-2xl border border-white/[0.06] bg-base/40 px-3 py-2.5">
            <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.16em] text-dim">
              {t('profile.title')}
            </span>
            <span className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1.5">
              <span className="min-w-0 max-w-full truncate text-sm font-medium text-fg">{displayName}</span>
              {activeBadge && <ActiveBadgeMark badge={activeBadge} />}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <button
              type="button"
              disabled={!active}
              aria-pressed={!customBadge && badge === null}
              onClick={() => pickBadge(null)}
              className={`flex h-11 min-w-0 items-center justify-center rounded-xl border text-xs font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 disabled:cursor-not-allowed disabled:opacity-45 ${
                !customBadge && badge === null
                  ? 'border-accent/50 bg-accent/10 text-accent'
                  : 'border-white/[0.08] bg-white/[0.03] text-dim hover:bg-white/[0.06] hover:text-fg'
              }`}
            >
              <span className="truncate">{t('premium.badge.none')}</span>
            </button>
            {BADGES.map((option) => (
              <button
                key={option.id}
                type="button"
                disabled={!active}
                aria-pressed={!customBadge && badge === option.id}
                onClick={() => pickBadge(option.id)}
                className={`flex h-11 min-w-0 items-center justify-center gap-2 rounded-xl border px-2 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 disabled:cursor-not-allowed disabled:opacity-45 ${
                  !customBadge && badge === option.id
                    ? 'border-accent/50 bg-accent/10 text-fg'
                    : 'border-white/[0.08] bg-white/[0.03] text-dim hover:bg-white/[0.06]'
                }`}
              >
                <PremiumBadge id={option.id} />
                <span className="min-w-0 truncate text-xs font-medium">{t(option.labelKey)}</span>
              </button>
            ))}
            {/* 6th slot: a custom mini image used as the badge mark. */}
            <button
              type="button"
              disabled={!active}
              aria-pressed={customBadge !== null}
              onClick={() => customInputRef.current?.click()}
              className={`flex h-11 min-w-0 items-center justify-center gap-2 rounded-xl border px-2 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 disabled:cursor-not-allowed disabled:opacity-45 ${
                customBadge
                  ? 'border-accent/50 bg-accent/10 text-fg'
                  : 'border-white/[0.08] bg-white/[0.03] text-dim hover:bg-white/[0.06]'
              }`}
            >
              {customBadge ? (
                <img
                  src={customBadge}
                  alt=""
                  className="h-5 w-5 shrink-0 rounded-full object-cover"
                />
              ) : (
                <ImageIcon size={16} className="shrink-0" />
              )}
              <span className="min-w-0 truncate text-xs font-medium">
                {customBadge ? t('premium.badge.custom') : t('premium.badge.customPick')}
              </span>
            </button>
          </div>
          <input
            ref={customInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => void onPickCustomBadge(e)}
            aria-label={t('premium.badge.customPick')}
            className="hidden"
          />
          {badgeError && (
            <p role="alert" className="mt-3 text-xs leading-relaxed text-red-400">
              {t(badgeError)}
            </p>
          )}
          {!active && <p className="mt-3 text-xs text-dim">{t('premium.badge.locked')}</p>}
        </div>

        <Link
          to="/chat"
          className="group flex w-full items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3.5 text-left backdrop-blur-md transition-colors hover:bg-white/[0.04] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
            <ChatIcon size={16} />
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{t('premium.openChat')}</span>
          <SparkleIcon size={15} className="shrink-0 text-dim transition-colors group-hover:text-accent" />
        </Link>
      </div>
    </section>
  )
}
