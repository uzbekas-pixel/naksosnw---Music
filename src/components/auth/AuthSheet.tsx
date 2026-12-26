import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { CloseIcon } from '@/components/icons'
import { EyeIcon, EyeOffIcon } from '@/components/icons-extra'
import { IconButton } from '@/components/ui/IconButton'
import { useT } from '@/lib/i18n'
import { authErrorMessage, authNoticeMessage } from '@/lib/authMessages'
import { useAuth } from '@/store/auth'
import { useUi } from '@/store/ui'

const FIELD =
  'mt-1.5 w-full rounded-sm border border-line bg-base/70 px-3 py-2 text-sm text-fg placeholder:text-dim transition-all duration-200 focus:border-accent/60 focus:bg-base focus:ring-2 focus:ring-accent/20 focus:outline-none'
const LABEL = 'font-mono text-[11px] uppercase tracking-[0.18em] text-dim'

/** Official multicolour Google "G". Shared with the full-screen {@link AuthGate}. */
export function GoogleGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.57-5.17 3.57-8.87Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.08 7.95-2.91l-3.88-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09A12 12 0 0 0 12 24Z"
      />
      <path fill="#FBBC05" d="M5.27 14.29a7.2 7.2 0 0 1 0-4.58V6.62H1.29a12 12 0 0 0 0 10.76l3.98-3.09Z" />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75Z"
      />
    </svg>
  )
}

/** Equalizer-style accent: animated bars that pulse beside the modal title. */
function EqualizerAccent() {
  const bars = [0.45, 1, 0.65, 0.85, 0.55]
  return (
    <span aria-hidden="true" className="flex h-4 items-end gap-[3px]">
      {bars.map((h, i) => (
        <span
          key={i}
          className="w-[3px] origin-bottom animate-eq rounded-full bg-accent motion-reduce:animate-none"
          style={{ height: `${h * 100}%`, animationDelay: `${i * 0.12}s`, animationDuration: `${0.8 + (i % 3) * 0.18}s` }}
        />
      ))}
    </span>
  )
}

/**
 * Cloud account modal: email + password sign-in / registration with optional Google login. Every
 * surface reads from the live theme tokens, so it flips cleanly between the light and dark palettes
 * instead of being pinned to one colour.
 */
export function AuthSheet() {
  const t = useT()
  const open = useUi((s) => s.authOpen)
  const close = useUi((s) => s.closeAuth)

  const available = useAuth((s) => s.available)
  const userId = useAuth((s) => s.userId)
  const busy = useAuth((s) => s.busy)
  const error = useAuth((s) => s.error)
  const message = useAuth((s) => s.message)
  const shownError = authErrorMessage(t, error)
  const shownMessage = authNoticeMessage(t, message)

  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [emailInput, setEmailInput] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open, panelRef, { initialFocusRef: emailRef })

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  useEffect(() => {
    if (!open) return
    useAuth.getState().clearFeedback()
  }, [open])

  // Sign-in succeeded (email or OAuth redirect): the account modal hands off to the profile view.
  useEffect(() => {
    if (open && userId) close()
  }, [open, userId, close])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const auth = useAuth.getState()
    if (mode === 'in') void auth.signIn(emailInput, password)
    else void auth.signUp(emailInput, password)
  }

  const seg = (active: boolean) =>
    `flex-1 rounded-full px-4 py-1.5 text-sm transition-all duration-200 ${
      active ? 'bg-raised-2 text-fg ring-1 ring-fg/10' : 'text-dim hover:text-fg'
    }`

  return (
    <div className={`fixed inset-0 z-[80] ${open ? '' : 'pointer-events-none'}`} inert={!open}>
      <div
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-300 ease-out motion-reduce:transition-none ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={close}
        aria-hidden="true"
      />
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={t('auth.title')}
          className={`glass pointer-events-auto relative max-h-[90vh] w-full max-w-sm overflow-y-auto overflow-x-hidden rounded-md p-6 text-fg shadow-2xl transition-all duration-300 ease-out motion-reduce:transition-none ${
            open ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
          }`}
        >
          {/* Soft ambient accent glow, clipped by the panel's rounded corners. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-20 left-1/2 h-44 w-44 -translate-x-1/2 rounded-full bg-accent/25 blur-3xl"
          />

          <div className="relative">
            <header className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <EqualizerAccent />
                <h2 className="font-mono text-xs font-medium uppercase tracking-[0.22em] text-fg">{t('auth.title')}</h2>
              </div>
              <IconButton label={t('action.close')} size="sm" onClick={close}>
                <CloseIcon size={18} />
              </IconButton>
            </header>

            {!available ? (
              <p className="mt-5 text-sm leading-relaxed text-dim">{t('auth.localOnly')}</p>
            ) : (
              <div className="mt-4 space-y-3">
                <p className="text-xs leading-relaxed text-dim">{t('auth.subtitle')}</p>

                <div className="flex items-center gap-1 rounded-full border border-line bg-base/60 p-1">
                  <button type="button" aria-pressed={mode === 'in'} onClick={() => setMode('in')} className={seg(mode === 'in')}>
                    {t('auth.signIn')}
                  </button>
                  <button type="button" aria-pressed={mode === 'up'} onClick={() => setMode('up')} className={seg(mode === 'up')}>
                    {t('auth.signUp')}
                  </button>
                </div>

                <form className="space-y-2.5" onSubmit={submit}>
                  <label className="block">
                    <span className={LABEL}>{t('auth.email')}</span>
                    <input
                      ref={emailRef}
                      type="email"
                      required
                      autoComplete="email"
                      value={emailInput}
                      placeholder={t('auth.emailPlaceholder')}
                      onChange={(e) => setEmailInput(e.target.value)}
                      className={FIELD}
                    />
                  </label>
                  <label className="block">
                    <span className={LABEL}>{t('auth.password')}</span>
                    <span className="relative block">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
                        value={password}
                        placeholder={t('auth.passwordPlaceholder')}
                        onChange={(e) => setPassword(e.target.value)}
                        className={`${FIELD} pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                        aria-pressed={showPassword}
                        title={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                        className="absolute bottom-0 right-0 top-1.5 grid w-10 place-items-center rounded-sm text-dim transition-colors duration-100 hover:text-fg"
                      >
                        {showPassword ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
                      </button>
                    </span>
                  </label>

                  {shownError && <p className="text-xs leading-relaxed text-red-500">{shownError}</p>}
                  {shownMessage && <p className="text-xs leading-relaxed text-emerald-500">{shownMessage}</p>}

                  <button
                    type="submit"
                    disabled={busy}
                    className="h-10 w-full rounded-md bg-accent text-sm font-medium text-on-accent shadow-[0_0_20px_-4px_var(--color-accent)] transition-transform duration-100 hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
                  >
                    {busy ? t('auth.working') : mode === 'in' ? t('auth.submitSignIn') : t('auth.submitSignUp')}
                  </button>
                </form>

                <div className="flex items-center gap-3 text-[10px] uppercase tracking-[0.18em] text-dim">
                  <span className="h-px flex-1 bg-line" />
                  {t('auth.or')}
                  <span className="h-px flex-1 bg-line" />
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void useAuth.getState().signInWithGoogle()}
                  className="hairline inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-base/40 text-sm font-medium text-fg transition-colors hover:bg-raised-2 disabled:opacity-40"
                >
                  <GoogleGlyph size={18} />
                  {t('auth.google')}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
