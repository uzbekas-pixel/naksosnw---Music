import { useEffect, useState, type FormEvent } from 'react'
import { EqualizerIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'
import { useAuth } from '@/store/auth'

const INPUT =
  'w-full rounded-sm border border-line bg-base/70 px-3.5 py-2.5 text-center text-sm text-fg placeholder:text-dim transition-all duration-200 focus:border-accent/60 focus:ring-2 focus:ring-accent/20 focus:outline-none'

/**
 * First-run name prompt shown over the app right after a user authenticates and has not yet chosen
 * a display name. Submitting stores it as `custom_display_name` (metadata + localStorage), which
 * clears `needsName`, so the prompt never appears again for that account.
 */
export function NameOnboarding() {
  const t = useT()
  const suggested = useAuth((s) => s.name)
  const busy = useAuth((s) => s.busy)
  const error = useAuth((s) => s.error)
  const [value, setValue] = useState(suggested ?? '')

  // Start from a clean slate in case a previous auth action left feedback behind.
  useEffect(() => useAuth.getState().clearFeedback(), [])

  const trimmed = value.trim()
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!trimmed || busy) return
    await useAuth.getState().updateProfile({ name: trimmed })
  }

  return (
    <div className="animate-fade fixed inset-0 z-[80] grid place-items-center overflow-y-auto bg-base/80 px-4 backdrop-blur-sm">
      <div className="glass w-full max-w-sm rounded-lg p-7 text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-accent/15 text-accent">
          <EqualizerIcon size={22} />
        </span>
        <h2 className="mt-4 text-lg font-semibold text-fg">{t('onboard.title')}</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-dim">{t('onboard.subtitle')}</p>

        <form onSubmit={submit} className="mt-5 space-y-3">
          <input
            autoFocus
            value={value}
            maxLength={40}
            placeholder={t('onboard.placeholder')}
            onChange={(e) => setValue(e.target.value)}
            className={INPUT}
          />
          {error && <p className="text-xs leading-relaxed text-red-500">{error}</p>}
          <button
            type="submit"
            disabled={!trimmed || busy}
            className="w-full rounded-sm bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent transition-all duration-150 hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? t('auth.working') : t('onboard.continue')}
          </button>
        </form>
      </div>
    </div>
  )
}
