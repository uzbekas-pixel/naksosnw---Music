import { useEffect, useState, type FormEvent } from 'react'
import { useT, type TKey } from '@/lib/i18n'
import { promoStatus, usePromos, type PromoCode, type PromoStatus } from '@/store/promos'

const INPUT =
  'w-full min-w-0 rounded-xl border border-line bg-base/50 px-3.5 py-2.5 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none'
const PRIMARY_BUTTON =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-3.5 py-2 text-xs font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50'
const GHOST_BUTTON =
  'hairline inline-flex items-center justify-center rounded-lg bg-raised/40 px-2.5 py-1.5 text-[11px] font-medium text-fg transition-colors hover:bg-raised-2 disabled:opacity-50'

const DAY_PRESETS = [7, 14, 30, 90]
const USE_PRESETS = [1, 10, 100]
const RANDOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function randomCode(): string {
  let suffix = ''
  for (let i = 0; i < 6; i++) {
    suffix += RANDOM_ALPHABET[Math.floor(Math.random() * RANDOM_ALPHABET.length)]
  }
  return `NAKSO-${suffix}`
}

/** Copy text with a fallback for browsers that block the async clipboard API. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const field = document.createElement('textarea')
      field.value = text
      field.style.position = 'fixed'
      field.style.opacity = '0'
      document.body.appendChild(field)
      field.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(field)
      return ok
    } catch {
      return false
    }
  }
}

function statusClasses(status: PromoStatus): string {
  if (status === 'active') return 'bg-accent/15 text-accent'
  if (status === 'expired') return 'bg-amber-500/15 text-amber-300'
  if (status === 'limit') return 'bg-red-500/15 text-red-300'
  return 'bg-raised-2 text-dim'
}

function statusKey(status: PromoStatus): TKey {
  if (status === 'active') return 'admin.promo.status.active'
  if (status === 'expired') return 'admin.promo.status.expired'
  if (status === 'limit') return 'admin.promo.status.limit'
  return 'admin.promo.status.disabled'
}

function PromoRow({ promo, now }: { promo: PromoCode; now: number }) {
  const t = useT()
  const toggleDisabled = usePromos((s) => s.toggleDisabled)
  const deletePromo = usePromos((s) => s.deletePromo)
  const [copied, setCopied] = useState(false)
  const status = promoStatus(promo, now)

  const onCopy = async () => {
    const ok = await copyText(promo.code)
    if (!ok) return
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  return (
    <li className="min-w-0 rounded-xl border border-line bg-base/40 p-3">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 break-all font-mono text-sm font-semibold tracking-wide text-fg">{promo.code}</p>
        <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${statusClasses(status)}`}>
          {t(statusKey(status))}
        </span>
      </div>

      <dl className="mt-2 flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-[11px] text-dim">
        <div className="flex min-w-0 items-center gap-1">
          <dt className="font-mono uppercase tracking-wider">{t('admin.promo.daysLabel')}</dt>
          <dd className="text-fg">{t('admin.promo.durationDays', { days: promo.days })}</dd>
        </div>
        <div className="flex min-w-0 items-center gap-1">
          <dt className="font-mono uppercase tracking-wider">{t('admin.promo.maxUsesLabel')}</dt>
          <dd className="text-fg">
            {t('admin.promo.uses', {
              used: promo.usedCount,
              max: promo.maxUses == null ? t('admin.promo.unlimited') : promo.maxUses,
            })}
          </dd>
        </div>
        <div className="flex min-w-0 items-center gap-1">
          <dt className="font-mono uppercase tracking-wider">{t('admin.promo.expiryLabel')}</dt>
          <dd className="text-fg">
            {promo.expiresAt == null
              ? t('admin.promo.noExpiry')
              : new Date(promo.expiresAt).toLocaleDateString()}
          </dd>
        </div>
      </dl>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => void onCopy()} className={GHOST_BUTTON}>
          {copied ? t('admin.promo.copied') : t('admin.promo.copy')}
        </button>
        <button type="button" onClick={() => toggleDisabled(promo.id)} className={GHOST_BUTTON}>
          {promo.disabled ? t('admin.promo.enable') : t('admin.promo.disable')}
        </button>
        <button
          type="button"
          onClick={() => deletePromo(promo.id)}
          className={`${GHOST_BUTTON} text-red-300 hover:bg-red-500/10`}
        >
          {t('admin.promo.delete')}
        </button>
      </div>
    </li>
  )
}

/**
 * Admin-only Promo Codes panel: create codes with a duration, usage limit and optional expiry,
 * then copy, disable/enable or delete them. Codes are shared on this device by every account.
 */
export function PromoCodesPanel() {
  const t = useT()
  const promos = usePromos((s) => s.promos)
  const createPromo = usePromos((s) => s.createPromo)

  const [code, setCode] = useState('')
  const [daysText, setDaysText] = useState('30')
  const [maxUsesText, setMaxUsesText] = useState('10')
  const [unlimited, setUnlimited] = useState(false)
  const [expiryDate, setExpiryDate] = useState('')
  const [error, setError] = useState<TKey | null>(null)
  const [created, setCreated] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  // Refresh the list statuses (expired / limit reached) while the panel stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  const onCreate = (event: FormEvent) => {
    event.preventDefault()
    setCreated(false)
    const days = Number.parseInt(daysText, 10)
    const maxUses = unlimited ? null : Number.parseInt(maxUsesText, 10)
    let expiresAt: number | null = null
    if (expiryDate) {
      const stamp = new Date(`${expiryDate}T23:59:59`).getTime()
      if (!Number.isFinite(stamp)) {
        setError('admin.promo.error.create')
        return
      }
      expiresAt = stamp
    }
    const result = createPromo({ code, days, maxUses, expiresAt })
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    setCreated(true)
    setCode('')
    setExpiryDate('')
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="hairline min-w-0 rounded-md bg-raised/40 p-4 sm:p-5">
        <h2 className="text-sm font-semibold text-fg">{t('admin.promo.title')}</h2>
        <p className="mt-1 text-xs leading-relaxed text-dim">{t('admin.promo.subtitle')}</p>

        <form onSubmit={onCreate} className="mt-4 min-w-0 space-y-4">
          <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <label className="min-w-0">
              <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-dim">
                {t('admin.promo.codeLabel')}
              </span>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                maxLength={24}
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                placeholder={t('admin.promo.codePlaceholder')}
                className={`${INPUT} font-mono uppercase tracking-wide`}
              />
            </label>
            <button type="button" onClick={() => setCode(randomCode())} className={`${GHOST_BUTTON} h-[42px] shrink-0`}>
              {t('admin.promo.generate')}
            </button>
          </div>

          <div className="min-w-0">
            <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-dim">
              {t('admin.promo.daysLabel')}
            </span>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {DAY_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={daysText === String(preset)}
                  onClick={() => setDaysText(String(preset))}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                    daysText === String(preset)
                      ? 'bg-accent text-on-accent'
                      : 'hairline bg-raised/40 text-dim hover:bg-raised-2 hover:text-fg'
                  }`}
                >
                  {preset}
                </button>
              ))}
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={3650}
                value={daysText}
                onChange={(e) => setDaysText(e.target.value)}
                placeholder={t('admin.promo.daysPlaceholder')}
                aria-label={t('admin.promo.daysPlaceholder')}
                className={`${INPUT} w-28 shrink-0`}
              />
            </div>
          </div>

          <div className="min-w-0">
            <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-dim">
              {t('admin.promo.maxUsesLabel')}
            </span>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {USE_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={!unlimited && maxUsesText === String(preset)}
                  onClick={() => {
                    setUnlimited(false)
                    setMaxUsesText(String(preset))
                  }}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                    !unlimited && maxUsesText === String(preset)
                      ? 'bg-accent text-on-accent'
                      : 'hairline bg-raised/40 text-dim hover:bg-raised-2 hover:text-fg'
                  }`}
                >
                  {preset}
                </button>
              ))}
              <button
                type="button"
                aria-pressed={unlimited}
                onClick={() => setUnlimited(true)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  unlimited
                    ? 'bg-accent text-on-accent'
                    : 'hairline bg-raised/40 text-dim hover:bg-raised-2 hover:text-fg'
                }`}
              >
                {t('admin.promo.unlimitedOption')}
              </button>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={100000}
                value={maxUsesText}
                disabled={unlimited}
                onChange={(e) => setMaxUsesText(e.target.value)}
                placeholder={t('admin.promo.maxUsesPlaceholder')}
                aria-label={t('admin.promo.maxUsesPlaceholder')}
                className={`${INPUT} w-28 shrink-0 disabled:opacity-45`}
              />
            </div>
          </div>

          <label className="block min-w-0">
            <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-dim">
              {t('admin.promo.expiryLabel')}
            </span>
            <input
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              className={`${INPUT} max-w-56`}
            />
            <span className="mt-1 block text-[11px] leading-relaxed text-dim">{t('admin.promo.expiryHint')}</span>
          </label>

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button type="submit" className={PRIMARY_BUTTON}>
              {t('admin.promo.create')}
            </button>
            {created && (
              <span role="status" className="text-xs text-accent">
                {t('admin.promo.created')}
              </span>
            )}
          </div>
          {error && (
            <p role="alert" className="break-words text-xs leading-relaxed text-red-300">
              {t(error)}
            </p>
          )}
        </form>
      </div>

      <div className="min-w-0">
        {promos.length === 0 ? (
          <div className="hairline rounded-md bg-raised/40 px-4 py-8 text-center">
            <p className="text-sm font-medium text-fg">{t('admin.promo.empty')}</p>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-dim">{t('admin.promo.emptyHint')}</p>
          </div>
        ) : (
          <ul className="min-w-0 space-y-2">
            {promos.map((promo) => (
              <PromoRow key={promo.id} promo={promo} now={now} />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
